import { genresTmdb } from "./tmdbDiscover";
import { writeFields } from "./refreshPlan";
import { combineSearchResults } from "./searchResults";
import type Plugin from "./main";
import { type Identity, type TitleType, titleIdentity } from "./titleId";
import { PublicData } from "./publicData";
import { type Title, type Artwork, type Data, fromMaze, fromTmdb, fromShow, identifiers, IdentityConflict, mergeIdentity, mazeImage, unique, record, rows, string, positive, tmdbPath, present, pickValue } from "./catalog";
import { enabled, sourceFor, syncSeasons, preferred, supports, extras, labels, type Source } from "./providerSettings";
import { NOTE_NAME_FIELD, SHARED_FIELDS } from "./fields";
import { TMDB_RATING_PROPERTY, SERVICE_RATING_PROPERTY } from "./properties";
import { availability } from "./availability";
import { posterName, posterSize } from "./posterUtils";
import { PosterCache } from "./posterCache";
import { downloadPoster, localPosterLink } from "./notes";
import { normaliseTitle } from "./vaultTitles";
import { formatLastSynced } from "./lastSynced";

function tmdbImages(data: unknown, kind: "profiles" | "posters" | "backdrops") {
  const size = { profiles: "h632", posters: "w500", backdrops: "w1280" }[kind];

  return unique(rows(record(data)[kind]).map(item => string(item.file_path)).filter(path => path.startsWith("/")).map(path => "https://image.tmdb.org/t/p/" + size + path));
}

export class Providers {
  readonly publicData: PublicData;
  readonly posters: PosterCache;
  constructor(readonly plugin: Plugin) {
    this.publicData = new PublicData(plugin.settings);
    this.posters = new PosterCache(this);
  }
  get settings() {
    return this.plugin.settings;
  }

  async getGenres(): Promise<{ id: string; name: string }[]> {
    const provider = preferred(this.settings, "discoverSource");

    if (this.settings.genreSource !== provider) {
      this.settings.genreSource = provider;
      this.settings.genresCache = [];
      this.settings.genresCacheAsOf = 0;
    }

    if (provider === "off") return [];
    const cached = this.settings.genresCache;

    if (cached.length && Date.now() - this.settings.genresCacheAsOf < 7 * 86400000) return cached;
    const genres = provider === "tmdb" ? await genresTmdb(this.plugin) : await this.plugin.streamingAvailabilityApi.getGenres();

    if (this.settings.genreSource !== provider || preferred(this.settings, "discoverSource") !== provider) return [];
    if (!genres.length) return cached;
    this.settings.genresCache = genres;
    this.settings.genresCacheAsOf = Date.now();
    await this.plugin.saveSettings();

    return genres;
  }

