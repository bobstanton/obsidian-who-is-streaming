import { renderBlockError } from "./blockError";
import { MarkdownRenderChild, type TAbstractFile, type TFile } from "obsidian";
import type Plugin from "./main";
import { MOVIE_BLOCK, type MovieOptions, parseMovieOptions } from "./movieOptions";
import { PosterImages } from "./posterCache";
import { buildNoteTile, renderNoteTile } from "./titleTiles";
import { getFrontmatter, getNoteTitle } from "./vaultTitles";

export function registerMovieBlock(plugin: Plugin) {
  plugin.registerMarkdownCodeBlockProcessor(MOVIE_BLOCK, (source, el, ctx) => {
    let options: MovieOptions;

    try {
      options = parseMovieOptions(source);
    } catch (error) {
      renderBlockError(el, error instanceof Error ? error.message : "Check the movie block.", true);

      return;
    }

    ctx.addChild(new MovieBlock(el, plugin, ctx.sourcePath, options));
  });
}

class MovieBlock extends MarkdownRenderChild {
  private posters = new PosterImages();
  private targets = new Set<TAbstractFile>();
  private missing = false;
  private signature?: string;

  constructor(el: HTMLElement, private plugin: Plugin, private sourcePath: string, private options: MovieOptions) {
    super(el);
  }

  onload() {
    const { metadataCache, vault } = this.plugin.app;

    this.containerEl.addClass("who-is-streaming-bases-view");
    this.render();
    this.registerEvent(metadataCache.on("changed", file => {
      if (this.missing || this.targets.has(file)) this.render();
    }));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      if (oldPath === this.sourcePath) this.sourcePath = file.path;
      if (this.missing || this.targets.has(file) || file.path === this.sourcePath) this.render();
    }));
    this.registerEvent(vault.on("delete", file => {
      if (this.targets.has(file)) this.render();
    }));
    this.register(() => this.posters.clear());
  }

  private buildTile(file: TFile) {
    const { app, settings } = this.plugin;
    const tile = buildNoteTile(app, settings, file, getFrontmatter(app, file));

    if (this.options.year === false) {
      tile.year = undefined;
      tile.title = getNoteTitle(file);
    }

    for (const key of ["type", "runtime", "overview"] as const) {
      if (this.options[key] === false) tile[key] = undefined;
    }

    for (const key of ["genres", "directors", "cast", "ratings", "services"] as const) {
      if (this.options[key] === false) tile[key] = [];
    }

    if (this.options.services === false) tile.leaving = undefined;
    if (this.options.watched === false) tile.watched = false;
    tile.hidePoster = this.options.poster === false;
    tile.hideTitle = this.options.title === false;

    return tile;
  }

  private render() {
    const { app, settings, people } = this.plugin;
    const { notes, layout, poster } = this.options;
    const entries = [];
    const missing: string[] = [];

    this.targets.clear();

    for (const note of notes ?? [undefined]) {
      const file = note ? app.metadataCache.getFirstLinkpathDest(note, this.sourcePath) : app.vault.getFileByPath(this.sourcePath);

      if (file?.extension !== "md") {
        missing.push(note ? "Note not found: " + note : "No source note found.");
        continue;
      }

      if (this.targets.has(file)) continue;
      this.targets.add(file);
      entries.push({ file, tile: this.buildTile(file) });
    }

    this.missing = missing.length > 0;
    const signature = JSON.stringify([this.sourcePath, entries.map(({ file, tile }) => [file.path, tile]), missing]);

    if (signature === this.signature) return;
    this.signature = signature;
    this.posters.clear();
    this.containerEl.empty();

    if (entries.length) {
      const mode = layout === "poster" && poster !== false ? "poster" : "cards";
      const container = this.containerEl.createDiv({ cls: `who-is-streaming-results ${mode}-view wis-movie-block` });

      if (mode === "poster") container.setCssProps({ "--poster-size": settings.gridPosterSize + "px" });

      for (const { file, tile } of entries) {
        renderNoteTile(container, app, tile, mode, people, this.posters, file.path === this.sourcePath ? undefined : file);
      }
    }

    for (const text of missing) renderBlockError(this.containerEl, text);
  }
}
