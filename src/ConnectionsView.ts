import { peopleOptions, type PeopleOptions } from "./peopleOptions";
import { identifiers } from "./catalog";
import { titleIdentity } from "./titleId";
import { Component, ItemView, ViewStateResult, WorkspaceLeaf, debounce } from "obsidian";
import { CastGraphCanvas } from "./CastGraphBasesView";
import { focusGraph, FocusOptions } from "./castGraphModel";
import { isRecord } from "./frontmatterUtils";
import { PersonProfile } from "./PersonProfile";
import type { OpenPerson, People, Person, PersonMode } from "./People";

export const CONNECTIONS = "who-is-streaming-connections";

export class ConnectionsView extends ItemView {
  private panel?: Component;
  private person?: Person;
  private mode: PersonMode = "connections";

  constructor(leaf: WorkspaceLeaf, private people: People) {
    super(leaf);
    this.icon = "waypoints";
  }

  getViewType() { return CONNECTIONS; }
  getDisplayText() { return this.person?.name || "Person connections"; }
  getState() {
    const title = this.person?.title;

    return { ...this.person, title: title && titleIdentity(identifiers(title)), mode: this.mode };
  }

  async setState(state: unknown, result: ViewStateResult) {
    await super.setState(state, result);
    if (!isRecord(state) || typeof state.name !== "string") return;
    const mode = state.mode === "profile" || state.mode === "collection" ? state.mode : "connections";

    result.history = this.person?.name !== state.name || this.mode !== mode;
    const title = state.title;

    this.person = { name: state.name, director: state.director === true };

    if (isRecord(title)) {
      this.person.title = titleIdentity({Type:title.type,tmdb_id:title.tmdbId,tvmaze_id:title.mazeId,tvdb_id:title.tvdbId,wikidata_id:title.wikiId});
    }

    this.mode = mode;
    if (this.panel) this.removeChild(this.panel);
    this.contentEl.empty();
    this.contentEl.toggleClass("wis-connections", mode === "connections");
    this.panel = this.addChild(personPanel(this.contentEl, this.people, this.person, mode, this.people.open));
  }
}

export function personPanel(parent: HTMLElement, people: People, person: Person, mode: PersonMode, open: OpenPerson, heading?: HTMLElement, options = peopleOptions(people.plugin.settings)) {
  if (mode === "connections") return new Connections(parent, people, person.name, open, options);

  return new PersonProfile(parent.createDiv(), people, people.resolveTitle(person), mode === "collection", open, options, heading);
}

class Connections extends Component {
  private graph!: CastGraphCanvas;
  private toolbar!: HTMLElement;
  private signature = "";
  private options: FocusOptions = { depth: 2, includeCast: true, includeDirectors: true, expanded: false };

  constructor(private contentEl: HTMLElement, private people: People, private name: string, private open: OpenPerson, private display: PeopleOptions) {
    super();
  }

  onload() {
    const { app } = this.people;

    this.contentEl.addClass("wis-connections");
    this.toolbar = this.contentEl.createDiv({ cls: "wis-controls" });
    this.graph = this.addChild(new CastGraphCanvas(this.contentEl, this.people, this.open, this.display));
    const update = debounce(() => this.render(), 250, true);

    this.registerEvent(app.metadataCache.on("changed", () => update()));
    this.registerEvent(app.vault.on("delete", () => update()));
    this.registerEvent(app.vault.on("rename", () => update()));
    this.register(() => update.cancel());
    this.render();
  }

  private render() {
    if (!this.graph || !this.name) return;
    const { nodes, links, signature, root, truncated } = focusGraph(name => this.people.credits(name), this.name, this.options);

    if (this.signature === signature) return;
    this.signature = signature;
    this.graph.setGraph(nodes, links, signature, root);
    if (!nodes.length) this.graph.showMessage("No matching titles in the collection.");
    const bar = this.toolbar;
    const focused = bar.doc.activeElement;
    const control = bar.contains(focused) ? focused?.getAttribute("data-control") : null;

    bar.empty();
    const person = nodes.find(node => node.id === root);

    if (person) {
      const button = this.people.button(bar, this.people.fromNode(person, links), this.open, this.display);

      if (this.contentEl.closest(".wis-person-details")) {
        button.removeClass("wis-person");
        button.setText("View profile");
      }
    }
    else bar.createEl("strong", { text: this.name });
    const label = bar.createEl("label", { text: "Depth " });
    const select = label.createEl("select", { cls: "dropdown" });

    for (let i = 1; i <= 4; i++) select.createEl("option", { text: String(i), value: String(i) });
    select.dataset.control = "depth";
    select.value = String(this.options.depth);
    select.onchange = () => { this.options.depth = Number(select.value); this.render(); };

    for (const key of ["includeCast", "includeDirectors"] as const) {
      const field = bar.createEl("label");
      const toggle = field.createEl("input", { type: "checkbox" });

      toggle.dataset.control = key;
      toggle.checked = this.options[key];
      field.appendText(key === "includeCast" ? "Cast" : "Directors");
      toggle.onchange = () => { this.options[key] = toggle.checked; this.render(); };
    }

    if (truncated || this.options.expanded) {
      bar.createEl("button", { text: this.options.expanded ? "Show fewer" : "Show all" }).onclick = () => {
        this.options.expanded = !this.options.expanded;
        this.render();
      };
    }

    bar.createEl("button", { text: "Reset view" }).onclick = () => this.graph.resetView();
    if (control) bar.querySelector<HTMLElement>(`[data-control="${control}"]`)?.focus();
    const list = this.contentEl.querySelector<HTMLDetailsElement>(".wis-graph-list");

    list?.remove();
    const details = this.contentEl.createEl("details", { cls: "wis-graph-list" });

    details.open = list?.open ?? false;
    details.createEl("summary", { text: "Visible connections" });

    for (const node of nodes) {
      if (node.id === root) continue;

      if (node.kind === "person") this.people.button(details, this.people.fromNode(node, links), this.open, this.display);
      else if (node.file) {
        const file = node.file;

        details.createEl("button", { cls: "wis-person", text: node.label }).onclick = () => void this.people.app.workspace.getLeaf().openFile(file);
      }
    }
  }
}
