import { articles, articleLanguages, introduction, introductionUrl, wikipediaField, type Article } from "./wikipedia";
import { english, wikiEntity, wikiResult, wikiIdentity, wikiFields, wikiRelationships, wikiType } from "./wikidata";
import { fromMaze, IdentityConflict, mergeIdentity, type Title } from "./catalog";
import { getLanguage, requestUrl } from "obsidian";
import { positive, record, rows, string, unique, type Data } from "./catalog";
import type { Identity, TitleType } from "./titleId";
import type { WhoIsStreamingSettings } from "./settings";

const maze = "https://api.tvmaze.com";
const wiki = "https://www.wikidata.org/w/api.php?";
const headers = { "User-Agent": "WhoIsStreaming/1.3 (Obsidian plugin; https://github.com/bobstanton/obsidian-who-is-streaming)" };

export class PublicData {
  private cache = new Map<string, { expires: number; result: Promise<unknown> }>();
  private next = 0;
  constructor(private settings: WhoIsStreamingSettings) {}
  private get(url: string): Promise<unknown> {
    const saved = this.cache.get(url);

    if (saved && saved.expires > Date.now()) return saved.result;
    const result = this.requestData(url).catch((e: unknown) => {
      this.cache.delete(url);

      throw e;
    });

    if (this.cache.size >= 180) this.cache.delete(this.cache.keys().next().value ?? "");
    this.cache.set(url, { result, expires: Date.now() + 900000 });

    return result;
  }
  private async requestData(url: string): Promise<unknown> {
    const tv = url.startsWith(maze);

    for (let i = 0; i < 2; i++) {
      const start = Math.max(Date.now(), this.next);

      this.next = start + (tv ? 550 : 250);
      if (start > Date.now()) await new Promise((resolve) => window.setTimeout(resolve, start - Date.now()));
      if (!(tv ? this.settings.tvmaze : this.settings.wikidata)) return;
      const response = await requestUrl({ url, headers, throw: false });

      if (response.status === 404) return;
      if (response.status === 200) return response.json as unknown;
      if (response.status !== 429 || i) break;
      this.next = Date.now() + 10000;
    }

    throw new Error(tv ? "TVmaze request failed." : "Wikidata request failed.");
  }
  tv(path: string) {
    return this.settings.tvmaze ? this.get(maze + path) : Promise.resolve(undefined);
  }
  async mazeId(id: Identity) {
    if (id.type !== "series" || !this.settings.tvmaze) return;
    if (id.mazeId) return id.mazeId;
    const query = id.tvdbId ? "thetvdb=" + id.tvdbId : id.imdbId && /^tt\d+$/.test(id.imdbId) ? "imdb=" + id.imdbId : undefined;

    if (!query) return;
    const found = fromMaze(await this.tv("/lookup/shows?" + query));

    if (!found) return;
    mergeIdentity(id, found);

    return found.mazeId;
  }

