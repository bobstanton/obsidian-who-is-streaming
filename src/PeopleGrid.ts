import { peopleOptions, type PeopleOptions } from "./peopleOptions";
import { Component, Platform, setIcon } from "obsidian";
import { personPanel } from "./ConnectionsView";
import type { OpenPerson, People, Person, PersonMode } from "./People";
import { preferred } from "./providerSettings";
import type { PersonMatch } from "./tmdb";
import type { Identity } from "./titleId";

interface Selection {
  person: Person;
  mode: PersonMode;
}

export class PeopleGrid extends Component {
  private buttons = new Map<HTMLButtonElement, Person>();
  private panel?: Component;
  private details?: HTMLElement;
  private selected?: HTMLButtonElement;
  private history: Selection[] = [];

  constructor(private containerEl: HTMLElement, private people: People, private overrides: Partial<PeopleOptions> = {}) {
    super();
  }

  get options() {
    return peopleOptions(this.people.plugin.settings, this.overrides);
  }

  onload() {
    this.containerEl.addClass("wis-people-block");
    this.register(() => this.buttons.clear());
    this.registerDomEvent(this.containerEl, "keydown", (evt) => {
      if (evt.key !== "Escape" || !this.details) return;
      evt.stopPropagation();
      this.collapse();
    });
  }

  reset() {
    this.collapse(false);
    this.buttons.clear();
    this.containerEl.empty();
  }

  showMatches(row: HTMLElement, matches: PersonMatch[], portraits: boolean, title?: Identity) {
    if (this.selected?.parentElement === row) this.collapse(false);
    for (const button of this.buttons.keys()) if (button.parentElement === row) this.buttons.delete(button);
    row.empty();
    const settings = this.people.plugin.settings;
    const source = preferred(settings, "photoSource");

    for (const match of matches) {
      const person = { name: match.name, director: false, title, match };
      const button = this.addPerson(row, person, portraits);
      const showPhoto = !title && portraits && (settings.imageFallback || source === (match.maze ? "tvmaze" : "tmdb"));

      if (!this.overrides.textOnly) this.decorate(button, person, showPhoto ? match : { ...match, image: undefined });
    }

    if (title && portraits && matches.length) void this.loadPhotos(title, row);
  }

  savedRow(title: Identity | undefined, portraits: boolean, director: boolean, names: string[]) {
    const row = this.containerEl.createDiv({ cls: portraits ? "wis-portraits" : "wis-credits" });

    row.createEl("strong", { text: director ? "Directors" : "Cast" });
    for (const name of names) this.addPerson(row, { name, director, title }, portraits);
    if (portraits && title) void this.loadPhotos(title, row);
  }

  private addPerson(row: HTMLElement, person: Person, portraits: boolean) {
    const button = this.people.button(row, person, this.toggle, this.options);

    this.buttons.set(button, person);
    button.setAttribute("aria-expanded", "false");

    if (portraits) {
      const initials = person.name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => Array.from(part)[0])
        .join("")
        .toUpperCase();
      const avatar = button.createSpan({ cls: "wis-avatar", text: initials, attr: { "aria-hidden": "true" } });

      button.prepend(avatar);
    }

    return button;
  }

  private async loadPhotos(title: Identity, row: HTMLElement) {
    const refs = new Map<Person, HTMLButtonElement>();

    for (const [button, person] of this.buttons) {
      if (button.parentElement === row) refs.set(person, button);
    }

    if (!refs.size) return;

    await this.people.data.photos(title, [...refs.keys()], (person, match) => {
      const button = refs.get(person);

      if (!button || !this.buttons.has(button)) return;
      this.decorate(button, person, match);
    });
  }

  private decorate(button: HTMLButtonElement, person: Person, match: PersonMatch) {
    if (
      (match.searchResult || this.options.characters) &&
      !person.director &&
      match.description &&
      match.description !== "Cast" &&
      !button.querySelector("small")
    ) {
      button.createEl("small", { text: match.description });
    }

    const avatar = button.querySelector<HTMLElement>(".wis-avatar");

    if (avatar && match.image)
      void this.people.data.photo(match.image).then((url) => {
        if (!this.buttons.has(button)) return;
        const image = avatar.createEl("img", { attr: { alt: "", loading: "lazy" } });

        image.onerror = () => image.remove();
        image.src = url;
      });
  }

  private toggle: OpenPerson = (person, mode) => {
    if (!mode && this.selected && this.buttons.get(this.selected) === person) {
      this.collapse();

      return;
    }

    this.open(person, mode);
  };

  open(person: Person, mode: PersonMode = "profile") {
    this.selected?.setAttribute("aria-expanded", "false");
    const entry =
      [...this.buttons].find(([, p]) => p === person) ??
      [...this.buttons].find(([button, p]) => button.isShown() && p.name === person.name && p.director === person.director);

    this.selected = entry?.[0];
    this.selected?.setAttribute("aria-expanded", "true");

    const row = this.selected?.parentElement;
    const switching = this.details !== undefined && row?.nextElementSibling === this.details;

    this.details ??= this.containerEl.createDiv({ cls: "wis-person-details" });
    if (!switching) row?.after(this.details);
    const selection = { person, mode };

    this.history = [selection];
    this.show(selection, switching);
  }

  private navigate: OpenPerson = (person, mode = "profile") => {
    this.history.push({ person, mode });
    this.show({ person, mode });
  };

  private show({ person, mode }: Selection, switching = false) {
    const details = this.details;

    if (!details) return;
    const previous = switching ? details.querySelector<HTMLElement>(".wis-profile") : null;
    const moviesHeight = previous?.querySelector<HTMLElement>(".wis-other-movies")?.offsetHeight ?? 0;
    const profileHeight = (previous?.offsetHeight ?? 0) - moviesHeight;

    details.setCssProps({ "--wis-previous-profile-height": profileHeight + "px" });
    if (this.panel) this.removeChild(this.panel);
    details.empty();
    const header = details.createDiv({ cls: "wis-person-heading" });

    if (this.history.length > 1) {
      const back = header.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Back" } });

      setIcon(back, "arrow-left");

      back.onclick = () => {
        this.history.pop();
        const previous = this.history[this.history.length - 1];

        if (previous) this.show(previous);
      };
    }

    const heading = header.createEl("button", {
      cls: "wis-person-toggle",
      type: "button",
      attr: { "aria-expanded": "true", "aria-label": `Collapse ${person.name}` },
    });

    heading.createEl("strong", { text: person.name });
    setIcon(heading.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-up");
    heading.onclick = () => this.collapse();
    this.panel = this.addChild(personPanel(details.createDiv(), this.people, person, mode, this.navigate, header, this.options));
    const mobileSelection = Platform.isMobile && this.history.length === 1 && mode === "profile";

    if (!switching || mobileSelection) heading.focus({ preventScroll: true });

    if (mobileSelection) {
      const win = header.win;

      win.requestAnimationFrame(() => {
        if (!header.isConnected || !details.contains(header)) return;
        header.scrollIntoView({ block: "start", behavior: "instant" });
      });
    } else if (!switching) {
      header.scrollIntoView({ block: "nearest" });
    }
  }

  private collapse(restoreFocus = true) {
    if (this.panel) this.removeChild(this.panel);
    this.panel = undefined;
    this.history = [];
    this.details?.remove();
    this.details = undefined;
    this.selected?.setAttribute("aria-expanded", "false");
    if (restoreFocus) this.selected?.focus();
    this.selected = undefined;
  }
}
