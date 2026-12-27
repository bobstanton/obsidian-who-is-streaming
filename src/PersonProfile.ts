import { PosterImages } from "./posterCache";
import type { PeopleOptions } from "./peopleOptions";
import { preferred } from "./providerSettings";
import { renderDiscoverItem } from "./discoverTiles";
import { Component, getLanguage, setIcon, type TFile } from "obsidian";
import { profileDates, profileOccupations } from "./profileFacts";
import type { OpenPerson, People, Person } from "./People";
import { getFrontmatter, vaultTitleLookup } from "./vaultTitles";
import { buildNoteTile, renderBadges, renderWatchedMark, type TitleTile } from "./titleTiles";
import { MY_RATING_PROPERTY } from "./properties";
import { getFrontmatterStringOrNumber } from "./frontmatterUtils";
import { PersonMatch } from "./tmdb";

export class PersonProfile extends Component {
  private closed = false;
  private posters = new PosterImages();
  private bio!: HTMLElement;
  private header!: HTMLElement;
  private actions!: HTMLElement;
  private collection!: HTMLElement;
  private filter?: boolean;
  private added = new Map<TFile, string | undefined>();

  constructor(private contentEl: HTMLElement, private people: People, private person: Person, private localOnly: boolean, private open: OpenPerson, private options: PeopleOptions, private heading?: HTMLElement) {
    super();
  }

  onload() {
    const { name } = this.person;

    this.contentEl.addClass("wis-profile");
    this.bio = this.contentEl.createDiv({ cls: "wis-profile-bio" });
    this.header = this.bio.createDiv({ cls: "wis-bio" });

    if (this.options.photos && this.person.match?.image && preferred(this.people.plugin.settings, "photoSource") !== "off") {
      this.header.addClass("wis-has-portrait");
    }

    const info = this.header.createDiv({ cls: "wis-profile-info" });

    if (this.heading) info.appendChild(this.heading);
    else info.createEl("h2", { text: name });
    const details = info.createDiv({ cls: "wis-profile-facts" });
    const titles = this.options.collection || this.localOnly ? this.collectionTiles() : undefined;

    this.actions = this.contentEl.createDiv({ cls: "wis-controls wis-profile-actions" });

    if (this.localOnly) {
      this.actions.createEl("button", { text: "View profile" }).onclick = () => {
        this.open(this.person);
      };
    } else if (preferred(this.people.plugin.settings, "peopleSource") !== "off") {
      void this.loadBio(details);
    }

    if (this.options.connections) this.renderCollaborators(titles ?? this.people.credits(name));

    if (titles) {
      this.collection = this.contentEl.createDiv();
      this.renderCollection(titles);
    }
  }

  private collectionTiles() {
    const { app, plugin } = this.people;
    const files = new Set(this.people.credits(this.person.name).flatMap(title => title.file ? [title.file] : []));

    for (const file of this.added.keys()) files.add(file);

    return [...files].map(file => {
      const fm = getFrontmatter(app, file);
      const tile = buildNoteTile(app, plugin.settings, file, fm);

      tile.posterUrl ??= this.added.get(file);

      return { ...tile, file, rating: getFrontmatterStringOrNumber(fm, MY_RATING_PROPERTY) };
    });
  }

  private renderCollection(titles: ReturnType<PersonProfile["collectionTiles"]>) {
    const { app } = this.people;
    const watched = titles.filter(t => t.watched).length;

    this.collection.empty();
    this.collection.createEl("h3", { text: "Collection" });

    if (!titles.length) {
      this.collection.createEl("p", { text: "No matching titles." });

      return;
    }

    const filters = this.collection.createDiv({ cls: "wis-controls" });
    const grid = this.collection.createDiv({ cls: "wis-filmography" });
    const draw = (filter?: boolean) => {
      this.posters.clear();
      grid.empty();

      for (const title of titles) {
        if (filter !== undefined && title.watched !== filter) continue;
        const button = grid.createEl("button", { cls: "wis-title" });
        const poster = button.createSpan({ cls: "wis-title-poster" });

        if (title.posterUrl) {
          const img = poster.createEl("img", { attr: { loading: "lazy", alt: "" } });

          img.onerror = () => img.remove();
          this.posters.show(this.people.plugin.providers.posters, img, title.posterUrl, title.identity);
        }

        renderWatchedMark(poster, title);
        button.createSpan({ text: title.title });
        if (title.rating) button.createEl("small", { text: "Rating " + title.rating });
        renderBadges(button, title);

        button.onclick = () => {
          void app.workspace.getLeaf().openFile(title.file);
        };
      }
    };

    for (const [label, value] of [
      [`All (${titles.length})`, undefined],
      [`Watched (${watched})`, true],
      [`Unwatched (${titles.length - watched})`, false],
    ] as const) {
      const button = filters.createEl("button", { text: label });

      button.setAttribute("aria-pressed", String(value === this.filter));
      button.toggleClass("mod-cta", value === this.filter);

      button.onclick = () => {
        for (const child of filters.children) {
          child.setAttribute("aria-pressed", String(child === button));
          child.classList.toggle("mod-cta", child === button);
        }

        this.filter = value;
        draw(value);
      };
    }

    draw(this.filter);
  }

