import { PEOPLE_BLOCK, parsePeopleOptions, type PeopleOptions } from "./peopleOptions";
import { PEOPLE_SEARCH, PeopleSearchView } from "./PeopleSearchView";
import { labels } from "./providerSettings";
import { PeopleData } from "./peopleData";
import { App, MarkdownView, Menu, Notice, SuggestModal } from "obsidian";
import type WhoIsStreamingPlugin from "./main";
import { GraphLink, GraphNode, GraphTitle } from "./castGraphModel";
import { getFrontmatterString, isTitleNote } from "./frontmatterUtils";
import { getFrontmatter, getVaultTitles } from "./vaultTitles";
import { POSTER_PROPERTY } from "./properties";
import { resolvePosterUrl } from "./posterUtils";
import { creditNames } from "./credits";
import { Identity, titleIdentity } from "./titleId";
import { PeopleBlock } from "./PeopleBlock";
import { ConnectionsView, CONNECTIONS } from "./ConnectionsView";

export interface Person {
  name: string;
  director: boolean;
  match?: import("./tmdb").PersonMatch;
  title?: Identity;
}

export type PersonMode = "profile" | "collection" | "connections";
export type OpenPerson = (person: Person, mode?: PersonMode) => void;

export class People {
  readonly data: PeopleData;
  private blocks = new WeakMap<HTMLElement, PeopleBlock>();
  readonly app: App;
  private collection?: GraphTitle[];
  private byName = new Map<string, GraphTitle[]>();

  constructor(readonly plugin: WhoIsStreamingPlugin) {
    this.data=new PeopleData(plugin);
    this.app = plugin.app;
    const { metadataCache, vault } = this.app;
    const invalidate = () => { this.collection = undefined; };

    plugin.registerEvent(metadataCache.on("changed", invalidate));
    plugin.registerEvent(vault.on("delete", invalidate));
    plugin.registerEvent(vault.on("rename", invalidate));
    plugin.registerView(PEOPLE_SEARCH, leaf => new PeopleSearchView(leaf, this));
    plugin.addCommand({
      id: "search-people",
      name: "Search people",
      callback: async () => {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(PEOPLE_SEARCH)[0];

        if (!leaf) {
          leaf = workspace.getLeaf("tab");

          await leaf.setViewState({ type: PEOPLE_SEARCH, active: true });
        }

        await workspace.revealLeaf(leaf);
        if (leaf.view instanceof PeopleSearchView) leaf.view.focusSearch();
      },
    });
    plugin.registerView(CONNECTIONS, leaf => new ConnectionsView(leaf, this));
    plugin.addCommand({
      id: "explore-people", name: "Explore cast and directors",
      callback: () => this.choose("profile"),
    });
    plugin.addCommand({
      id: "person-connections", name: "View person connections",
      callback: () => this.choose("connections"),
    });
    plugin.registerMarkdownCodeBlockProcessor(PEOPLE_BLOCK, (source, el, ctx) => {
      const file = vault.getFileByPath(ctx.sourcePath);

      if (!file) return;
      let options: Partial<PeopleOptions>;

      try {
        options = parsePeopleOptions(source);
      } catch {
        el.createEl("small", { text: "Check the block options and YAML formatting." });

        return;
      }

      const block = new PeopleBlock(el, this, file, options);

      this.blocks.set(el, block);
      ctx.addChild(block);
    });
  }

  private activeTitle() {
    const file = this.app.workspace.getActiveFile();

    return file && isTitleNote(getFrontmatter(this.app, file)) ? file : undefined;
  }

  titles(): GraphTitle[] {
    if (!this.collection) {
      this.byName.clear();
      this.collection = getVaultTitles(this.app).map(({ file, frontmatter: fm }) => {
        const poster = getFrontmatterString(fm, POSTER_PROPERTY);
        const title = {
          id: file.path, file, label: file.basename,
          posterUrl: poster ? resolvePosterUrl(this.app, poster) : null,
          cast: creditNames(fm, false), directors: creditNames(fm, true),
        };

        for (const key of new Set([...title.cast, ...title.directors].map(name => name.toLowerCase()))) {
          const titles = this.byName.get(key) ?? [];

          titles.push(title);
          this.byName.set(key, titles);
        }

        return title;
      });
    }

    return this.collection;
  }

