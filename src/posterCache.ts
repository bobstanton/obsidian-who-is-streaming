import { Notice, type TFile } from "obsidian";
import { runBulkOperation } from "./bulk";
import { getFrontmatterString } from "./frontmatterUtils";
import { downloadPluginImage } from "./notes";
import { OK, type Outcome } from "./outcome";
import { legacyPoster, pluginPosterFolder, posterName, posterSize, providerImage } from "./posterUtils";
import { POSTER_PROPERTY } from "./properties";
import type { Providers } from "./providers";
import { type Identity, titleIdentity } from "./titleId";
import { getFrontmatter, getVaultTitles } from "./vaultTitles";

interface CachedPoster {
  src: string;
  downloaded: boolean;
}

export class PosterCache {
  private pending = new Map<string, Promise<CachedPoster>>();
  private waiting: Array<() => void> = [];
  private active = 0;
  private busy = false;
  private closed = false;

  constructor(private providers: Providers) {}

  close() {
    this.closed = true;
    for (const resume of this.waiting.splice(0)) resume();
  }

  private async recover(id: Identity | undefined, filename: string) {
    if (!id) throw new Error("Missing title ID.");
    const original = filename.startsWith("series-tvmaze-") ? { ...id, tmdbId: undefined } : id;
    const choices = await this.providers.artwork(id, true);
    const matches = new Set<string>();

    for (const { url } of choices) {
      if (!providerImage(url)) continue;

      for (const size of ["small", "medium", "large"]) {
        const candidate = posterSize(url, size);

        if (posterName(original, candidate) + ".jpg" === filename) matches.add(candidate);
      }
    }

    if (matches.size !== 1) throw new Error("Could not identify the original poster.");

    return [...matches][0];
  }

  private checkActive = () => {
    if (this.closed || this.providers.settings.posterMode !== "plugin") throw new Error("Download canceled.");
  };

  private async load(id: Identity | undefined, path: string, url: string, legacy?: string): Promise<CachedPoster> {
    if (this.active >= 4) await new Promise<void>(resolve => this.waiting.push(resolve));
    this.checkActive();
    this.active++;

    try {
      const { app } = this.providers.plugin;
      const adapter = app.vault.adapter;

      if (legacy) {
        const existing = await adapter.stat(path);

        this.checkActive();
        if (existing?.type === "file" && existing.size !== 0) return { src: adapter.getResourcePath(path), downloaded: false };
      }

      const source = legacy ? await this.recover(id, legacy) : url;

      this.checkActive();
      const downloaded = await downloadPluginImage(app, pluginPosterFolder(app), path, source, this.checkActive);

      return { src: adapter.getResourcePath(path), downloaded };
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }

  private cached(url: string, id?: Identity) {
    const legacy = legacyPoster(url);
    const path = pluginPosterFolder(this.providers.plugin.app) + "/" + (legacy ?? posterName(id, url) + ".jpg");
    const current = this.pending.get(path);

    if (current) return current;
    const task = this.load(id, path, url, legacy).finally(() => this.pending.delete(path));

    this.pending.set(path, task);

    return task;
  }

  async download(url: string, id: Identity) {
    if (!providerImage(url)) throw new Error("Unsupported poster URL.");

    await this.cached(url, id);
  }

  async display(url: string, id?: Identity): Promise<string> {
    const legacy = legacyPoster(url);

    if (this.providers.settings.posterMode !== "plugin" || (!legacy && !providerImage(url))) {
      const { app } = this.providers.plugin;

      return legacy ? app.vault.adapter.getResourcePath(pluginPosterFolder(app) + "/" + legacy) : url;
    }

    try {
      return (await this.cached(url, id)).src;
    } catch {
      return legacy || this.closed ? "" : url;
    }
  }

  async run(action: "download" | "convert") {
    if (this.busy) {
      new Notice("A poster operation is already running.");

      return;
    }

    if (this.closed) return;
    const { app } = this.providers.plugin;
    const convert = action === "convert";
    const files = getVaultTitles(app).filter(({ frontmatter }) => {
      const value = getFrontmatterString(frontmatter, POSTER_PROPERTY);

      return value && (legacyPoster(value) || (!convert && providerImage(value)));
    }).map(entry => entry.file);

    if (!files.length) {
      new Notice(convert ? "No poster paths to convert." : "No posters to download.");

      return;
    }

    this.busy = true;

    try {
      await runBulkOperation(app, files, convert ? "Convert poster paths to URLs" : "Download missing posters", file => this.process(file, convert));
    } finally {
      this.busy = false;
    }
  }

  async process(file: TFile, convert: boolean): Promise<Outcome | "skipped"> {
    const { app } = this.providers.plugin;
    const fm = getFrontmatter(app, file);
    const url = getFrontmatterString(fm, POSTER_PROPERTY);
    const id = titleIdentity(fm);

    if (!url || this.closed) return "skipped";
    const legacy = legacyPoster(url);

    if (convert) {
      if (!legacy) return "skipped";
      const source = await this.recover(id, legacy);

      if (this.closed) return "skipped";
      let converted = false;

      await app.fileManager.processFrontMatter(file, (current: Record<string, unknown>) => {
        if (current[POSTER_PROPERTY] !== url) return;
        current[POSTER_PROPERTY] = source;
        converted = true;
      });

      return converted ? OK : "skipped";
    }

    if (this.providers.settings.posterMode !== "plugin" || (!legacy && !providerImage(url))) return "skipped";

    return (await this.cached(url, id)).downloaded ? OK : "skipped";
  }
}

export class PosterImages {
  private observer?: IntersectionObserver;
  private pending = new WeakMap<Element, () => void>();

  clear() {
    this.observer?.disconnect();
    this.observer = undefined;
    this.pending = new WeakMap();
  }

  show(cache: PosterCache, img: HTMLImageElement, url: string, id?: Identity) {
    const load = () => {
      void cache.display(url, id).then(src => {
        if (!img.isConnected || !src) return;
        img.src = src;
      });
    };

    this.observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        this.observer?.unobserve(entry.target);
        this.pending.get(entry.target)?.();
        this.pending.delete(entry.target);
      }
    });
    this.pending.set(img, load);
    this.observer.observe(img);
  }
}