  private offerOtherTitles(match: PersonMatch, facts?: Promise<{ tmdbId?: number } | undefined>) {
    if (this.options.otherTitles === "off" || (!match.maze && !this.people.plugin.tmdbApi.isConfigured())) return;

    const load = () => this.renderOtherTitles(match, facts);

    if (this.options.otherTitles === "manual") {
      const button = this.contentEl.createEl("button", { text: "Load other titles", type: "button" });

      button.onclick = () => {
        button.remove();
        void load();
      };
    } else void load();
  }

  private async renderOtherTitles(match: PersonMatch, facts?: Promise<{ tmdbId?: number } | undefined>) {
    const { plugin, app } = this.people;

    if (this.closed) return;
    const section = this.contentEl.createDiv({ cls: "who-is-streaming-discover wis-other-movies" });

    section.createEl("h3", { text: "Other titles" });
    const status = section.createDiv({ cls: "discover-status", text: "Loading titles...", attr: { role: "status" } });
    const tmdbId = match.maze ? (await facts)?.tmdbId : match.id;

    if (this.closed) return;
    const credits = await this.people.data.otherTitles(match, tmdbId, this.options.characters).catch(() => undefined);

    if (this.closed) return;

    if (!credits) {
      status.setText("Could not load titles. ");

      status.createEl("button", { text: "Retry" }).onclick = () => {
        section.remove();
        void this.renderOtherTitles(match, facts);
      };

      return;
    }

    const existing = vaultTitleLookup(app);
    const remaining = credits.filter(({ title }) => !existing(title));

    if (!remaining.length) {
      if (this.options.otherTitles === "manual") status.setText("No other titles found.");
      else section.remove();

      return;
    }

    status.remove();
    const grid = section.createDiv({ cls: "who-is-streaming-results cards-view" });

    for (const item of remaining) {
      renderDiscoverItem(plugin, grid, item, "cards", undefined, file => {
        if (this.closed) return;

        if (this.options.collection) {
          this.added.set(file, item.title.poster);
          this.renderCollection(this.collectionTiles());
        }

        if (!grid.childElementCount) section.remove();
      });
    }
  }

  private renderCollaborators(titles: Pick<TitleTile, "cast" | "directors">[]) {
    if (!titles.length) return;
    const { name } = this.person;
    const counts = new Map<string, { name: string; count: number }>();

    for (const title of titles) {
      const seen = new Set([name.toLowerCase()]);

      for (const other of [...title.cast, ...title.directors]) {
        const key = other.toLowerCase();

        if (seen.has(key)) continue;
        seen.add(key);
        const entry = counts.get(key) ?? { name: other, count: 0 };

        entry.count++;
        counts.set(key, entry);
      }
    }

    const frequent = [...counts.values()]
      .filter((c) => c.count > 1)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5);
    const heading = frequent.length ? this.contentEl.createDiv({ cls: "wis-collaborators-heading" }) : this.actions;

    if (frequent.length) heading.createEl("h3", { text: "Frequent collaborators" });
    const connections = heading.createEl("button", { type: "button" });

    setIcon(connections.createSpan({ attr: { "aria-hidden": "true" } }), "waypoints");
    connections.appendText("View connections");

    connections.onclick = () => {
      this.open(this.person, "connections");
    };