  credits(name: string) {
    this.titles();

    return this.byName.get(name.toLowerCase()) ?? [];
  }

  fromNode(node: GraphNode, links: GraphLink[]): Person {
    const link = links.find(edge => edge.source === node);
    const file = link?.target.file;

    return { name: node.label, director: link?.role === "director", title: file && titleIdentity(getFrontmatter(this.app, file)) };
  }

  private choose(mode: "profile" | "connections") {
    const file = this.activeTitle();
    const people = new Map<string, Person>();
    const files = file ? [file] : this.titles().flatMap(t => t.file ? [t.file] : []);

    for (const entry of files) {
      const fm = getFrontmatter(this.app, entry);

      for (const director of [true, false]) {
        for (const name of creditNames(fm, director)) {
          const key = name.toLowerCase();

          if (!people.get(key)?.title) people.set(key, { name, director, title: titleIdentity(fm) });
        }
      }
    }

    const options = [...people.values()];
    const select = (person: Person) => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);

      if (file && view?.file === file) {
        for (const el of view.containerEl.querySelectorAll<HTMLElement>(".wis-people-block")) {
          const block = this.blocks.get(el);

          if (block?.file === file && el.isShown() && block.accepts(person, mode)) {
            block.grid.open(person, mode);

            return;
          }
        }
      }

      this.open(person, mode);
    };

    if (!options.length) new Notice("No cast or directors found.");
    else if (options.length === 1) select(options[0]);
    else new PersonPicker(this.app, options, select).open();
  }

  button(parent: HTMLElement, person: Person, open: OpenPerson = this.open, options?: PeopleOptions) {
    const button = parent.createEl("button", { cls: "wis-person", text: person.name, type: "button" });

    button.addEventListener("click", evt => {
      evt.stopPropagation();
      open(person);
    });
    button.addEventListener("mouseover", evt => evt.stopPropagation());
    button.addEventListener("contextmenu", evt => this.menu(evt, person, open, options));

    return button;
  }

  menu(evt: MouseEvent, person: Person, open: OpenPerson = this.open, options?: PeopleOptions) {
    evt.preventDefault();
    evt.stopPropagation();
    const menu = new Menu();

    menu.addItem(item => item.setTitle("View profile").setIcon("user").onClick(() => open(person)));

    const collection = options?.collection ?? this.plugin.settings.showCollection;
    const connections = options?.connections ?? true;

    if ((connections || collection) && this.credits(person.name).length) {
      if (connections) menu.addItem(item => item.setTitle("View connections").setIcon("waypoints").onClick(() => open(person, "connections")));
      if (collection) menu.addItem(item => item.setTitle("Show collection titles").setIcon("film").onClick(() => open(person, "collection")));
    }

    menu.addItem(item => item.setTitle(`Search ${labels.tmdb}`).setIcon("external-link")
      .onClick(() => { window.open("https://www.themoviedb.org/search/person?query=" + encodeURIComponent(person.name), "_blank", "noopener"); }));
    menu.showAtMouseEvent(evt);
  }

  resolveTitle(person: Person): Person {
    if (!person.title && !person.match?.searchResult) {
      for (const entry of this.credits(person.name)) {
        const names = person.director ? entry.directors : entry.cast;

        if (!entry.file || !names.some(name => name.toLowerCase() === person.name.toLowerCase())) continue;
        const title = titleIdentity(getFrontmatter(this.app, entry.file));

        if (title) {
          person = { ...person, title };
          break;
        }
      }
    }

    return person;
  }

  open: OpenPerson = (person, mode = "profile") => {
    const workspace = this.app.workspace;
    const current = workspace.getActiveViewOfType(ConnectionsView);
    const leaf = current?.leaf ?? workspace.getLeaf("tab");

    void leaf.setViewState({ type: CONNECTIONS, active: true, state: { ...person, mode } });
  };
}

class PersonPicker extends SuggestModal<Person> {
  constructor(app: App, private people: Person[], private select: (person: Person) => void) {
    super(app);
    this.setPlaceholder("Find a person");
  }
  getSuggestions(query: string) {
    return this.people.filter(p => p.name.toLowerCase().includes(query.toLowerCase()));
  }
  renderSuggestion(person: Person, el: HTMLElement) { el.setText(person.name); }
  onChooseSuggestion(person: Person) { this.select(person); }
}