  series(id: number, creditsOnly = false) {
    const embeds = ["cast", "crew", "seasons"];

    if (!creditsOnly) embeds.push("episodes", "nextepisode");

    return this.tv("/shows/" + id + "?" + embeds.map(k => "embed%5B%5D=" + k).join("&"));
  }
  private async entity(property: string, value: string, known?: string, languages: string[] = []) {
    if (!this.settings.wikidata) return;
    let qid = known;

    if (!qid && /^(tt)?\d+$/.test(value)) {
      const query = "SELECT DISTINCT ?item WHERE { ?item wdt:" + property + ' "' + value + '" } LIMIT 2';
      const result = record(
        await this.get("https://query.wikidata.org/sparql?" + new URLSearchParams({ query, format: "json" }).toString()),
      );
      const matches = rows(record(result.results).bindings);

      if (matches.length !== 1) return;
      qid = string(record(matches[0].item).value).split("/").pop();
    }

    if (!qid || !/^Q\d+$/.test(qid)) return;
    const entities = await this.entities([qid], languages.length ? "claims|labels|sitelinks" : "claims|labels", languages);

    return wikiEntity(qid, entities[qid]);
  }
  async searchTitles(query: string, filter?: TitleType): Promise<Title[]> {
    if (!this.settings.wikidata) return [];
    const term = query.replace(/["@]/g, " ").trim();

    if (!term) return [];
    const properties = filter === "movie" ? "P4947" : filter === "series" ? "P4983|P8600" : "P4947|P4983|P8600";
    const params = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: 'inlabel:"' + term + '@en,mul" haswbstatement:' + properties,
      srnamespace: "0",
      srlimit: "12",
      srprop: "",
      format: "json",
    });
    const response = record(await this.get(wiki + params.toString()));
    const hits = record(response.query).search;

    if (!Array.isArray(hits)) throw new Error("Wikidata search failed.");
    const ids = rows(hits).map((hit) => string(hit.title));

    if (term.length <= 3 || !ids.length) {
      const exact = new URLSearchParams({
        action: "wbsearchentities",
        search: term,
        language: "en",
        limit: "20",
        type: "item",
        format: "json",
      });
      const matches = rows(record(await this.get(wiki + exact.toString())).search);

      ids.unshift(
        ...matches.filter((hit) => string(hit.label).toLowerCase() === term.toLowerCase()).map((hit) => string(hit.id)),
      );
    }

    const candidates = unique(ids.filter((id) => /^Q\d+$/.test(id))).slice(0, 20);

    if (!candidates.length) return [];
    const entities = await this.entities(candidates, "claims|labels|descriptions");

    return candidates.flatMap((id) => wikiResult(id, entities[id], filter) ?? []);
  }
  private async entities(ids: string[], props: string, languages: string[] = []) {
    const query = new URLSearchParams({
      action: "wbgetentities",
      ids: ids.join("|"),
      props,
      languages: "en|mul",
      format: "json",
    });

    if (languages.length) query.set("sitefilter", languages.map((language) => language + "wiki").join("|"));
    const url = wiki + query.toString();
    const response = record(await (ids.length > 1 && props.includes("claims") ? this.requestData(url) : this.get(url)));

    if (!response.entities) throw new Error("Could not load Wikidata records.");

    return record(response.entities);
  }
  private async names(values: (key: string) => unknown[], fields: Record<string, string>) {
    const groups = Object.entries(fields).map(([key, p]) => ({
      key,
      ids: unique(values(p).map((v) => string(record(v).id))).slice(0, 15),
    }));
    const ids = unique(groups.flatMap((g) => g.ids));
    const data: Data = {};

    for (let i = 0; i < ids.length; i += 50) Object.assign(data, await this.entities(ids.slice(i, i + 50), "labels"));

    return Object.fromEntries(groups.map((g) => [g.key, unique(g.ids.map((id) => english(record(data[id]).labels)))]));
  }
  async title(id: Identity, fields: string[]) {
    const languages = fields.includes(wikipediaField) ? articleLanguages(getLanguage()) : [];
    const prop = id.type === "series" ? "P4983" : "P4947";
    const entity = await this.entity(
      id.mazeId ? "P8600" : id.tmdbId ? prop : id.tvdbId ? "P4835" : "P345",
      String(id.mazeId || id.tmdbId || id.tvdbId || id.imdbId),
      id.wikiId,
      languages,
    );

    if (!entity) return;
    const type = wikiType(entity);

    if (!type) return;
    if (type !== id.type) throw new IdentityConflict("Wikidata lists a different title type. Check the title IDs.");
    const selected = Object.fromEntries(Object.entries(wikiRelationships).filter(([key]) => fields.includes(key)));
    const facts = await this.names(entity.values, selected);
    const details: Data = { ...wikiFields(entity, id.type), ...facts };
    const article = articles(entity.sitelinks, languages)[0];

    if (article) details[wikipediaField] = article.url;

    return { identity: wikiIdentity(entity, id.type), name: entity.name, fields: details };
  }
  async person(id: number, tv: boolean, wikiId?: string) {
    const languages = articleLanguages(getLanguage());
    const known = !tv && wikiId && /^Q[1-9]\d*$/.test(wikiId) ? wikiId : undefined;
    const entity = await this.entity(tv ? "P11449" : "P4985", String(id), known, languages);

    if (!entity) return;
    const facts = await this.names(entity.values, {
      occupation: "P106",
      ...(this.settings.showBirthplace ? { place: "P19" } : {}),
      ...(this.settings.showAwards ? { awards: "P166" } : {}),
    });
    const date = (key: string) => {
      const date = record(entity.values(key)[0]);

      return string(date.time).slice(1, Number(date.precision) >= 11 ? 11 : 5);
    };

    return {
      occupation: facts.occupation,
      place: facts.place,
      awards: facts.awards,
      qid: entity.qid,
      articles: articles(entity.sitelinks, languages),
      tmdbId: tv ? this.personTmdbId(entity.values("P4985")) : id,
      birth: date("P569"),
      death: date("P570"),
    };
  }
  private personTmdbId(values: unknown[]) {
    const ids = unique(values.map(string));

    return ids.length === 1 ? positive(ids[0]) : undefined;
  }

  async wikipedia(candidates: Article[]) {
    if (!this.settings.wikidata) return;

    for (const article of candidates) {
      const raw = await this.get(introductionUrl(article)).catch(() => undefined);
      const result = introduction(article, raw);

      if (result) return result;
    }
  }
}
