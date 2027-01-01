import { renderBlockError } from "./blockError";
import { castBrowser } from "./castBrowser";
import { PeopleGrid } from "./PeopleGrid";
import { MarkdownRenderChild, TFile } from "obsidian";
import { creditNames } from "./credits";
import { type Identity, titleIdentity } from "./titleId";
import type { PeopleOptions } from "./peopleOptions";
import type { People, Person, PersonMode } from "./People";
import { preferred } from "./providerSettings";
import { getFrontmatter } from "./vaultTitles";

export class PeopleBlock extends MarkdownRenderChild {
  private signature = "";
  readonly grid: PeopleGrid;

  constructor(el: HTMLElement, private people: People, readonly file: TFile, options: Partial<PeopleOptions>) {
    super(el);
    this.grid = this.addChild(new PeopleGrid(el, people, options));
  }

  onload() {
    this.render();
    this.registerEvent(
      this.people.app.metadataCache.on("changed", (file) => {
        if (file === this.file) this.render();
      }),
    );
  }

  accepts(person: Person, mode: PersonMode) {
    const options = this.grid.options;

    return (person.director ? options.directors : options.cast) && (mode !== "connections" || options.connections);
  }

  private render() {
    const fm = getFrontmatter(this.people.app, this.file);
    const title = titleIdentity(fm);
    const options = this.grid.options;
    const groups = [true, false]
      .filter(director => director ? options.directors : options.cast)
      .map(director => ({ director, names: creditNames(fm, director) }));
    const s = this.people.plugin.settings;
    const photoSource = preferred(s, "photoSource");
    const portraits =
      !options.textOnly && options.photos && !!title && photoSource !== "off" && (title.type === "series" || (photoSource === "tmdb" && !!title.tmdbId));
    const signature = JSON.stringify([
      groups,
      title,
      portraits,
      s.peopleSource,
      s.metadataFallback,
      s.photoSource,
      s.portraitMode,
      s.portraitFolder,
      options,
      s.tvmaze,
      s.imageFallback,
    ]);

    if (signature === this.signature) return;
    this.signature = signature;
    this.grid.reset();
    const el = this.containerEl;
    const browse = options.cast && title && this.people.data.castSources(title).length > 0;

    for (const { director, names } of groups) {
      if (!director && title && browse) {
        void this.addCastBrowser(title, portraits, names);
      } else if (names.length) {
        this.grid.savedRow(title, portraits, director, names);
      }
    }

    if (!browse && !groups.some(group => group.names.length)) {
      if (!groups.length) return renderBlockError(el, "Enable cast or directors.", true);
      const text = !options.cast ? "No directors listed." : !options.directors ? "No cast listed." : "No cast or directors listed.";

      el.createEl("small", { text });
    }
  }

  private async addCastBrowser(title: Identity, portraits: boolean, saved: string[]) {
    const el = this.containerEl;
    const panel = el.createDiv({ cls: "wis-cast-browser" });

    panel.createEl("small", { text: "Loading cast...", attr: { role: "status" } });
    const catalog = await this.people.data.fullCast(title);

    if (!el.contains(panel)) return;

    if (!catalog || (!catalog.cast.length && saved.length)) {
      if (saved.length) {
        panel.remove();
        this.grid.savedRow(title, portraits, false, saved);
      } else {
        panel.empty();
        renderBlockError(panel, "Could not load cast. Check the people provider and title ID.");
      }

      return;
    }

    panel.empty();
    const row = el.createDiv({ cls: portraits ? "wis-portraits" : "wis-credits" });

    castBrowser(panel, catalog, this.grid.options.characters, (matches) => {
      if (!el.contains(panel)) return;
      this.grid.showMatches(row, matches, portraits, title);
    });
  }
}
