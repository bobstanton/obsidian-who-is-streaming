import { isRecord } from "./frontmatterUtils";
import { normaliseTitle } from "./vaultTitles";
import { TitleType } from "./titleId";

const IMAGE_URL = "https://image.tmdb.org/t/p/w500";

export const MAX_YEAR_DIFFERENCE = 5;
const MAX_CAST = 10;

export interface TmdbSearchResult {
  id: number;
  title: string;
  originalTitle: string;
  year: number | undefined;
}

export interface TmdbDetails {
  id: number;
  type: TitleType;
  title: string;
  year: number | undefined;
  lastAirYear: number | undefined;
  runtime: number | undefined;
  genres: string[];
  directors: string[];
  cast: string[];
  overview: string | undefined;
  posterUrl: string | undefined;
  rating: number | undefined;
  seasons: number | undefined;
  episodes: number | undefined;
}

export function pickMovie(results: TmdbSearchResult[], title: string, year: number | undefined, tolerance: number): number | undefined {
  const wanted = normaliseTitle(title);
  const named = results.filter((result) =>
    normaliseTitle(result.title) === wanted || normaliseTitle(result.originalTitle) === wanted);

  if (year === undefined) return named.length === 1 ? named[0].id : undefined;

  const close = named.filter((result) => result.year !== undefined && Math.abs(result.year - year) <= tolerance);

  if (close.length <= 1) return close[0]?.id;

  const exact = close.filter(result=>result.year===year);

  return exact.length===1 ? exact[0].id : undefined;
}

export function parseSearchResults(response: unknown): TmdbSearchResult[] {
  return records(asRecord(response)["results"]).flatMap((result) => {
    const id = asNumber(result["id"]);

    if (id === undefined) return [];

    return [{
      id,
      title: asString(result["title"]) ?? "",
      originalTitle: asString(result["original_title"]) ?? "",
      year: yearOf(result["release_date"]),
    }];
  });
}

export function parseFoundId(type: TitleType, response: unknown): number | undefined {
  const matches = records(asRecord(response)[type === "movie" ? "movie_results" : "tv_results"]);
  const first=matches.length===1?matches[0]:undefined;

  return first ? asNumber(first["id"]) : undefined;
}

export function parseDetails(type: TitleType, id: number, response: unknown): TmdbDetails | undefined {
  if (!isRecord(response)) return undefined;

  const isMovie = type === "movie";
  const credits = asRecord(response["credits"]);
  const cast = records(credits["cast"]).sort((a, b) => (asNumber(a["order"]) ?? 0) - (asNumber(b["order"]) ?? 0));
  const directors = isMovie ? records(credits["crew"]).filter((person) => person["job"] === "Director") : records(response["created_by"]);
  const episodeRuntimes: unknown[] = Array.isArray(response["episode_run_time"]) ? response["episode_run_time"] : [];
  const posterPath = asString(response["poster_path"]);
  const votes = asNumber(response["vote_count"]) ?? 0;

  return {
    id,
    type,
    title: asString(isMovie ? response["title"] : response["name"]) ?? "",
    year: yearOf(isMovie ? response["release_date"] : response["first_air_date"]),
    lastAirYear: isMovie ? undefined : yearOf(response["last_air_date"]),
    runtime: asNumber(isMovie ? response["runtime"] : episodeRuntimes[0]) || undefined,
    genres: names(records(response["genres"])),
    directors: names(directors),
    cast: names(cast.slice(0, MAX_CAST)),
    overview: asString(response["overview"]) || undefined,
    posterUrl: posterPath ? `${IMAGE_URL}${posterPath}` : undefined,
    rating: votes > 0 ? asNumber(response["vote_average"]) : undefined,
    seasons: asNumber(response["number_of_seasons"]),
    episodes: asNumber(response["number_of_episodes"]),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function names(items: Record<string, unknown>[]): string[] {
  return [...new Set(items.flatMap((item) => (typeof item["name"] === "string" && item["name"] ? [item["name"]] : [])))];
}

function yearOf(date: unknown): number | undefined {
  const year = typeof date === "string" ? Number.parseInt(date.slice(0, 4), 10) : Number.NaN;

  return Number.isFinite(year) ? year : undefined;
}

export interface PersonMatch {
  searchResult?: boolean;
  maze?: boolean;
  id: number;
  name: string;
  description: string;
  image?: string;
}

function personMatch(person: Record<string, unknown>, description: string): PersonMatch[] {
  const id = asNumber(person.id);
  const name = asString(person.name);
  const path = asString(person.profile_path);

  if (!id || !name) return [];

  return [{ id, name, description, image: path ? "https://image.tmdb.org/t/p/w185" + path : undefined }];
}

export function creditCandidates(response: unknown, director: boolean): PersonMatch[] {
  const data = asRecord(response);
  const credits = asRecord(data.credits ?? data);

  return director
    ? [...records(data.created_by).flatMap(p => personMatch(p, "Creator")),
      ...records(credits.crew).filter(p => p.job === "Director" || records(p.jobs).some(j => j.job === "Director"))
        .flatMap(p => personMatch(p, "Director"))]
    : records(credits.cast).flatMap(p => personMatch(p, asString(p.character) || records(p.roles).map(role => asString(role.character)).filter(Boolean).join(", ") || "Cast"));
}

function creditKey(name: string, director: boolean) {
  return (director ? "director:" : "cast:") + name.normalize().toLowerCase();
}

export function indexCredits(response: unknown) {
  const index = new Map<string, Map<number, PersonMatch>>();

  for (const director of [true, false]) {
    for (const match of creditCandidates(response, director)) {
      const key = creditKey(match.name, director);
      const matches = index.get(key) ?? new Map<number, PersonMatch>();

      if (!matches.get(match.id)?.image) matches.set(match.id, match);
      index.set(key, matches);
    }
  }

  return (name: string, director: boolean) => [...(index.get(creditKey(name, director))?.values() ?? [])];
}

export function matchCredits(response: unknown, name: string, director: boolean): PersonMatch[] {
  return indexCredits(response)(name, director);
}

export function creditPhoto(matches: PersonMatch[]): string | undefined {
  return matches.length === 1 ? matches[0].image : undefined;
}

function departmentLabel(value: unknown): string {
  const label = asString(value)?.trim() ?? "";

  return label.toLowerCase() === "acting" ? "" : label;
}

export function parsePeople(response: unknown): PersonMatch[] {
  return records(asRecord(response).results).flatMap(p => personMatch(p, [
    departmentLabel(p.known_for_department),
    ...records(p.known_for).map(title => asString(title.title ?? title.name)),
  ].filter(Boolean).join(", "))).map(match => ({ ...match, searchResult: true }));
}

export function parseProfile(response: unknown) {
  const data = asRecord(response);
  const [person] = personMatch(data, departmentLabel(data.known_for_department));

  if (!person) return undefined;

  return {
    ...person,
    wikiId: asString(asRecord(data.external_ids).wikidata_id),
    biography: asString(data.biography),
    birth: asString(data.birthday),
    birthplace: asString(data.place_of_birth),
    death: asString(data.deathday),
  };
}
