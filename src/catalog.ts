import { decode } from "he";
import type { Show } from "streaming-availability";
import type { Identity, TitleType } from "./titleId";
import { conflictingIds, numericId, showTitleId } from "./titleId";
import { isRecord } from "./frontmatterUtils";
import { parseDetails, type PersonMatch } from "./tmdb";
import type { Catalog, Source } from "./providerSettings";
import { NOTE_NAME_FIELD } from "./fields";

export type Data = Record<string, unknown>;
export const record = (v: unknown): Data => (isRecord(v) ? v : {});
export const rows = (v: unknown): Data[] => (Array.isArray(v) ? v.filter(isRecord) : []);
export const string = (v: unknown) => (typeof v === "string" ? v : "");
export const positive = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
export const present = (v: unknown) => v != null && v !== "" && (!Array.isArray(v) || v.length > 0);
export const unique = (names: string[]) => [...new Set(names.filter(Boolean))];
export const tmdbPath = (type: TitleType) => (type === "series" ? "/tv" : "/movie");

export function mazeImage(value: unknown, large = false) {
  const image = record(value);
  const url = string(large ? (image.original ?? image.medium) : (image.medium ?? image.original));

  return /^https:\/\/(?:[\w-]+\.)*tvmaze\.com\//.test(url) ? url : undefined;
}

export interface Title extends Identity {
  source: Catalog | "wikidata";
  sources?: Title["source"][];
  title: string;
  year?: number;
  end?: number;
  poster?: string;
  smallPoster?: string;
  fields: Data;
  show?: Show;
}
export interface Artwork {
  source: Catalog;
  url: string;
}

export function fromShow(show: Show): Title {
  const year = show.releaseYear ?? show.firstAirYear;

  if (!positive(showTitleId(show).tmdbId)) throw new Error("Missing Movie of the Night title ID.");

  return {
    ...showTitleId(show),
    source: "streaming",
    show,
    title: show.title,
    year,
    end: show.lastAirYear,
    imdbId: /^tt\d+$/.test(show.imdbId) ? show.imdbId : undefined,
    poster: show.imageSet?.verticalPoster?.w480 ?? show.imageSet?.verticalPoster?.w240,
    fields: {
      [NOTE_NAME_FIELD]: show.title,
      Year: year,
      Overview: decode(show.overview || ""),
      Cast: show.cast,
      Directors: show.directors,
      Genres: show.genres?.map((g) => g.name),
      Runtime: show.runtime,
      Seasons: show.seasonCount,
      Episodes: show.episodeCount,
      "Streaming Availability rating": show.rating,
    },
  };
}

export function fromTmdb(type: TitleType, raw: unknown): Title | undefined {
  const data = record(raw);
  const id = positive(data.id);

  if (!id) return;
  const t = parseDetails(type, id, data);

  if (!t?.title) return;
  const ids = record(data.external_ids);
  const next = record(data.next_episode_to_air);

  return {
    source: "tmdb",
    type,
    tmdbId: id,
    tvdbId: type === "series" ? numericId(ids.tvdb_id) : undefined,
    imdbId: string(ids.imdb_id || data.imdb_id) || undefined,
    wikiId: string(ids.wikidata_id) || undefined,
    title: t.title,
    year: t.year,
    end: t.lastAirYear,
    poster: t.posterUrl,
    fields: {
      [NOTE_NAME_FIELD]: t.title,
      Year: t.year,
      Overview: t.overview,
      Cast: t.cast,
      Directors: t.directors,
      Genres: t.genres,
      Runtime: t.runtime,
      Seasons: t.seasons,
      Episodes: t.episodes,
      "TMDB rating": t.rating && Math.round(t.rating * 10) / 10,
      "Original language": data.original_language,
      "Country of origin": data.origin_country,
      "Production companies": rows(data.production_companies).map((c) => c.name),
      "Series status": data.status,
      "Next episode": next.name,
      "Next air date": next.air_date,
    },
  };
}

export function mazeCredits(raw: unknown, director: boolean): PersonMatch[] {
  const embedded = record(record(raw)._embedded);

  return rows(director ? embedded.crew : embedded.cast).flatMap((entry) => {
    if (director && entry.type !== "Director") return [];
    const person = record(entry.person);
    const id = positive(person.id);
    const name = string(person.name);

    return id && name
      ? [
          {
            id,
            name,
            maze: true,
            image: mazeImage(person.image),
            description: director ? "Director" : string(record(entry.character).name),
          },
        ]
      : [];
  });
}

export function fromMaze(raw: unknown): Title | undefined {
  const data = record(raw);
  const mazeId = positive(data.id);
  const title = string(data.name);

  if (!mazeId || !title) return;
  const year = positive(string(data.premiered).slice(0, 4));
  const embedded = record(data._embedded);
  const next = record(embedded.nextepisode);
  const network = record(data.network ?? data.webChannel);

  return {
    source: "tvmaze",
    type: "series",
    mazeId,
    tvdbId: numericId(record(data.externals).thetvdb),
    imdbId: string(record(data.externals).imdb) || undefined,
    title,
    year,
    end: positive(string(data.ended).slice(0, 4)),
    poster: mazeImage(data.image, true),
    smallPoster: mazeImage(data.image),
    fields: {
      [NOTE_NAME_FIELD]: title,
      Year: year,
      Overview: decode(
        string(data.summary)
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      ),
      Cast: unique(mazeCredits(data, false).map((p) => p.name)),
      Directors: unique(mazeCredits(data, true).map((p) => p.name)),
      Genres: data.genres,
      Runtime: data.runtime ?? data.averageRuntime,
      Seasons: rows(embedded.seasons).length || undefined,
      Episodes: rows(embedded.episodes).length || undefined,
      "Series status": data.status,
      "Next episode": next.name,
      "Next air date": next.airdate,
      "Original language": data.language,
      "Country of origin": record(network.country).name,
    },
  };
}

export function identifiers(id: Identity): Data {
  return Object.fromEntries(
    Object.entries({
      Type: id.type,
      tmdb_id: id.tmdbId,
      tvmaze_id: id.mazeId,
      tvdb_id: id.type === "series" ? id.tvdbId : undefined,
      wikidata_id: id.wikiId,
    }).filter(([, v]) => present(v)),
  );
}

export class IdentityConflict extends Error {}

export function mergeIdentity(id: Identity, other: Identity) {
  if (conflictingIds(id, other))
    throw new IdentityConflict("Conflicting title IDs. Use Search to select a match.");
  id.tmdbId ??= other.tmdbId;
  id.mazeId ??= other.mazeId;
  if (id.type === "series") id.tvdbId ??= other.tvdbId;
  id.imdbId ??= other.imdbId;
  id.wikiId ??= other.wikiId;
}

export function pickValue(order: Source[], values: Map<Source, Data>, key: string) {
  return order.map((source) => values.get(source)?.[key]).find(present);
}
