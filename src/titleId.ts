import type { Show } from "streaming-availability";
import { TMDB_ID_PROPERTY, TYPE_PROPERTY } from "./properties";

export type TitleType = "movie" | "series";

export interface Identity {
  type: TitleType;
  tmdbId?: number;
  mazeId?: number;
  tvdbId?: number;
  imdbId?: string;
  wikiId?: string;
}

export interface TitleId {
  tmdbId: number;
  type: TitleType;
}

export function toTitleType(value: unknown): TitleType {
  return value === "series" ? "series" : "movie";
}

export const ID_PROPERTIES = [TMDB_ID_PROPERTY, "tvmaze_id", "tvdb_id", "wikidata_id"];

export function numericId(value: unknown): number | undefined {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) value = Number(value);

  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function titleIdentity(fm: Record<string, unknown>): Identity | undefined {
  const tmdbId = numericId(fm[TMDB_ID_PROPERTY]);
  const type = toTitleType(fm[TYPE_PROPERTY]);
  const mazeId = numericId(fm.tvmaze_id);
  const tvdbId = numericId(fm.tvdb_id);
  const id: Identity = { type };

  if (tmdbId) id.tmdbId = tmdbId;
  if (type === "series" && mazeId) id.mazeId = mazeId;
  if (type === "series" && tvdbId) id.tvdbId = tvdbId;
  if (typeof fm.wikidata_id === "string" && /^Q\d+$/.test(fm.wikidata_id)) id.wikiId = fm.wikidata_id;
  if (Object.keys(id).length > 1) return id;
  if (typeof fm.imdb_id === "string" && /^tt\d+$/.test(fm.imdb_id)) return { type, imdbId: fm.imdb_id };
}

export function conflictingIds(a: Identity, b: Identity) {
  const keys = ["tmdbId", "mazeId", "tvdbId", "wikiId"] as const;

  if (a.type !== b.type || keys.some(key => a[key] && b[key] && a[key] !== b[key])) return true;

  return !!(a.imdbId && b.imdbId && a.imdbId !== b.imdbId && !keys.some(key => a[key] && a[key] === b[key]));
}

export function titleKey(id: TitleId): string {
  return `${id.type}:${id.tmdbId}`;
}

export function noteKey(frontmatter: Record<string, unknown>): string | undefined {
  const tmdbId = numericId(frontmatter[TMDB_ID_PROPERTY]);

  if (typeof tmdbId !== "number") return undefined;

  return titleKey({ type: toTitleType(frontmatter[TYPE_PROPERTY]), tmdbId });
}

export function showTitleId(show: Pick<Show, "showType" | "tmdbId">): TitleId {
  return { type: toTitleType(show.showType), tmdbId: Number.parseInt(show.tmdbId.split("/").pop() ?? "", 10) };
}

export function showKey(show: Pick<Show, "showType" | "tmdbId">): string {
  return titleKey(showTitleId(show));
}
