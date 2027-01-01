import type { Article, Introduction } from "./wikipedia";
import { actorTitles, sortCredits } from "./tmdbDiscover";
import type { DiscoverItem } from "./discoverQuery";
import { castCatalog } from "./castCatalog";
import { hasCurrentImage } from "./posterUtils";
import { normalizePath } from "obsidian";
import { downloadPluginImage, ensureFolder, fetchImage } from "./notes";
import type Plugin from "./main";
import type { Identity } from "./titleId";
import type { Person } from "./People";
import { indexCredits, type PersonMatch } from "./tmdb";
import { fromMaze, mazeCredits, mazeImage, positive, record, rows, string } from "./catalog";
import { enabled, preferred, type Source } from "./providerSettings";

type Lookup = (name: string, director: boolean) => PersonMatch[];
export class PeopleData {
  constructor(private plugin: Plugin) {}
  private get data() {
    return this.plugin.providers.publicData;
  }
  private get settings() {
    return this.plugin.settings;
  }
  private sources(key: "peopleSource" | "photoSource") {
    const s = this.settings;
    const first = preferred(s, key);

    if (first === "off") return [];
    const fallback = key === "photoSource" ? s.imageFallback : s.metadataFallback;
    const other: Source = first === "tmdb" ? "tvmaze" : "tmdb";

    return [first, ...(fallback ? [other] : [])].filter((p) => enabled(s, p));
  }
  private async credits(id: Identity, p: Source, aggregate = false): Promise<Lookup | undefined> {
    if (p === "tvmaze" && id.type === "series") {
      const mazeId = await this.data.mazeId({ ...id });

      if (!mazeId) return;
      const data = await this.data.series(mazeId, true);
      const cast = mazeCredits(data, false);
      const crew = mazeCredits(data, true);

      return (name, director) => {
        const matches = (director ? crew : cast).filter((m) => m.name.toLowerCase() === name.toLowerCase());

        return [...new Map(matches.map((m) => [m.id, m])).values()];
      };
    }

    if (p === "tmdb" && id.tmdbId) {
      const api = this.plugin.tmdbApi;

      return indexCredits(
        aggregate ? await api.getSeriesCredits(id.tmdbId) : await api.getTitleCredits({ type: id.type, tmdbId: id.tmdbId }),
      );
    }
  }
  canLoadPhotos(id: Identity) {
    return this.sources("photoSource").some(source => source === "tmdb" ? !!id.tmdbId : id.type === "series");
  }
  async photos(id: Identity, people: Person[], draw: (person: Person, match: PersonMatch) => void) {
    const missing = new Set(people);

    for (const p of this.sources("photoSource")) {
      if (!missing.size) return;
      const candidates = new Set(missing);

      for (const person of missing) {
        const match = person.match;

        if (!match || (match.maze ? "tvmaze" : "tmdb") !== p) continue;
        candidates.delete(person);

        if (match.image) {
          draw(person, match);
          missing.delete(person);
        }
      }

      for (const aggregate of p === "tmdb" && id.type === "series" ? [false, true] : [false]) {
        if (!candidates.size) break;
        const lookup = await this.credits(id, p, aggregate).catch(() => undefined);

        if (!lookup) continue;

        for (const person of candidates) {
          const matches = lookup(person.name, person.director);

          if (matches.length !== 1) continue;
          draw(person, matches[0]);

          if (matches[0].image) {
            missing.delete(person);
            candidates.delete(person);
          }
        }
      }
    }
  }
  castSources(title: Identity) {
    return this.sources("peopleSource").filter((source) =>
      source === "tmdb" ? !!title.tmdbId : title.type === "series" && !!(title.mazeId || title.tvdbId || title.imdbId),
    );
  }
  async fullCast(title: Identity) {
    for (const source of this.castSources(title)) {
      const result = await castCatalog(this.plugin, title, source).catch(() => undefined);

      if (result) return result;
    }
  }
  private async mazePeople(name: string) {
    const raw = await this.data.tv("/search/people?q=" + encodeURIComponent(name));

    if (!Array.isArray(raw)) throw new Error("Missing people");

    return rows(raw).flatMap((row): PersonMatch[] => {
      const p = record(row.person);
      const id = positive(p.id);

      if (!id || !string(p.name)) return [];

      return [{
        id,
        name: string(p.name),
        searchResult: true,
        description: this.settings.showDates ? string(p.birthday) : "",
        image: mazeImage(p.image),
        maze: true,
      }];
    });
  }

  async searchPeople(query: string, page = 1) {
    const name = query.trim();
    const sources = this.sources("peopleSource");

    if (!sources.length) return { matches: [], pages: 1, message: "Enable a people provider in settings." };
    if (!name) return { matches: [], pages: 1, message: "" };
    let failed = false;

    for (const source of sources) {
      try {
        if (source === "tmdb") {
          const result = await this.plugin.tmdbApi.searchPeople(name, page);

          if (result.matches.length) return { ...result, message: "" };
          failed ||= result.failed;
        } else if (page === 1) {
          const matches = await this.mazePeople(name);

          if (matches.length) return { matches, pages: 1, message: "" };
        }
      } catch {
        failed = true;
      }
    }

    return { matches: [], pages: 1, message: failed ? "Could not search for people. Try again." : "No matching people." };
  }

