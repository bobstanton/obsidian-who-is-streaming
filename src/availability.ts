import Client from "./StreamingAvailabilityApiService";
import type Plugin from "./main";
import type { WhoIsStreamingSettings as Settings, StreamingCountrySetting, StreamingServiceSetting } from "./settings";
import { enabled, preferred, syncSeasons } from "./providerSettings";
import { IdentityConflict, record, rows, string, positive, tmdbPath, type Data } from "./catalog";
import type { Identity } from "./titleId";
import { STREAMING_LINKS_FIELD } from "./fields";
import { SEASON_AVAILABILITY_PROPERTY } from "./properties";
import { buildStreamingServiceFields, eligibleOffers, offerOrder } from "./refreshFields";
import type { Show } from "streaming-availability";

export function syncCountry(s: Settings) {
  const key = preferred(s, "availability") + ":" + s.country;

  if (s.catalogKey === key) return;
  if (s.catalogKey) s.selections[s.catalogKey] = s.streamingServicesToSync;

  if (s.catalogKey.split(":")[0] !== key.split(":")[0]) {
    s.countriesCache = {};
    s.countriesCacheAsOf = new Date(0);
  }

  s.catalogKey = key;
  s.streamingServicesToSync = { ...s.selections[key] };
}

export async function tmdbServices(plugin: Plugin, country: string) {
  const services = new Map<string, StreamingServiceSetting>();

  for (const kind of ["movie", "tv"]) {
    const response = record(await plugin.tmdbApi.get("/watch/providers/" + kind, { watch_region: country.toUpperCase() }));

    if (!response.results) throw new Error("Could not load TMDB services.");

    for (const row of rows(response.results)) {
      const id = String(row.provider_id);

      if (positive(id) && string(row.provider_name)) services.set(id, { id, name: string(row.provider_name) });
    }
  }

  return [...services.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadRegions(plugin: Plugin) {
  const s = plugin.settings;
  const source = preferred(s, "availability");

  if (!enabled(s, source)) return;
  const key = s.catalogKey;

  if (source === "streaming") {
    const copy = { ...s };
    const regions = await new Client(copy).getCountries();

    if (key === s.catalogKey && Object.keys(regions).length) {
      s.countriesCache = regions;
      s.countriesCacheAsOf = copy.countriesCacheAsOf;
    }

    return;
  }

  const regions: Record<string, StreamingCountrySetting> = {};
  const result = record(await plugin.tmdbApi.get("/watch/providers/regions", {}));

  for (const region of rows(result.results)) {
    const countryCode = string(region.iso_3166_1).toLowerCase();

    regions[countryCode] = { countryCode, name: string(region.english_name), services: [] };
  }

  const current = regions[s.country];

  if (current) current.services = await tmdbServices(plugin, s.country);

  if (key === s.catalogKey && Object.keys(regions).length) {
    s.countriesCache = regions;
    s.countriesCacheAsOf = new Date();
  }
}

export function tmdbAvailability(s: Settings, raw: unknown): Data | undefined {
  const region = record(record(record(raw).results)[s.country.toUpperCase()]);

  if (!region.link) return;
  const output: Data = {};
  const types = offerOrder(s).map(type => type === "subscription" ? "flatrate" : type);
  const labels: Record<string, string> = { flatrate: "Available", free: "Free", ads: "Free with ads", rent: "Rent", buy: "Buy" };

  for (const service of Object.values(s.streamingServicesToSync)) {
    const match = types.find(type =>
      rows(region[type]).some((p) => String(p.provider_id) === service.id),
    );

    output[service.name] = match ? labels[match] : "Not available";
  }

  if (s.fieldSources[STREAMING_LINKS_FIELD] !== "off") output["Where to watch"] = region.link;

  return output;
}

type Coverage = Map<number, Set<string>>;

function ranges(numbers: number[]) {
  const result: string[] = [];

  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i];

    while (numbers[i + 1] === numbers[i] + 1) i++;
    result.push("S" + start + (start === numbers[i] ? "" : "–S" + numbers[i]));
  }

  return result.join(", ");
}

function seasonFields(s: Settings, coverage: Coverage | undefined): Data {
  if (!coverage?.size || [...coverage.keys()].some(n => n > coverage.size)) return {};
  const seasons = [...coverage.keys()].sort((a, b) => a - b);
  const partial = Object.values(s.streamingServicesToSync).flatMap(({ id, name }) => {
    const available = seasons.filter(n => coverage.get(n)?.has(id));

    return available.length && available.length < seasons.length ? [name + " (" + ranges(available) + ")"] : [];
  });

  return { [SEASON_AVAILABILITY_PROPERTY]: partial.length ? partial : undefined };
}

function streamingCoverage(s: Settings, show: Show): Coverage | undefined {
  const coverage: Coverage = new Map();

  for (const season of show.seasons ?? []) {
    const label = string(season?.title).trim();

    if (/^specials$/i.test(label)) continue;
    const match = /^(?:season\s*|s)?(\d+)(?:\s*[-:].*)?$/i.exec(label);

    if (!match) return;
    const number = Number(match[1]);

    if (!number) continue;
    const options = season.streamingOptions?.[s.country];

    if (coverage.has(number) || !Array.isArray(options) || options.some(o => !o?.service?.id || !o.type)) return;
    coverage.set(number, new Set(eligibleOffers(s, season).map(offer => offer.service.id)));
  }

  if (show.seasonCount !== undefined && coverage.size !== show.seasonCount) return;

  return coverage;
}

async function tmdbCoverage(plugin: Plugin, id: number): Promise<Coverage | undefined> {
  const { settings, tmdbApi } = plugin;
  const details = record(await tmdbApi.getTitleCredits({ type: "series", tmdbId: id }));
  const numbers = rows(details.seasons).map(season => season.season_number).filter(n => n !== 0);

  if (details.number_of_seasons !== undefined && numbers.length !== details.number_of_seasons) return;
  const coverage: Coverage = new Map();
  const services = Object.values(settings.streamingServicesToSync);

  for (const n of numbers) {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || coverage.has(n)) return;
    const raw = await tmdbApi.get("/tv/" + id + "/season/" + n + "/watch/providers", {});
    const fields = tmdbAvailability(settings, raw);

    if (!fields) return;
    coverage.set(n, new Set(services.filter(service => fields[service.name] !== "Not available").map(service => service.id)));
  }

  return coverage;
}

export async function availability(plugin: Plugin, id: Identity, load: () => Promise<Show | undefined>) {
  const s = plugin.settings;
  const source = preferred(s, "availability");

  if (!id.tmdbId || !enabled(s, source) || !Object.keys(s.streamingServicesToSync).length) return;

  try {
    if (source === "tmdb") {
      const data = await plugin.tmdbApi.get(tmdbPath(id.type) + "/" + id.tmdbId + "/watch/providers", {});
      const fields = tmdbAvailability(s, data);

      if (!fields) return;

      if (syncSeasons(s, id.type)) {
        const coverage = await tmdbCoverage(plugin, id.tmdbId).catch(() => undefined);

        Object.assign(fields, seasonFields(s, coverage));
      }

      return { fields };
    }

    if (source === "streaming") {
      const show = await load();

      if (!show?.streamingOptions) return;
      const fields = Object.fromEntries(buildStreamingServiceFields(s, show).map(f => [f.name, f.value]));

      if (syncSeasons(s, id.type)) Object.assign(fields, seasonFields(s, streamingCoverage(s, show)));

      return { fields, show };
    }
  } catch (error) {
    if (error instanceof IdentityConflict) throw error;
  }
}
