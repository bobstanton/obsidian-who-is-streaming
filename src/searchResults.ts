import { IdentityConflict, mergeIdentity, type Title } from "./catalog";
import { sourceFor, type Source } from "./providerSettings";
import type { WhoIsStreamingSettings } from "./settings";
import type { Identity } from "./titleId";

export function sharesId(a: Identity, b: Identity) {
  return (
    a.type === b.type &&
    ((a.tmdbId && a.tmdbId === b.tmdbId) ||
      (a.type === "series" && a.mazeId && a.mazeId === b.mazeId) ||
      (a.type === "series" && a.tvdbId && a.tvdbId === b.tvdbId) ||
      (a.wikiId && /^Q\d+$/.test(a.wikiId) && a.wikiId === b.wikiId) ||
      (a.imdbId && /^tt\d+$/.test(a.imdbId) && a.imdbId === b.imdbId))
  );
}

export function combineSearchResults(titles: Title[], settings: WhoIsStreamingSettings, movie: Source, series: Source): Title[] {
  const remaining = new Set(titles);
  const results: Title[] = [];

  for (const first of remaining) {
    remaining.delete(first);
    const group = [first];

    for (const member of group) {
      for (const candidate of remaining) {
        if (!sharesId(member, candidate)) continue;
        remaining.delete(candidate);
        group.push(candidate);
      }
    }

    if (group.length === 1) {
      results.push(first);
      continue;
    }

    const identity: Identity = { type: first.type };

    try {
      for (const member of group) mergeIdentity(identity, member);
    } catch (error) {
      if (!(error instanceof IdentityConflict)) throw error;
      results.push(...group);
      continue;
    }

    const preferred = first.type === "movie" ? movie : series;
    const ranked = group.sort((a, b) => Number(b.source === preferred) - Number(a.source === preferred));
    const primary = ranked[0];
    const pick = (field: string, available: (title: Title) => boolean) => {
      const source = sourceFor(settings, first.type, field);

      return ranked.find((t) => t.source === source && available(t)) ?? ranked.find(available);
    };
    const artwork = pick("Poster", (t) => !!t.poster);
    const year = pick("Year", (t) => !!t.year)?.year;
    const overview = pick("Overview", (t) => typeof t.fields.Overview === "string" && !!t.fields.Overview.trim());

    results.push({
      ...primary,
      ...identity,
      sources: [...new Set(ranked.map((t) => t.source))],
      year,
      poster: artwork?.poster,
      smallPoster: artwork?.smallPoster,
      fields: { ...primary.fields, Year: year, Overview: overview?.fields.Overview },
      show: ranked.find((t) => t.show)?.show,
    });
  }

  return results;
}
