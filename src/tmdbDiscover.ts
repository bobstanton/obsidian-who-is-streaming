import type Plugin from "./main";
import { fromTmdb, positive, record, rows, string, tmdbPath, type Data } from "./catalog";
import type { DiscoverParams } from "./discoverOptions";
import { titleKey, type TitleType } from "./titleId";
import type { DiscoverItem, DiscoverResults } from "./discoverQuery";

export async function discoverTmdb(plugin: Plugin, params: DiscoverParams, cursor = "1"): Promise<DiscoverResults> {
  const s = plugin.settings;
  const result: DiscoverResults = { items: [], message: "", warning: "" };

  if (!plugin.tmdbApi.isConfigured()) return { ...result, message: "Add a TMDB key in settings." };
  const services = params.availability === "tmdb" ? params.services : [];

  if (params.availability === "tmdb" && !services.length && Object.keys(s.streamingServicesToSync).length)
    return { ...result, message: "Select a service in the view options." };
  const genreList = await plugin.providers.getGenres();
  const types = params.showType ? [params.showType] : (["movie", "series"] as const);
  const pages = await Promise.all(
    types.map(async (type) => {
      const date = type === "movie" ? "primary_release_date" : "first_air_date";
      const sort =
        params.orderBy === "rating"
          ? "vote_average.desc"
          : params.orderBy === "release_date"
            ? date + ".desc"
            : params.orderBy === "original_title"
              ? (type === "movie" ? "original_title" : "original_name") + ".asc"
              : "popularity.desc";
      const query: Record<string, string> = { page: cursor, sort_by: sort, include_adult: "false" };

      if (params.genres.length) query.with_genres = params.genres.join(params.genresRelation === "and" ? "," : "|");
      if (params.yearMin) query[date + ".gte"] = params.yearMin + "-01-01";
      if (params.yearMax) query[date + ".lte"] = params.yearMax + "-12-31";
      if (params.ratingMin) query["vote_average.gte"] = String(params.ratingMin / 10);
      if (/^[a-z]{2,3}$/.test(params.language)) query.with_original_language = new Intl.Locale(params.language).language;

      if (services.length) {
        query.watch_region = s.country.toUpperCase();
        query.with_watch_providers = services.join("|");
        query.with_watch_monetization_types = params.monetization ?? "flatrate";
      }

      const data = record(await plugin.tmdbApi.get("/discover" + tmdbPath(type), query));

      if (!data.results) result.warning = "Could not load all TMDB results.";
      if (Number(cursor) < Math.min(500, Number(data.total_pages))) result.nextCursor = String(Number(cursor) + 1);

      return rows(data.results).flatMap((row) => {
        return tmdbItem(type, row, genreList) ?? [];
      });
    }),
  );

  result.items = pages.flat();

  return result;
}

function tmdbItem(type: TitleType, row: Data, genres: { id: string; name: string }[]): DiscoverItem | undefined {
  const title = fromTmdb(type, row);

  if (!title) return;
  const ids = new Set(Array.isArray(row.genre_ids) ? row.genre_ids.map(String) : []);

  title.fields.Genres = genres.filter(g => ids.has(g.id)).map(g => g.name);

  return { title, detail: "" };
}

export async function actorTitles(plugin: Plugin, personId: number, characters = plugin.settings.showCharacters): Promise<DiscoverItem[]> {
  const { tmdbApi, settings } = plugin;
  const [credits, genres] = await Promise.all([
    tmdbApi.get("/person/" + personId + "/combined_credits", {}),
    settings.genreSource === "tmdb" && settings.genresCache.length
      ? settings.genresCache
      : genresTmdb(plugin).catch(() => []),
  ]);
  const cast = record(credits).cast;

  if (!Array.isArray(cast)) throw new Error("Could not load acting credits.");
  const titles = new Map<string, DiscoverItem>();

  for (const row of rows(cast)) {
    const type = row.media_type === "tv" ? "series" : row.media_type === "movie" ? "movie" : undefined;

    if (!type) continue;
    const item = tmdbItem(type, row, genres);

    if (!item?.title.tmdbId) continue;
    const key = titleKey({ type, tmdbId: item.title.tmdbId });

    if (titles.has(key)) continue;
    const episodes = type === "series" && positive(row.episode_count);

    item.detail = [
      characters && string(row.character),
      episodes && String(episodes) + (episodes === 1 ? " episode" : " episodes"),
    ].filter(Boolean).join(" · ");
    item.date = string(type === "series" ? row.first_air_date : row.release_date);
    titles.set(key, item);
  }

  return sortCredits([...titles.values()]);
}

export function sortCredits(credits: DiscoverItem[]) {
  return credits.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.title.localeCompare(b.title.title));
}

export async function genresTmdb(plugin: Plugin) {
  const names = new Map<string, string>();

  for (const path of ["/genre/movie/list", "/genre/tv/list"]) {
    for (const genre of rows(record(await plugin.tmdbApi.get(path, {})).genres)) names.set(String(genre.id), string(genre.name));
  }

  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}