  async search(query: string, override: Source = "auto", filter?: TitleType) {
    const s = this.settings;
    const movie = filter === "series" ? "off" : override === "auto" ? preferred(s, "movieSearch") : override;
    const series = filter === "movie" ? "off" : override === "auto" ? preferred(s, "seriesSearch") : override;
    const tasks: Promise<Title[]>[] = [];

    if ((movie === "streaming" || series === "streaming") && enabled(s, "streaming")) {
      tasks.push(
        this.plugin.streamingAvailabilityApi
          .searchForShowsByTitle(query, movie === series ? undefined : movie === "streaming" ? "movie" : "series")
          .then((result) => result.map(fromShow)),
      );
    }

    if (series === "tvmaze" && s.tvmaze) {
      tasks.push(
        this.publicData
          .tv("/search/shows?q=" + encodeURIComponent(query))
          .then((data) => rows(data).flatMap((item) => fromMaze(item.show) ?? [])),
      );
    }

    if ((movie === "tmdb" || series === "tmdb") && enabled(s, "tmdb")) {
      const path = movie === series ? "multi" : movie === "tmdb" ? "movie" : "tv";

      tasks.push(
        this.plugin.tmdbApi.get("/search/" + path, { query, include_adult: "false" }).then((raw) => {
          if (!raw) throw new Error("TMDB search failed.");

          return rows(record(raw).results).flatMap((item) => {
            const kind = item.media_type ?? path;

            if (kind !== "movie" && kind !== "tv") return [];

            return fromTmdb(kind === "movie" ? "movie" : "series", item) ?? [];
          });
        }),
      );
    }

    if ((movie === "wikidata" || series === "wikidata") && s.wikidata) {
      tasks.push(this.publicData.searchTitles(query, movie === series ? undefined : movie === "wikidata" ? "movie" : "series"));
    }

    if (!tasks.length) throw new Error("Enable a search provider in settings.");
    const results = await Promise.allSettled(tasks);
    const titles = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const failure = results.find((r) => r.status === "rejected");

    if (!titles.length && failure?.status === "rejected") throw failure.reason;

    return combineSearchResults(titles, s, movie, series).sort(
      (a, b) =>
        Number(normaliseTitle(b.title) === normaliseTitle(query)) - Number(normaliseTitle(a.title) === normaliseTitle(query)),
    );
  }
  async findMovieId(title: string, year?: number) {
    const matches = (await this.search(title, "auto", "movie")).filter(
      (t) => normaliseTitle(t.title) === normaliseTitle(title) && (year === undefined || t.year === year),
    );

    if (matches.length === 1) return matches[0].tmdbId;
  }
  needsDetails(fm: Data) {
    return (
      !fm.tmdb_id ||
      (this.settings.fieldSources[TMDB_RATING_PROPERTY] === "tmdb" &&
        enabled(this.settings, "tmdb") &&
        !present(fm[TMDB_RATING_PROPERTY])) ||
      [...SHARED_FIELDS, ...extras].some(
        (key) => key !== NOTE_NAME_FIELD && sourceFor(this.settings, "movie", key) !== "off" && !present(fm[key]),
      )
    );
  }
  async prepare(type: TitleType, tmdbId: number, current: Data) {
    const id = titleIdentity(current) ?? { type, tmdbId };

    mergeIdentity(id, { type, tmdbId });
    const result = await this.resolve(id, current, false);

    try {
      await result.download?.();
    } catch (error) {
      console.warn("Poster download failed:", error);
      if (this.settings.posterMode !== "plugin") delete result.fields.Poster;
    }

    return { variables: result.variables, write: (fm: Data) => writeFields(fm, result.fields) };
  }
  async cardCredits(title: Title) {
    if (title.source === "tmdb" && title.tmdbId) return this.fetchTitle("tmdb", { type: title.type, tmdbId: title.tmdbId });
    if (title.source === "tvmaze" && title.mazeId && this.settings.tvmaze)
      return fromMaze(await this.publicData.series(title.mazeId, true));
  }

