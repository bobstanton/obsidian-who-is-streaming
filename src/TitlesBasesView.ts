import { TileBasesView } from "./TileBasesView";
import { PosterImages } from "./posterCache";
import { BasesAllOptions, BasesEntry, BasesViewConfig, QueryController, TFile } from "obsidian";
import WhoIsStreamingPlugin from "./main";
import { getTileViewOptions, renderNoteTiles } from "./titleTiles";
import { isTitleNote } from "./frontmatterUtils";
import { titleIdentity } from "./titleId";

export const TitlesViewType = "movies";

export class TitlesBasesView extends TileBasesView {
  type = TitlesViewType;
  containerEl: HTMLElement;
  plugin: WhoIsStreamingPlugin;
  private posters = new PosterImages();

  constructor(controller: QueryController, scrollEl: HTMLElement, plugin: WhoIsStreamingPlugin) {
    super(controller, scrollEl);
    this.plugin = plugin;
    this.containerEl = scrollEl.createDiv({ cls: "who-is-streaming-bases-view" });
    this.plugin.registerTitlesView(this);
  }

  onload(): void {
  }

  onunload(): void {
    this.posters.clear();
    this.plugin.unregisterTitlesView(this);
  }

  public getDisplayedFiles(): TFile[] {
    if (!this.data) return [];

    return this.data.data
      .filter(entry => this.hasTitleId(entry))
      .map(entry => entry.file)
      .filter(file => file.extension === "md");
  }

  public focus(): void {
    this.containerEl.focus({ preventScroll: true });
  }

  public onDataUpdated(): void {
    this.render();
  }

  private getFrontmatter(entry: BasesEntry): Record<string, unknown> {
    const cache = this.app.metadataCache.getFileCache(entry.file);

    return cache?.frontmatter || {};
  }

  private hasTitleId(entry: BasesEntry): boolean {
    return !!titleIdentity(this.getFrontmatter(entry));
  }

  private render(): void {
    this.posters.clear();
    this.containerEl.empty();

    if (!this.data || this.data.data.length === 0) {
      this.containerEl.createDiv({
        text: "No titles found.",
        cls: "who-is-streaming-empty",
      });

      return;
    }

    const filteredEntries = this.data.data.filter(entry => isTitleNote(this.getFrontmatter(entry)));

    if (filteredEntries.length === 0) {
      this.containerEl.createDiv({
        text: "No identified titles found.",
        cls: "who-is-streaming-empty",
      });

      return;
    }

    const notes = filteredEntries.map((entry) => ({ file: entry.file, frontmatter: this.getFrontmatter(entry) }));

    renderNoteTiles(this.containerEl, this.app, this.config, this.plugin.settings, notes, "cards", this.plugin.people, this.posters);
    this.restoreScroll();
  }

  static getViewOptions(this: void, config: BasesViewConfig): BasesAllOptions[] {
    return getTileViewOptions(config, "cards");
  }
}
