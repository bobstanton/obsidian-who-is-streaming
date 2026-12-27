import { App } from "obsidian";
import type { Identity } from "./titleId";

export async function hasCurrentImage(app: App, path: string, url: string) {
  const file = await app.vault.adapter.stat(path);

  if (file?.type !== "file" || file.size === 0) return false;

  return !url.startsWith("https://image.tmdb.org/") || Date.now() - file.mtime < 180 * 86400000;
}

export function pluginPosterFolder(app: App) {
  return app.vault.configDir + "/plugins/who-is-streaming/posters";
}

export function posterSize(url: string, size: string) {
  const width = size === "large" ? "original" : size === "small" ? "w342" : "w500";

  return url.replace("https://image.tmdb.org/t/p/w500/", "https://image.tmdb.org/t/p/" + width + "/");
}

export function posterName(id: Identity | undefined, url: string) {
  let hash = 0;

  for (const char of url) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;

  return id ? id.type + "-" + (id.tmdbId ?? "tvmaze-" + id.mazeId) + "-" + hash : "poster-" + hash;
}

export function legacyPoster(value: string) {
  return /^(?!\.{1,2}\/)[^/\\]+\/plugins\/who-is-streaming\/posters\/((?:movie|series)-(?:\d+|tvmaze-(?:\d+|undefined))-\d+\.jpg)$/.exec(value)?.[1];
}

export function providerImage(url: string) {
  return /^https:\/\/(?:image\.tmdb\.org|(?:[\w-]+\.)*(?:tvmaze|movieofthenight)\.com)\//i.test(url);
}

export function resolvePosterUrl(app: App, posterString: string): string | null {
  if (legacyPoster(posterString) || /^https?:\/\//i.test(posterString)) {
    return posterString;
  } else if (posterString.startsWith("![[")) {
    const match = posterString.match(/!\[\[(.+?)\]\]/);

    if (match) {
      const posterPath = match[1].split("|")[0];
      const posterFile = app.metadataCache.getFirstLinkpathDest(posterPath, "");

      if (posterFile) {
        return app.vault.getResourcePath(posterFile);
      }
    }
  }

  return null;
}