  private async fetchTitle(source: Source, id: Identity, seasons = false) {
    if (!enabled(this.settings, source)) return;

    if (source === "tvmaze" && id.type === "series") {
      const mazeId = await this.publicData.mazeId(id);

      if (mazeId) return fromMaze(await this.publicData.series(mazeId));
    }

    if (source === "tmdb") {
      if (!id.tmdbId) id.tmdbId = await this.plugin.tmdbApi.findByExternalId(id.type, id);
      if (id.tmdbId) return fromTmdb(id.type, await this.plugin.tmdbApi.getTitleCredits({ type: id.type, tmdbId: id.tmdbId }));
    }

    if (source === "streaming" && id.tmdbId) {
      const show = await this.plugin.streamingAvailabilityApi.getShowByTmdbId(id.type, id.tmdbId, false, true, seasons ? "season" : "show");

      if (show) return fromShow(show);
    }
  }
  async resolve(identity: Identity, current: Data, sync = true, seed?: Title) {
    const s = this.settings;
    const id: Identity = { type: identity.type };

    mergeIdentity(id, identity);
    const type = id.type;
    const failures = new Set<string>();
    const titles = new Map<Source, Title>();
    const values = new Map<Source, Data>();
    const attempted = new Set<Source>();
    const orders = this.fieldOrders(id, current);
    const wanted = (p: Source) => [...orders.values()].some((order) => order[0] === p);
    const seasons = sync && syncSeasons(s, type) && preferred(s, "availability") === "streaming";
    const load = async (p: Source) => {
      if (attempted.has(p)) return titles.get(p);
      if (
        (p === "tvmaze" && !id.mazeId && !id.tvdbId && !id.imdbId) ||
        (p === "streaming" && !id.tmdbId) ||
        (p === "tmdb" && !id.tmdbId && !id.tvdbId && !id.wikiId && !id.imdbId)
      )
        return;
      attempted.add(p);
      const seeded = p === "streaming" && seed?.show ? fromShow(seed.show) : undefined;
      const title = seeded && (!seasons || seeded.show?.seasons?.length)
        ? seeded
        : await this.fetchTitle(p, id, seasons).catch((error: unknown) => {
            if (error instanceof IdentityConflict) throw error;

            return undefined;
          }) ?? seeded;

      if (!title) {
        return;
      }

      mergeIdentity(id, title);
      titles.set(p, title);
      values.set(p, { ...title.fields, Poster: title.poster });

      return title;
    };
    const checkAvailability = sync && preferred(s, "availability") !== "off" && Object.keys(s.streamingServicesToSync).length > 0;

    if (id.mazeId && !id.tvdbId && !id.tmdbId && (wanted("tvmaze") || checkAvailability || wanted("tmdb") || wanted("streaming")))
      await load("tvmaze");
    if (id.tmdbId && (wanted("tmdb") || (wanted("tvmaze") && !id.mazeId && !id.tvdbId)) && enabled(s, "tmdb"))
      await load("tmdb");
    let wikiName = "";

    if (s.wikidata) {
      const wiki = await this.publicData
        .title(
          id,
          [...orders].filter(([, order]) => order.includes("wikidata")).map(([field]) => field),
        )
        .catch((error: unknown) => {
          if (error instanceof IdentityConflict) throw error;
          failures.add("Wikidata");

          return undefined;
        });

      if (wiki) {
        mergeIdentity(id, wiki.identity);
        values.set("wikidata", wiki.fields);
        wikiName = wiki.name;
        if (wanted("wikidata") && wiki.name)
          titles.set("wikidata", {
            ...id,
            source: "wikidata",
            title: wiki.name,
            year: positive(wiki.fields.Year),
            end: positive(wiki.fields.lastAirYear),
            fields: wiki.fields,
          });
      }
    }

    if (!id.tmdbId && enabled(s, "tmdb") && (wanted("tmdb") || wanted("streaming") || checkAvailability))
      await load("tmdb");
    for (const p of ["streaming", "tmdb", "tvmaze"] as const) if (wanted(p)) await load(p);

    for (const p of ["streaming", "tmdb", "tvmaze", "wikidata"] as const) {
      if (wanted(p) && !values.has(p)) failures.add(labels[p]);
    }

    for (const [field, order] of orders) {
      for (const p of order) {
        if (present(values.get(p)?.[field])) break;
        if (p !== "wikidata") await load(p);
        if (present(values.get(p)?.[field])) break;
      }
    }

    const stream = checkAvailability
      ? await availability(this.plugin, id, async () => (await load("streaming"))?.show)
      : undefined;

    if (checkAvailability && !stream) failures.add("Streaming availability");
    if (
      !titles.size &&
      !stream &&
      ![...values.values()].some((data) => Object.values(data).some(present)) &&
      (!seed || failures.size)
    )
      throw new Error("No matching title data. Check provider settings and title IDs.");
    const primary =
      titles.get(preferred(s, type === "movie" ? "movieDetails" : "seriesDetails")) ?? titles.values().next().value ?? seed;
    const result = this.projectFields(id, identifiers(id), orders, values, titles, primary, wikiName);

    Object.assign(result.fields, stream?.fields);
    if (sync) result.fields["Last synced"] = formatLastSynced(new Date());

    return {
      ...result,
      show: stream?.show,
      id,
      warning: failures.size ? "Could not refresh " + [...failures].join(", ") + "." : undefined,
    };
  }
  private fieldOrders(id: Identity, current: Data) {
    const s = this.settings;
    const type = id.type;
    const orders = new Map<string, Source[]>();

    for (const field of [...SHARED_FIELDS, ...extras]) {
      const first = sourceFor(s, type, field);

      if (first === "off" || first === "jellyfin" || (field === "Poster" && current["Poster locked"])) continue;
      const fallback = field === "Poster" ? s.imageFallback : s.metadataFallback;
      const rest: Source[] = type === "movie" ? ["tmdb", "streaming"] : ["tvmaze", "tmdb", "streaming"];

      if (id.wikiId && field !== "Poster") rest.push("wikidata");
      orders.set(field, [
        first,
        ...rest.filter((p) => fallback && p !== first && supports(field, type).includes(p) && enabled(s, p)),
      ]);
    }

    if (s.fieldSources[TMDB_RATING_PROPERTY] === "tmdb" && enabled(s, "tmdb")) orders.set(TMDB_RATING_PROPERTY, ["tmdb"]);
    if (s.fieldSources[SERVICE_RATING_PROPERTY] === "streaming" && enabled(s, "streaming"))
      orders.set(SERVICE_RATING_PROPERTY, ["streaming"]);

    return orders;
  }

  tmdbFields(title: Title, current: Data) {
    const orders = this.fieldOrders(title, current);

    for (const [field, sources] of orders) if (sources[0] !== "tmdb") orders.delete(field);
    const data = { ...title.fields, Poster: title.poster };

    return this.projectFields(title, {}, orders, new Map([["tmdb", data]]), new Map([["tmdb", title]]), title, "");
  }

