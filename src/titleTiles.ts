import { showImages } from "./ImageGallery";
import { enabled } from "./providerSettings";
import type { PosterImages } from "./posterCache";
import type { PeopleOptions } from "./peopleOptions";
import type { OpenPerson, People } from "./People";
import { creditNames } from "./credits";
import { Identity, titleIdentity } from "./titleId";
import { cleanName } from "./castGraphModel";
import { App, BasesOptions, BasesViewConfig, ButtonComponent, Keymap, TFile, setIcon } from "obsidian";
import { WhoIsStreamingSettings } from "./settings";
import { frontmatterEquals, frontmatterNotEquals, getFrontmatterString, getFrontmatterStringArray, getFrontmatterStringOrNumber } from "./frontmatterUtils";
import { resolvePosterUrl } from "./posterUtils";
import { LEAVING_FROM_PROPERTY, LEAVING_PROPERTY, MY_RATING_PROPERTY, POSTER_PROPERTY, SERVICE_RATING_PROPERTY, TMDB_RATING_PROPERTY, TYPE_PROPERTY, YEAR_PROPERTY } from "./properties";
import { isWatched } from "./watchHistory";

export type TileMode = "cards" | "poster";

export interface TitleTile {
  title: string;
  hidePoster?: boolean;
  hideTitle?: boolean;
  year?: string;
  type?: string;
  runtime?: string;
  ratings: string[];
  detail?: string;
  posterUrl?: string | null;
  identity?: Identity;
  watched: boolean;
  genres: string[];
  directors: string[];
  cast: string[];
  openPerson?: OpenPerson;
  peopleOptions?: PeopleOptions;
  services: string[];
  leaving?: { from: string[]; date?: string };
  overview?: string;
  action?: { label: string };
}

export interface RenderedTile {
  el: HTMLElement;
  button?: ButtonComponent;
  credits?: HTMLElement;
}

export function renderTile(container: HTMLElement, tile: TitleTile, mode: TileMode, people: People, posters?: PosterImages): RenderedTile {
  return mode === "cards" ? renderCard(container, tile, people, posters) : renderPosterTile(container, tile, people, posters);
}

export function renderTitleText(el: HTMLElement, title: string) {
  const year = /\(\d{4}(?:\s*[-–]\s*\d{0,4})?\)$/.exec(title);

  if (year) {
    el.setText(title.slice(0, year.index));
    el.createSpan({ cls: "wis-title-year", text: year[0] });
  } else el.setText(title);
}

function renderCard(container: HTMLElement, tile: TitleTile, people: People, posters?: PosterImages): RenderedTile {
  const card = container.createDiv({ cls: "movie-card" });
  const cardInner = card.createDiv({ cls: "movie-card-inner" });

  const posterDiv = tile.hidePoster ? undefined : cardInner.createDiv({ cls: "movie-card-poster" });

  if (posterDiv) {
    renderPosterImage(posterDiv, tile, false, people, posters);
    renderWatchedMark(posterDiv, tile);
  }

  const detailsDiv = cardInner.createDiv({ cls: "movie-card-details" });

  if (!tile.hideTitle || tile.year || (!posterDiv && tile.watched)) {
    const header = detailsDiv.createDiv({ cls: "movie-card-header" });

    if (!tile.hideTitle) renderTitleText(header.createEl("h4", { cls: "movie-card-title" }), tile.title);
    if (tile.year) header.createSpan({ cls: "movie-card-year", text: tile.year });
    if (!posterDiv) renderWatchedMark(header, tile);
  }

  const metaParts: string[] = [];

  if (tile.type) {
    metaParts.push(tile.type === "movie" ? "🎬 Movie" : "📺 Series");
  }

  if (tile.runtime) metaParts.push(`⏱️ ${tile.runtime}`);
  metaParts.push(...tile.ratings);
  if (tile.detail) metaParts.push(tile.detail);

  if (metaParts.length > 0) {
    detailsDiv.createDiv({ cls: "movie-metadata", text: metaParts.join(" - ") });
  }

  if (tile.genres.length > 0) {
    detailsDiv.createDiv({ cls: "movie-genres", text: tile.genres.join(", ") });
  }

  const credits = detailsDiv.createDiv({ cls: "movie-people" });

  renderCardCredits(credits, tile, people);
  renderBadges(detailsDiv, tile);

  if (tile.overview) {
    detailsDiv.createDiv({ cls: "movie-card-overview", text: tile.overview });
  }

  card.addClass("clickable");

  return { el: card, credits, button: renderAction(posterDiv ?? detailsDiv, tile, "movie-card-action") };
}