    if (frequent.length) {
      const row = this.contentEl.createDiv({ cls: "wis-credits" });

      for (const other of frequent) {
        const director = titles.some((t) => t.directors.includes(other.name));
        const button = this.people.button(row, { name: other.name, director }, this.open, this.options);

        button.appendText(" (" + other.count + ")");
      }
    }
  }

  onunload() {
    this.posters.clear();
    this.closed = true;
    this.contentEl.empty();
  }

  private async loadBio(el: HTMLElement, match?: PersonMatch) {
    this.bio.setAttribute("aria-busy", "true");
    el.setText("Loading profile...");

    try {
      if (match) await this.showBio(el, match);
      else await this.lookup(el);
    } catch {
      if (!this.closed) el.setText("Profile lookup failed.");
    } finally {
      this.bio.removeAttribute("aria-busy");
    }
  }

  private async lookup(el: HTMLElement) {
    const result = await this.people.data.find(this.person);

    if (this.closed) return;

    if (result.confirmed) {
      await this.showBio(el, result.matches[0]);

      return;
    }

    el.empty();

    if (!result.matches.length) {
      el.setText(result.failed ? "Profile lookup failed." : "No matching profiles.");
    } else {
      el.createEl("strong", { text: "Choose a profile" });
      const choices = el.createDiv({ cls: "wis-matches" });

      for (const match of result.matches) {
        const button = choices.createEl("button", { cls: "wis-match" });

        if (this.options.photos && match.image && preferred(this.people.plugin.settings, "photoSource") === (match.maze ? "tvmaze" : "tmdb")) {
          const image = button.createEl("img", { attr: { alt: "", loading: "lazy" } });

          void this.people.data.photo(match.image).then(url => {
            if (!this.closed && el.contains(image)) image.src = url;
          });
        }

        const description = match.searchResult || this.options.characters || this.person.director ? match.description : "";

        button.createSpan({ text: [match.name, description, "ID " + match.id].filter(Boolean).join(" - ") });

        button.onclick = () => {
          void this.loadBio(el, match);
        };
      }
    }
  }

  private async showBio(el: HTMLElement, match: PersonMatch) {
    const { settings: s, providers } = this.people.plugin;
    const request = this.people.data.profile(match);

    const extra = s.wikidata
      ? (match.maze
          ? providers.publicData.person(match.id, true)
          : request.then(profile => {
              if (this.closed) return;

              return providers.publicData.person(match.id, false, profile && "wikiId" in profile ? profile.wikiId : undefined);
            })).catch(() => undefined)
      : undefined;

    this.offerOtherTitles(match, extra);

    const profile = await request;

    if (this.closed) return;
    let completedFacts: Awaited<typeof extra>;
    const biographyFor = (facts?: typeof completedFacts) =>
      this.options.biography ? this.people.data.biography(match, profile?.biography, facts) : undefined;
    const details = Promise.resolve(extra).then(async (facts) => {
      completedFacts = facts;
      if (this.closed) return;
      const biography = await biographyFor(facts);

      return { biography };
    });
    const preferredPhoto = this.options.photos ? preferred(s, "photoSource") : "off";
    let photo = preferredPhoto === "off" ? undefined : (profile?.image ?? match.image);

    if (!s.imageFallback && preferredPhoto !== (match.maze ? "tvmaze" : "tmdb")) photo = undefined;

    if (this.person.title && preferredPhoto !== "off" && (preferredPhoto !== (match.maze ? "tvmaze" : "tmdb") || !photo)) {
      await this.people.data.photos(this.person.title, [this.person], (_, credit) => {
        photo = credit.image || photo;
      });
    }

    if (photo) photo = await this.people.data.photo(photo);
    if (this.closed) return;

    let timer: number | undefined;
    const result = await Promise.race([
      details,
      new Promise<undefined>((resolve) => {
        timer = window.setTimeout(() => resolve(undefined), 2500);
      }),
    ]).finally(() => window.clearTimeout(timer));
    const facts = completedFacts;
    const biography = result ? result.biography : await biographyFor();

    if (this.closed) return;
    el.empty();

    if (photo) {
      const img = this.header.createEl("img", { attr: { alt: "", src: photo } });

      this.header.prepend(img);
      img.onerror = () => img.remove();
    }

    if (match.name !== this.person.name) el.createEl("strong", { text: match.name });
    const role = match.searchResult ? "" : match.description;

    if (!this.person.director && this.options.characters && role && role !== "Cast") {
      el.createDiv({ cls: "wis-character", text: "as " + role });
    }

    const occupations = profileOccupations(facts?.occupation, profile?.description, this.person.director);

    if (
      this.person.director &&
      role &&
      !occupations.split(" · ").includes(role) &&
      !(role === "Director" && occupations === "Directing")
    ) {
      el.createDiv({ cls: "wis-character", text: role });
    }

    if (occupations) el.createDiv({ text: occupations });
    const birth = s.showDates ? profile?.birth || facts?.birth : undefined;
    const place = s.showBirthplace ? profile?.birthplace || facts?.place?.join(", ") : undefined;
    const death = s.showDates ? profile?.death || facts?.death : undefined;

    for (const line of profileDates(birth, place, death, getLanguage())) el.createDiv({ text: line });
    if (facts?.awards?.length) el.createDiv({ text: "Awards - " + facts.awards.join(", ") });
    const excerpt = biography?.wikipedia;

    if (biography) {
      const paragraph = this.bio.createEl("p", { text: biography.text });

      if (excerpt) {
        paragraph.lang = excerpt.article.language;
        paragraph.dir = "auto";
        const credit = this.bio.createEl("small", { cls: "wis-wikipedia-credit" });

        credit.createEl("a", { text: "Wikipedia contributors", href: excerpt.article.url });
        credit.appendText(" · ");
        credit.createEl("a", { text: excerpt.license, href: excerpt.licenseUrl });
      }
    }

    const sources = this.actions.createDiv({ cls: "wis-profile-sources" });

    this.actions.prepend(sources);

    const source = (label: string, href: string) => {
      const link = sources.createEl("a", { text: label, href });

      setIcon(link.createSpan({ attr: { "aria-hidden": "true" } }), "external-link");
    };

    if (match.maze) source("TVmaze", "https://www.tvmaze.com/people/" + match.id);
    else source("TMDB", "https://www.themoviedb.org/person/" + match.id);
    if (biography?.tmdbId) source("TMDB", "https://www.themoviedb.org/person/" + biography.tmdbId);
    const article = facts?.articles?.[0];

    if (article && !excerpt) source("Wikipedia", article.url);
    if (facts) source("Wikidata", "https://www.wikidata.org/wiki/" + facts.qid);
  }
}