  async find(person: Person) {
    if (person.match && this.sources("peopleSource").includes(person.match.maze ? "tvmaze" : "tmdb"))
      return { matches: [person.match], confirmed: true, failed: false };
    const { name, director, title } = person;
    const candidates: PersonMatch[] = [];
    let failed = false;

    for (const source of this.sources("peopleSource")) {
      try {
        if (source === "tmdb") {
          const result = await this.plugin.tmdbApi.findPerson(
            name,
            director,
            title?.tmdbId ? { type: title.type, tmdbId: title.tmdbId } : undefined,
          );

          if (result.confirmed) return result;
          candidates.push(...result.matches);
          failed ||= !!result.failed;
        } else {
          const lookup = title && (await this.credits(title, source));
          const matches = lookup?.(name, director) ?? [];

          if (matches.length) return { matches, confirmed: matches.length === 1, failed: false };
          candidates.push(...await this.mazePeople(name));
          if (candidates.length) break;
        }
      } catch {
        failed = true;
      }
    }

    return { matches: candidates, confirmed: false, failed };
  }
  async filmography(match: PersonMatch, tmdbId?: number, characters = this.settings.showCharacters) {
    if (tmdbId && enabled(this.settings, "tmdb")) return actorTitles(this.plugin, tmdbId, characters);
    if (!match.maze || !this.settings.tvmaze) return [];
    const cast = await this.data.tv("/people/" + match.id + "/castcredits?embed[]=show&embed[]=character");

    if (!Array.isArray(cast)) throw new Error("Could not load acting credits.");
    const credits = new Map<number, DiscoverItem>();

    for (const row of rows(cast)) {
      const embedded = record(row._embedded);
      const title = fromMaze(embedded.show);

      if (!title?.mazeId || credits.has(title.mazeId)) continue;
      const detail = characters ? string(record(embedded.character).name) : "";

      credits.set(title.mazeId, { title, detail, date: string(record(embedded.show).premiered) });
    }

    return sortCredits([...credits.values()]);
  }

  async profile(match: PersonMatch) {
    if (!match.maze) return this.plugin.tmdbApi.getPerson(match.id);
    const p = record(await this.data.tv("/people/" + match.id).catch(() => undefined));

    if (!p.id) return;

    return {
      ...match,
      image: mazeImage(p.image),
      description: "",
      birth: string(p.birthday),
      death: string(p.deathday),
      birthplace: "",
      biography: "",
    };
  }
  async biography(match: PersonMatch, text?: string, facts?: { tmdbId?: number; articles: Article[] }): Promise<{ text: string; wikipedia?: Introduction; tmdbId?: number } | undefined> {
    const source = this.settings.biographySource;

    if (source === "off") return;

    if (source !== "wikipedia") {
      if (text?.trim()) return { text };

      if (match.maze && facts?.tmdbId && enabled(this.settings, "tmdb")) {
        const other = await this.plugin.tmdbApi.getPerson(facts.tmdbId).catch(() => undefined);

        if (other?.biography?.trim()) return { text: other.biography, tmdbId: facts.tmdbId };
      }

      if (source === "tmdb") return;
    }

    if (!this.settings.wikidata || !facts?.articles?.length) return;
    const wikipedia = await this.data.wikipedia(facts.articles);

    if (wikipedia) return { text: wikipedia.text, wikipedia };
  }
  private pending = new Map<string, Promise<string>>();
  photo(url: string) {
    const { portraitMode, portraitFolder } = this.settings;

    if (portraitMode === "remote" || !/^https:\/\/(image\.tmdb\.org|[\w.-]+\.tvmaze\.com)\//.test(url)) return Promise.resolve(url);
    const local = portraitMode === "local";
    const dir = this.plugin.manifest.dir;
    const folder = local ? normalizePath(portraitFolder.trim() || "portraits") : dir && dir + "/portraits";

    if (!folder || (local && folder.split("/").some(part => part.startsWith(".")))) return Promise.resolve(url);
    const filename = url.slice(8).replace(/[^\w.-]/g, "_");

    if (local && !/\.(jpe?g|png|webp|gif)$/i.test(filename)) return Promise.resolve(url);
    const path = normalizePath(folder + "/" + filename);
    const existing = this.pending.get(path);

    if (existing) return existing;
    const result = this.cached(url, folder, path, local)
      .catch(() => url)
      .finally(() => this.pending.delete(path));

    this.pending.set(path, result);

    return result;
  }

  private async cached(url: string, folder: string, path: string, local: boolean) {
    const { app } = this.plugin;
    const { vault } = app;

    if (!local) {
      await downloadPluginImage(app, folder, path, url);

      return vault.adapter.getResourcePath(path);
    }

    let file = vault.getFileByPath(path);

    if (!file || !(await hasCurrentImage(app, path, url))) {
      const data = await fetchImage(url);

      if (file) {
        await vault.modifyBinary(file, data);
      } else {
        await ensureFolder(app, folder);
        file = await vault.createBinary(path, data);
      }
    }

    return vault.getResourcePath(file);
  }
}