export function renderCardCredits(row: HTMLElement, tile: TitleTile, people: People) {
  row.empty();
  row.hidden = !tile.directors.length && !tile.cast.length;

  for (const director of [true, false]) {
    const names = director ? tile.directors : tile.cast;

    if (!names.length) continue;
    if (row.hasChildNodes()) row.appendText(" - ");
    row.createEl("strong", { text: director ? "Director:" : "Cast:" });
    names.forEach((name, index) => {
      row.appendText(index ? ", " : " ");
      people.link(row, { name: cleanName(name), director, title: tile.identity }, tile.openPerson, tile.peopleOptions);
    });
  }
}

function renderPosterTile(container: HTMLElement, tile: TitleTile, people: People, posters?: PosterImages): RenderedTile {
  const posterItem = container.createDiv({ cls: "movie-poster-item" });

  const posterContainer = posterItem.createDiv({ cls: "poster-container" });

  renderPosterImage(posterContainer, tile, true, people, posters);
  renderWatchedMark(posterContainer, tile);

  const overlay = posterItem.createDiv({ cls: "poster-overlay" });
  const overlayContent = overlay.createDiv({ cls: "overlay-content" });

  if (!tile.hideTitle) renderTitleText(overlayContent.createEl("h4", { cls: "poster-overlay-title" }), tile.title);

  const metaParts: string[] = [];

  if (tile.year) metaParts.push(tile.year);
  metaParts.push(...tile.ratings);
  if (tile.detail) metaParts.push(tile.detail);
  if (metaParts.length) overlayContent.createDiv({ cls: "poster-overlay-meta", text: metaParts.join(" - ") });

  renderBadges(overlayContent, tile, "poster-overlay-badges");

  if (tile.overview) {
    overlayContent.createDiv({ cls: "poster-overlay-overview", text: tile.overview });
  }

  posterItem.addClass("clickable");

  const button = renderAction(overlayContent, tile, "poster-overlay-action");

  if (!overlayContent.hasChildNodes()) overlay.remove();

  return { el: posterItem, button };
}

function renderPosterImage(container: HTMLElement, tile: TitleTile, isPoster: boolean, people: People, posters?: PosterImages): void {
  if (tile.posterUrl) {
    const img = container.createEl("img");

    img.loading = "lazy";
    const id = tile.identity;
    const source = id?.tmdbId && enabled(people.plugin.settings, "tmdb") ? "tmdb" : id?.mazeId && enabled(people.plugin.settings, "tvmaze") ? "tvmaze" : undefined;

    if (id && source) {
      const button = container.createEl("button", { cls: "wis-gallery-button", type: "button", attr: { "aria-label": "View images for " + tile.title } });

      setIcon(button, "images");

      button.onclick = evt => {
        evt.stopPropagation();
        showImages(people.app, tile.title, () => people.plugin.providers.titleImages(id, source));
      };
    }

    if (posters) {
      posters.show(people.plugin.providers.posters, img, tile.posterUrl, tile.identity);
    } else if (!isPoster && tile.action) {
      void people.plugin.tmdbApi.previewPoster(tile.posterUrl, 240).then(url => {
        if (container.contains(img)) img.src = url;
      });
    } else {
      img.src = tile.posterUrl;
    }

    img.alt = tile.title;
    img.addClass(isPoster ? "poster-img-poster" : "poster-img-card");
  } else {
    container.createDiv({
      cls: isPoster ? "poster-placeholder-poster" : "poster-placeholder-card",
      text: tile.hideTitle ? "" : tile.title,
    });
  }
}

export function renderWatchedMark(container: HTMLElement, tile: TitleTile): void {
  if (!tile.watched) return;
  setIcon(container.createSpan({ cls: "watched-checkbox-overlay", attr: { role: "img", "aria-label": "Watched" } }), "check");
}

export function renderBadges(container: HTMLElement, tile: TitleTile, wrapperClass?: string): void {
  const leaving = tile.leaving;
  const isLeaving = leaving !== undefined && (leaving.date !== undefined || leaving.from.length > 0);

  if (tile.services.length === 0 && !isLeaving) return;

  const parent = wrapperClass ? container.createDiv({ cls: wrapperClass }) : container;
  const badgesWrapper = parent.createSpan({ cls: "streaming-badges" });

  for (const service of tile.services) {
    badgesWrapper.createSpan({ cls: "streaming-badge", text: service });
  }

  if (leaving && isLeaving) {
    const badge = badgesWrapper.createSpan({ cls: "streaming-badge leaving-badge" });

    setIcon(badge.createSpan({ cls: "leaving-badge-icon" }), "clock-alert");
    const from = leaving.from.length > 0 ? ` ${leaving.from.join(", ")}` : "";

    badge.appendText(`Leaving${from} ${leaving.date ?? "soon"}`);
  }
}

