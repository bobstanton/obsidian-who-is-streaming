import type Plugin from "./main";
import { mazeCredits, positive, record, rows, string } from "./catalog";
import type { Source } from "./providerSettings";
import { creditCandidates, type PersonMatch } from "./tmdb";
import type { Identity } from "./titleId";

export interface CastEpisode {
  label: string;
  load: () => Promise<PersonMatch[]>;
}
export interface CastCatalog {
  cast: PersonMatch[];
  maze: boolean;
  seasons?: () => Promise<number[]>;
  episodes?: (season: number) => Promise<CastEpisode[]>;
}

function distinct(cast: PersonMatch[]) {
  const people = new Map<number, PersonMatch>();

  for (const person of cast) {
    const existing = people.get(person.id);

    if (!existing) people.set(person.id, person);
    else if (person.description && !existing.description.split(", ").includes(person.description))
      existing.description = [existing.description, person.description].filter(Boolean).join(", ");
  }

  return [...people.values()];
}

function tmdbCast(raw: unknown) {
  const data = record(raw);

  if (!Array.isArray(data.cast) && !Array.isArray(data.guest_stars)) throw new Error("Missing credits");

  return distinct(creditCandidates({ cast: [...rows(data.cast), ...rows(data.guest_stars)] }, false));
}

function seasonNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

function seasons(values: unknown[]) {
  return [...new Set(values.filter(seasonNumber))].sort((a, b) => a - b);
}

function episodeLabel(number: unknown, name: unknown) {
  return [positive(number) ? "Episode " + Number(number) : "Special", string(name)].filter(Boolean).join(" - ");
}

export async function castCatalog(plugin: Plugin, title: Identity, source: Source): Promise<CastCatalog | undefined> {
  if (source === "tmdb" && title.tmdbId) {
    const api = plugin.tmdbApi;
    const id = title.tmdbId;

    if (title.type === "movie") {
      const data = record(await api.getTitleCredits({ type: "movie", tmdbId: id }));

      return { maze: false, cast: tmdbCast(data.credits) };
    }

    const path = "/tv/" + id;

    return {
      maze: false,
      cast: tmdbCast(await api.getSeriesCredits(id)),
      seasons: async () => {
        const data = record(await api.getTitleCredits({ type: "series", tmdbId: id }));

        if (!Array.isArray(data.seasons)) throw new Error("Missing seasons");

        return seasons(rows(data.seasons).map((s) => s.season_number));
      },
      episodes: async (season) => {
        const prefix = path + "/season/" + season;
        const data = record(await api.get(prefix, {}));

        if (!Array.isArray(data.episodes)) throw new Error("Missing episodes");

        return rows(data.episodes).flatMap((ep) => {
          const number = positive(ep.episode_number);

          if (!number) return [];

          return [
            {
              label: episodeLabel(number, ep.name),
              load: async () => tmdbCast(await api.get(prefix + "/episode/" + number + "/credits", {})),
            },
          ];
        });
      },
    };
  }

  if (source !== "tvmaze" || title.type !== "series") return;
  const api = plugin.providers.publicData;
  const id = await api.mazeId({ ...title });

  if (!id) return;
  const data = await api.series(id, true);
  const embedded = record(record(data)._embedded);

  if (!Array.isArray(embedded.cast)) return;
  const bySeason = new Map<number, number>();

  for (const row of rows(embedded.seasons)) {
    const seasonId = positive(row.id);

    if (seasonId && seasonNumber(row.number)) bySeason.set(row.number, seasonId);
  }

  return {
    maze: true,
    cast: distinct(mazeCredits(data, false)),
    seasons: async () => seasons([...bySeason.keys()]),
    episodes: async (season) => {
      const seasonId = bySeason.get(season);

      if (!seasonId) return [];
      const list = await api.tv("/seasons/" + seasonId + "/episodes?embed=guestcast");

      if (!Array.isArray(list)) throw new Error("Missing episodes");

      return rows(list).flatMap(ep => {
        const episodeId = positive(ep.id);

        if (!episodeId) return [];

        return [{
          label: episodeLabel(ep.number, ep.name),
          load: async () => {
            const embeddedCast = record(ep._embedded).guestcast;
            const cast = Array.isArray(embeddedCast) ? embeddedCast : await api.tv("/episodes/" + episodeId + "/guestcast");

            if (!Array.isArray(cast)) throw new Error("Missing guest cast");

            return distinct(mazeCredits({ _embedded: { cast } }, false));
          },
        }];
      });
    },
  };
}
