import type { BiographySource } from "./wikipedia";
import type { StreamingServiceSetting, WhoIsStreamingSettings as Settings } from "./settings";
import type { TitleType } from "./titleId";
import { NOTE_NAME_FIELD, SHARED_FIELDS, STREAMING_AVAILABILITY_FIELD } from "./fields";

export const labels = {
  auto: "Automatic",
  default: "Default",
  streaming: "Movie of the Night",
  tmdb: "TMDB",
  tvmaze: "TVmaze",
  wikidata: "Wikidata",
  jellyfin: "Jellyfin",
  off: "Off",
};
export type Source = keyof typeof labels;
export type Catalog = "tmdb" | "tvmaze" | "streaming";
const preferences = {
  movieSearch: "auto",
  seriesSearch: "auto",
  discoverSource: "auto",
  availability: "auto",
  movieDetails: "auto",
  seriesDetails: "auto",
  moviePoster: "auto",
  seriesPoster: "auto",
  peopleSource: "auto",
  photoSource: "auto",
} satisfies Record<string, Source>;

export const providerDefaults = {
  ...(preferences as Record<keyof typeof preferences, Source>),
  tvmaze: true,
  wikidata: true,
  metadataFallback: true,
  imageFallback: true,
  includeFree: false,
  includeRentals: false,
  includePurchases: false,
  seasonAvailability: false,
  showCharacters: true,
  showDates: true,
  showBirthplace: true,
  showAwards: false,
  biographySource: "auto" as BiographySource,
  artworkSize: "medium",
  overrides: {} as Record<string, Source>,
  selections: {} as Record<string, Record<string, StreamingServiceSetting>>,
  catalogKey: "",
  genreSource: "",
};
export const extras = [
  "Original language",
  "Country of origin",
  "Production companies",
  "Awards",
  "Wikipedia URL",
  "Series status",
  "Next episode",
  "Next air date",
];

export function supports(field: string, type: TitleType): Source[] {
  if (type === "movie" && ["Seasons", "Episodes", "Series status", "Next episode", "Next air date"].includes(field)) return [];
  if (field === "Awards" || field === "Wikipedia URL") return ["wikidata"];
  const sources: Source[] = extras.includes(field) ? ["tmdb"] : ["tmdb", "streaming"];

  if (type === "series" && field !== "Production companies") sources.push("tvmaze");
  if (
    [
      NOTE_NAME_FIELD,
      "Year",
      "Runtime",
      "Seasons",
      "Episodes",
      "Cast",
      "Directors",
      "Genres",
      "Country of origin",
      "Production companies",
      "Original language",
    ].includes(field)
  )
    sources.push("wikidata");
  if (field === "Runtime") sources.push("jellyfin");

  return sources;
}

export function enabled(s: Settings, p: Source) {
  if (p === "tmdb") return !!s.tmdbApiKey.trim();
  if (p === "streaming") return !!s.apiKey.trim();
  if (p === "tvmaze" || p === "wikidata") return s[p];

  return p === "jellyfin";
}

export function preferred(s: Settings, key: keyof typeof preferences): Source {
  if (s[key] !== "auto") return s[key];
  const order: Source[] =
    key === "availability"
      ? ["streaming", "tmdb"]
      : key.startsWith("series")
        ? ["tvmaze", "tmdb", "streaming"]
        : key === "peopleSource" || key === "photoSource"
          ? ["tmdb", "tvmaze"]
          : ["tmdb", "streaming"];

  if (["movieSearch", "seriesSearch", "movieDetails", "seriesDetails"].includes(key)) order.push("wikidata");

  return order.find((p) => enabled(s, p)) ?? "off";
}

export function syncSeasons(s: Settings, type: TitleType) {
  return type === "series" && s.seasonAvailability && preferred(s, "availability") !== "off"
    && Object.keys(s.streamingServicesToSync).length > 0;
}

export function sourceFor(s: Settings, type: TitleType, field: string): Source {
  if (field === "Poster")
    return s.posterMode === "none" ? "off" : preferred(s, type === "movie" ? "moviePoster" : "seriesPoster");
  const options = supports(field, type);

  if (!options.length) return "off";
  const override = s.overrides[type + ":" + field];

  if (override && (override === "off" || options.includes(override))) return override;
  if (extras.includes(field)) return "off";
  const primary = preferred(s, type === "movie" ? "movieDetails" : "seriesDetails");

  return options.includes(primary) ? primary : "off";
}

export function migrateProviders(s: Settings, data: Record<string, unknown>) {
  s.overrides = { ...s.overrides };
  s.selections = { ...s.selections };
  if ("movieSearch" in data || !Object.keys(data).length) return;
  if (s.fieldSources[STREAMING_AVAILABILITY_FIELD] === "off") s.availability = "off";
  if (s.fieldSources.Poster !== "streaming") s.moviePoster = s.seriesPoster = s.fieldSources.Poster;

  for (const type of ["movie", "series"] as const) {
    for (const field of SHARED_FIELDS) {
      const value = s.fieldSources[field];

      if (value !== "streaming" && field !== "Poster") s.overrides[type + ":" + field] = value;
    }
  }

  s.catalogKey = "streaming:" + s.country;
}