function renderAction(container: HTMLElement, tile: TitleTile, cls: string): ButtonComponent | undefined {
  if (!tile.action) return undefined;

  return new ButtonComponent(container.createDiv({ cls })).setButtonText(tile.action.label).setCta();
}

const POSTER_SIZE = { min: 120, max: 300, step: 10 };

export function getTileViewOptions(config: BasesViewConfig, defaultMode: TileMode): BasesOptions[] {
  return [
    {
      displayName: "View mode",
      type: "dropdown",
      key: "viewMode",
      options: { poster: "Poster", cards: "Cards" },
      default: defaultMode,
    },
    {
      displayName: "Poster size",
      type: "slider",
      key: "posterSize",
      ...POSTER_SIZE,
      shouldHide: () => readTileMode(config, defaultMode) === "cards",
    },
  ];
}

export function readTileMode(config: BasesViewConfig, defaultMode: TileMode): TileMode {
  const mode = config.get("viewMode");

  return mode === "cards" || mode === "poster" ? mode : defaultMode;
}

export function readPosterSize(config: BasesViewConfig, fallback: number): number {
  const size = config.get("posterSize");

  return typeof size === "number" ? size : fallback;
}

export function buildNoteTile(app: App, settings: WhoIsStreamingSettings, file: TFile, fm: Record<string, unknown>): TitleTile {
  const posterValue = getFrontmatterString(fm, POSTER_PROPERTY);

  const services: string[] = [];

  for (const service of Object.values(settings.streamingServicesToSync)) {
    if (frontmatterNotEquals(fm, service.name, "Not available")) services.push(service.name);
  }

  for (const instance of settings.jellyfinInstances) {
    if (frontmatterEquals(fm, instance.name, "Available")) services.push(instance.name);
  }

  return {
    title: file.basename,
    identity: titleIdentity(fm),
    year: getFrontmatterStringOrNumber(fm, YEAR_PROPERTY),
    type: getFrontmatterString(fm, TYPE_PROPERTY),
    runtime: getFrontmatterStringOrNumber(fm, "Runtime"),
    ratings: [
      { label: "⭐", property: MY_RATING_PROPERTY },
      { label: "TMDB", property: TMDB_RATING_PROPERTY },
      { label: "Streaming Availability", property: SERVICE_RATING_PROPERTY },
    ].flatMap(({ label, property }) => {
      const value = getFrontmatterStringOrNumber(fm, property);

      return value ? [`${label} ${value}`] : [];
    }),
    posterUrl: posterValue ? resolvePosterUrl(app, posterValue) : null,
    watched: isWatched(fm),
    genres: getFrontmatterStringArray(fm, "Genres") ?? [],
    directors: creditNames(fm, true),
    cast: creditNames(fm, false),
    services,
    leaving: {
      from: getFrontmatterStringArray(fm, LEAVING_FROM_PROPERTY) ?? [],
      date: getFrontmatterString(fm, LEAVING_PROPERTY),
    },
    overview: getFrontmatterString(fm, "Overview"),
  };
}

export interface TitleNote {
  file: TFile;
  frontmatter: Record<string, unknown>;
}

export function renderNoteTiles(parent: HTMLElement, app: App, config: BasesViewConfig, settings: WhoIsStreamingSettings, notes: TitleNote[], defaultMode: TileMode, people: People, posters: PosterImages): void {
  const mode = readTileMode(config, defaultMode);
  const container = parent.createDiv({ cls: `who-is-streaming-results ${mode}-view` });

  if (mode === "poster") {
    container.setCssProps({ "--poster-size": `${readPosterSize(config, settings.gridPosterSize)}px` });
  }

  for (const { file, frontmatter } of notes) {
    const tile = buildNoteTile(app, settings, file, frontmatter);

    renderNoteTile(container, app, tile, mode, people, posters, file);
  }
}

export function renderNoteTile(container: HTMLElement, app: App, tile: TitleTile, mode: TileMode, people: People, posters: PosterImages, file?: TFile) {
  const { el } = renderTile(container, tile, mode, people, posters);

  if (!file) {
    el.removeClass("clickable");

    return;
  }

  el.addEventListener("click", (evt) => {
    if (evt.defaultPrevented) return;
    if (evt.composedPath().some((node) => "localName" in node && node.localName === "a")) return;
    void app.workspace.openLinkText(file.path, "", Keymap.isModEvent(evt));
  });

  el.addEventListener("mouseover", (evt) => {
    app.workspace.trigger("hover-link", {
      event: evt,
      source: "bases",
      hoverParent: app.renderContext,
      targetEl: el,
      linktext: file.path,
    });
  });
}
