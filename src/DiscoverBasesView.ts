import { TileBasesView } from "./TileBasesView";
import { PosterImages } from "./posterCache";
import { CardCredits, renderDiscoverItem } from "./discoverTiles";
import { discoverTmdb } from "./tmdbDiscover";
import { preferred } from "./providerSettings";
import { BasesAllOptions, BasesViewConfig, ButtonComponent, QueryController } from "obsidian";

import WhoIsStreamingPlugin from "./main";
import { WhoIsStreamingSettings } from "./settings";
import { readPosterSize, readTileMode } from "./titleTiles";
import { isWatched } from "./watchHistory";
import { vaultTitleLookup } from "./vaultTitles";
import { DiscoverParams, getDiscoverViewOptions, readDiscoverParams } from "./discoverOptions";
import { DiscoverItem, fetchDiscoverResults } from "./discoverQuery";

export const DiscoverViewType = "discover";

const OPTION_SETTLE_MS = 800;

export class DiscoverBasesView extends TileBasesView {
  type = DiscoverViewType;
  containerEl: HTMLElement;
  plugin: WhoIsStreamingPlugin;

  private items: DiscoverItem[] = [];
  private nextCursor: string | undefined;
  private message = "";
  private warning = "";
  private loading = false;
  private loadedKey: string | null = null;
  private requestId = 0;
  private settleTimer: number | null = null;

  constructor(controller: QueryController, scrollEl: HTMLElement, plugin: WhoIsStreamingPlugin) {
    super(controller, scrollEl);
    this.plugin = plugin;
    this.containerEl = scrollEl.createDiv({ cls: "who-is-streaming-discover" });
    this.plugin.discoverViews.add(this);
    void this.plugin.providers.getGenres();
  }

  private credits = new CardCredits();
  private posters = new PosterImages();

  onunload(): void {
    this.credits.clear();
    this.posters.clear();
    this.plugin.discoverViews.delete(this);
    this.clearSettleTimer();
    this.requestId++;
  }

  public onDataUpdated(): void {
    const params = readDiscoverParams(this.config, this.plugin.settings);
    const key = JSON.stringify([params, preferred(this.plugin.settings, "discoverSource"), this.plugin.settings.country]);

    if (key === this.loadedKey) {
      this.renderResults();

      return;
    }

    const isFirstLoad = this.loadedKey === null;

    this.requestId++;
    this.loadedKey = key;
    this.clearSettleTimer();

    if (isFirstLoad) {
      void this.loadResults(params);

      return;
    }

    this.loading = true;
    this.renderResults();
    this.settleTimer = this.containerEl.win.setTimeout(() => {
      this.settleTimer = null;
      void this.loadResults(params);
    }, OPTION_SETTLE_MS);
  }

  private clearSettleTimer(): void {
    if (this.settleTimer !== null) {
      this.containerEl.win.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  static getViewOptions(this: void, config: BasesViewConfig, settings: WhoIsStreamingSettings): BasesAllOptions[] {
    return getDiscoverViewOptions(config, settings);
  }

  private async loadResults(params: DiscoverParams, append = false): Promise<void> {
    const requestId = ++this.requestId;

    this.loading = true;

    if (!append) {
      this.items = [];
      this.nextCursor = undefined;
      this.message = "";
      this.warning = "";
    }

    this.renderResults();

    const provider = preferred(this.plugin.settings, "discoverSource");
    const servicesMatch = params.availability === provider;
    const results =
      provider === "streaming" && !servicesMatch && params.list !== "top"
        ? {
            items: [],
            message: "Select Movie of the Night for streaming availability to browse its service catalogs.",
            warning: "",
            nextCursor: undefined,
          }
        : provider === "tmdb"
          ? await discoverTmdb(this.plugin, params, append ? this.nextCursor : undefined)
          : provider === "off"
            ? { items: [], message: "Select a provider for Discover movies and TV.", warning: "", nextCursor: undefined }
            : await fetchDiscoverResults(
                {
                  api: this.plugin.streamingAvailabilityApi,
                  getGenres: () => this.plugin.providers.getGenres(),
                  hasEnabledServices: Object.keys(this.plugin.settings.streamingServicesToSync).length > 0,
                },
                params,
                append ? this.nextCursor : undefined,
              );

    if (requestId !== this.requestId) return;

    this.items = append ? [...this.items, ...results.items] : results.items;
    this.nextCursor = results.nextCursor;
    this.message = results.message;
    this.warning = results.warning;
    this.loading = false;
    this.renderResults();
  }

  private renderResults(): void {
    const el = this.containerEl;

    this.posters.clear();
    this.credits.clear();
    el.empty();

    if (this.warning) el.createDiv({ cls: "discover-warning", text: this.warning });

    if (this.message && !this.loading) {
      el.createDiv({ cls: "who-is-streaming-empty", text: this.message });

      return;
    }

    const existing = vaultTitleLookup(this.app);
    const hideInVault = this.config.get("hideInVault") === true;
    const visible = this.items.filter((item) => !hideInVault || !existing(item.title));

    if (visible.length === 0 && !this.loading) {
      const text =
        this.items.length > 0
          ? "All listed titles are already in the vault."
          : "Nothing found. Check that streaming services are enabled in settings, or try different options.";

      el.createDiv({ cls: "who-is-streaming-empty", text });
    }

    const mode = readTileMode(this.config, "poster");
    const grid = el.createDiv({ cls: `who-is-streaming-results ${mode}-view` });

    if (mode === "poster") {
      grid.setCssProps({ "--poster-size": `${readPosterSize(this.config, this.plugin.settings.gridPosterSize)}px` });
    }

    for (const item of visible) {
      const note = existing(item.title);

      renderDiscoverItem(this.plugin, grid, item, mode, this.credits, note && { file: note.file, watched: isWatched(note.frontmatter), frontmatter: note.frontmatter, posters: this.posters });
    }

    if (visible.length) this.restoreScroll();

    if (this.loading) {
      el.createDiv({ cls: "discover-status", text: "Loading..." });
    } else if (this.nextCursor) {
      const more = el.createDiv({ cls: "discover-status" });

      new ButtonComponent(more)
        .setButtonText("Load more")
        .onClick(() => void this.loadResults(readDiscoverParams(this.config, this.plugin.settings), true));
    }
  }
}