  private projectFields(id: Identity, fields: Data, orders: Map<string, Source[]>, values: Map<Source, Data>, titles: Map<Source, Title>, primary: Title | undefined, wikiName: string) {
    const s = this.settings;
    const type = id.type;
    const get = (field: string) => pickValue(orders.get(field) ?? [], values, field);
    const name = string(get(NOTE_NAME_FIELD));
    const title = name || primary?.title || wikiName;

    for (const key of orders.keys()) {
      const value = get(key);

      if (key !== NOTE_NAME_FIELD && key !== "Poster" && present(value))
        fields[key] = key === "Runtime" ? String(value) + " min" : value;
    }

    let poster = string(get("Poster"));

    if (s.artworkSize === "small" && poster) {
      const owner = [...titles.values()].find((t) => t.poster === poster);

      poster = owner?.show?.imageSet?.verticalPoster?.w240 ?? owner?.smallPoster ?? poster;
    }

    const art = poster ? this.poster(id, poster) : undefined;

    if (art) fields.Poster = art.value;
    const year = positive(fields.Year) ?? primary?.year;
    const variables: Data = {
      ...identifiers(id),
      type,
      title,
      year,
      firstAirYear: type === "series" ? year : undefined,
      lastAirYear: primary?.end ?? positive(values.get("wikidata")?.lastAirYear),
      tmdb_id: primary?.show?.tmdbId ?? (id.tmdbId ? tmdbPath(type).slice(1) + "/" + id.tmdbId : undefined),
      tmdb: id.tmdbId && String(id.tmdbId),
      rating: primary?.fields[SERVICE_RATING_PROPERTY] ?? fields[TMDB_RATING_PROPERTY] ?? fields[SERVICE_RATING_PROPERTY],
      runtime: get("Runtime") ?? primary?.fields.Runtime,
    };

    for (const key of ["Cast", "Directors", "Genres", "Overview", "Seasons", "Episodes"])
      variables[key.toLowerCase()] = fields[key] ?? primary?.fields[key];

    return {
      fields,
      variables,
      title,
      name,
      year,
      poster,
      download: art?.download,
    };
  }
  poster(id: Identity, url: string) {
    const s = this.settings;
    const sized = posterSize(url, s.artworkSize);

    if (s.posterMode === "plugin") {
      return { value: sized, download: () => this.posters.download(sized, id) };
    }

    if (s.posterMode !== "local") return { value: sized };
    const file = posterName(id, sized);

    return { value: localPosterLink(s, file), download: () => downloadPoster(this.plugin.app, s, file, sized) };
  }
  async portraits(id: number) {
    const images = await this.plugin.tmdbApi.get("/person/" + id + "/images", {});

    if (!images) throw new Error("Missing portraits");

    return { Photos: tmdbImages(images, "profiles") };
  }

  async titleImages(id: Identity, source: "tmdb" | "tvmaze") {
    if (source === "tmdb") {
      const images = await this.plugin.tmdbApi.get(tmdbPath(id.type) + "/" + id.tmdbId + "/images", {});

      if (!images) throw new Error("Missing artwork");

      return { Posters: tmdbImages(images, "posters"), Backdrops: tmdbImages(images, "backdrops") };
    }

    const images = await this.publicData.tv("/shows/" + id.mazeId + "/images");
    const urls = (kind: string) => unique(rows(images).filter(image => image.type === kind).map(image => mazeImage({ original: record(record(image.resolutions).original).url }) ?? ""));

    return { Posters: urls("poster"), Backdrops: urls("background") };
  }

  async artwork(identity: Identity, includeSizes = false) {
    const id = { ...identity };
    const choices: Artwork[] = [];
    const add = (art: Artwork) => {
      if (!choices.some((c) => c.url === art.url)) choices.push(art);
    };

    if (this.settings.wikidata) {
      const wiki = await this.publicData.title(id, []).catch(() => undefined);

      if (wiki) mergeIdentity(id, wiki.identity);
    }

    for (const source of ["tmdb", "tvmaze", "streaming"] as const) {
      const title = await this.fetchTitle(source, id).catch((error: unknown) => {
        if (error instanceof IdentityConflict) throw error;

        return undefined;
      });

      if (!title) continue;
      mergeIdentity(id, title);
      if (title.poster) add({ source, url: title.poster });
      const small = title.show?.imageSet?.verticalPoster?.w240 ?? title.smallPoster;

      if (includeSizes && small) add({ source, url: small });

      if (source !== "streaming") {
        const images = await this.titleImages(id, source).catch(() => undefined);

        for (const url of images?.Posters ?? []) add({ source, url });
      }
    }

    return choices;
  }
}
