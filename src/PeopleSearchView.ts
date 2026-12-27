import { ItemView, WorkspaceLeaf } from "obsidian";
import { peoplePager } from "./castBrowser";
import type { People } from "./People";
import { PeopleGrid } from "./PeopleGrid";
import { preferred } from "./providerSettings";

export const PEOPLE_SEARCH = "who-is-streaming-people-search";

export class PeopleSearchView extends ItemView {
  private input?: HTMLInputElement;

  constructor(leaf: WorkspaceLeaf, private people: People) {
    super(leaf);
    this.icon = "users";
  }

  getViewType() {
    return PEOPLE_SEARCH;
  }

  getDisplayText() {
    return "Search people";
  }

  focusSearch() {
    this.input?.focus();
    this.input?.select();
  }

  protected async onOpen() {
    const panel = this.contentEl.createDiv({ cls: "wis-cast-browser" });
    const form = panel.createEl("form", { cls: "wis-controls wis-cast-filters" });
    const input = this.input = form.createEl("input", {
      type: "search",
      placeholder: "Search people",
      attr: { "aria-label": "Search people" },
    });

    form.createEl("button", { type: "submit", text: "Search", cls: "mod-cta" });
    const { count, previous, next } = peoplePager(panel);
    const results = this.contentEl.createDiv();
    const grid = this.addChild(new PeopleGrid(results, this.people));
    let revision = 0;
    let page = 1;
    const clear = () => {
      revision++;
      grid.reset();
      previous.hidden = next.hidden = true;
      count.setText("");
    };
    const search = async (target: number) => {
      clear();
      const query = input.value.trim();

      if (!query) return;
      const request = revision;

      count.setText("Searching...");
      const { matches, pages, message } = await this.people.data.searchPeople(query, target);

      if (request !== revision) return;
      page = target;
      count.setText(message || (pages > 1 ? "Page " + page + " of " + pages : "People (" + matches.length + ")"));
      previous.hidden = next.hidden = pages <= 1;
      previous.disabled = page <= 1;
      next.disabled = page >= pages;
      if (!matches.length) return;
      const portraits = preferred(this.people.plugin.settings, "photoSource") !== "off";
      const row = results.createDiv({ cls: portraits ? "wis-portraits" : "wis-credits" });

      grid.showMatches(row, matches, portraits);
    };

    previous.onclick = () => void search(page - 1);
    next.onclick = () => void search(page + 1);
    input.oninput = clear;

    form.onsubmit = (event) => {
      event.preventDefault();
      void search(1);
    };

    this.register(() => { revision++; });
  }
}
