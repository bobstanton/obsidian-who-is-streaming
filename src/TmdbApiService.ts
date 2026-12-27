import { isRecord } from "./frontmatterUtils";
import { labels } from "./providerSettings";
import { Notice, requestUrl } from "obsidian";
import { WhoIsStreamingSettings } from "./settings";
import { numericId, type TitleId, type TitleType } from "./titleId";
import { matchCredits, parsePeople, parseProfile, MAX_YEAR_DIFFERENCE, TmdbSearchResult, parseFoundId, parseSearchResults, pickMovie } from "./tmdb";

const API_URL = "https://api.themoviedb.org/3";
const MAX_RETRIES = 3;

export default class TmdbApiService {
  private cache = new Map<string, { body: unknown; expires: number }>();
  private posterSizes?: Promise<number[]>;
  private warnedAboutKey = false;

  constructor(private settings: WhoIsStreamingSettings) {}

  clearCache(){
    this.cache.clear();
    this.posterSizes = undefined;
    this.warnedAboutKey=false;
  }

  isConfigured(): boolean {
    return this.settings.tmdbApiKey.trim().length > 0;
  }

  async previewPoster(url: string, width: number): Promise<string> {
    if (!url.startsWith("https://image.tmdb.org/t/p/w500/") || !this.isConfigured()) return url;
    this.posterSizes ??= this.get("/configuration", {}).then(data => {
      const images = isRecord(data) ? data.images : undefined;

      if (!isRecord(images) || !Array.isArray(images.poster_sizes)) return [];

      return images.poster_sizes.flatMap((size: unknown) =>
        typeof size === "string" && /^w\d+$/.test(size) ? [Number(size.slice(1))] : [],
      ).sort((a, b) => a - b);
    }).catch(() => []);
    const size = (await this.posterSizes).find(size => size >= width);

    return size && size < 500 ? url.replace("/w500/", "/w" + size + "/") : url;
  }

  async findByExternalId(type: TitleType, ids: { tvdbId?: number; wikiId?: string; imdbId?: string }): Promise<number | undefined> {
    const tvdb = type === "series" && numericId(ids.tvdbId);
    const sources: [string, string][] = [];

    if (tvdb) sources.push([String(tvdb), "tvdb_id"]);
    if (ids.wikiId && /^Q\d+$/.test(ids.wikiId)) sources.push([ids.wikiId, "wikidata_id"]);
    if (!sources.length && ids.imdbId && /^tt\d+$/.test(ids.imdbId)) sources.push([ids.imdbId, "imdb_id"]);

    for (const [externalId, source] of sources) {
      const response = await this.get("/find/" + externalId, { external_source: source });
      const found = parseFoundId(type, response);

      if (found !== undefined) return found;
    }

    return undefined;
  }

  async searchMovies(title: string, year?: number): Promise<TmdbSearchResult[]> {
    const params: Record<string, string> = { query: title, include_adult: "false" };

    if (year !== undefined) params["year"] = String(year);

    return parseSearchResults(await this.get("/search/movie", params));
  }

  async findMovieId(title: string, year?: number): Promise<number | undefined> {
    if (year !== undefined) {
      const id = pickMovie(await this.searchMovies(title, year), title, year, 1);

      if (id !== undefined) return id;
    }

    return pickMovie(await this.searchMovies(title), title, year, MAX_YEAR_DIFFERENCE);
  }

  getTitleCredits(title: TitleId) {
    const path = title.type === "movie" ? "/movie/" : "/tv/";

    return this.get(path + title.tmdbId, { append_to_response: "credits,external_ids" });
  }

  getSeriesCredits(id: number) {
    return this.get("/tv/" + id + "/aggregate_credits", {});
  }

  async findPerson(name: string, director: boolean, title?: TitleId) {
    if (title?.tmdbId) {
      const details = await this.getTitleCredits(title);
      let matches = matchCredits(details, name, director);

      if (!matches.length && title.type === "series" && details) {
        matches = matchCredits(await this.getSeriesCredits(title.tmdbId), name, director);
      }

      if (matches.length) return { matches, confirmed: matches.length === 1, failed: false };
    }

    return { ...await this.searchPeople(name), confirmed: false };
  }

  async searchPeople(name: string, page = 1) {
    const results = await this.get("/search/person", { query: name, include_adult: "false", page: String(page) });
    const valid = isRecord(results) && Array.isArray(results.results);
    const pages = valid ? numericId(results.total_pages) ?? 1 : 1;

    return { matches: parsePeople(results), pages: Math.min(pages, 500), failed: !valid };
  }

  async getPerson(id: number) {
    return parseProfile(await this.get("/person/" + id, { append_to_response: "external_ids" }));
  }

  async get(path: string, params: Record<string, string>): Promise<unknown> {
    const key = this.settings.tmdbApiKey.trim();

    if (key.length === 0) return undefined;

    const query = new URLSearchParams(params);
    const cacheKey = `${path}?${query.toString()}`;

    const cached = this.cache.get(cacheKey);

    if (cached && cached.expires > Date.now()) return cached.body;

    const isToken = key.includes(".");
    const headers: Record<string, string> = { Accept: "application/json" };

    if (isToken) headers["Authorization"] = `Bearer ${key}`;
    else query.set("api_key", key);

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      let status: number;
      let body: unknown;
      let retryAfter: string | undefined;

      try {
        const response = await requestUrl({ url: `${API_URL}${path}?${query.toString()}`, headers, throw: false });

        status = response.status;
        retryAfter = response.headers["retry-after"] ?? response.headers["Retry-After"];
        body = status === 200 ? response.json : undefined;
      } catch (error: unknown) {
        console.debug("Who Is Streaming: TMDB request failed", error);

        return undefined;
      }

      if (status === 200) {
        const lifetime = /^\/person\/\d+$/.test(path) ? 30 * 86400000 : 900000;

        if (this.cache.size>=250)this.cache.delete(this.cache.keys().next().value ?? "");
        if (key===this.settings.tmdbApiKey.trim()) this.cache.set(cacheKey, { body, expires: Date.now() + lifetime });

        return body;
      }

      if (status === 429) {
        const seconds = Number.parseInt(retryAfter ?? "", 10);

        await wait((Number.isFinite(seconds) ? seconds : 2) * 1000);
        continue;
      }

      if (status === 401 && !this.warnedAboutKey) {
        this.warnedAboutKey = true;
        new Notice(`${labels.tmdb} rejected the API key. Check it in settings.`, 10000);
      }

      return undefined;
    }

    return undefined;
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
