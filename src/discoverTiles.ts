import type { OpenPerson } from "./People";
import type { PeopleOptions } from "./peopleOptions";
import { creditNames } from "./credits";
import type { PosterImages } from "./posterCache";
import { resolvePosterUrl } from "./posterUtils";
import { getFrontmatterString } from "./frontmatterUtils";
import { POSTER_PROPERTY } from "./properties";
import { titleIdentity } from "./titleId";
import { Keymap, type TFile } from "obsidian";
import type { Show } from "streaming-availability";
import type Plugin from "./main";
import type { DiscoverItem } from "./discoverQuery";
import { string } from "./catalog";
import { eligibleOffers } from "./refreshFields";
import { renderCardCredits, renderTile, type TileMode, type TitleTile } from "./titleTiles";

function getServiceNames(plugin: Plugin, show: Show): string[] {
  const enabled = Object.values(plugin.settings.streamingServicesToSync);
  const names = new Set<string>();

  for (const option of eligibleOffers(plugin.settings, show)) {
    const service = enabled.find((candidate) => candidate.id === option.service.id);

    if (service) names.add(service.name);
  }

  return [...names];
}

function buildTile(plugin: Plugin, item: DiscoverItem, inVault: boolean, watched: boolean): TitleTile {
  const t = item.title;
  const f = t.fields;
  const names = (v: unknown) => (Array.isArray(v) ? v.map(string) : []);
  const rating = t.show ? "Streaming Availability rating" : "TMDB rating";

  return {
    title: t.title,
    year: t.year ? String(t.year) : undefined,
    type: t.type,
    runtime: typeof f.Runtime === "number" ? String(f.Runtime) + " min" : undefined,
    ratings: typeof f[rating] === "number" ? [rating + " " + String(f[rating])] : [],
    detail: item.detail || undefined,
    posterUrl: t.poster,
    identity: t,
    watched,
    genres: names(f.Genres),
    directors: names(f.Directors),
    cast: names(f.Cast),
    services: t.show ? getServiceNames(plugin, t.show) : [],
    overview: string(f.Overview),
    action: inVault ? undefined : { label: "Add note" },
  };
}

export class CardCredits {
  private pending = new WeakMap<Element, () => void>();
  private observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      this.observer.unobserve(target);
      if (target.isConnected) this.pending.get(target)?.();
      this.pending.delete(target);
    }
  });

  constructor(readonly open?: OpenPerson, readonly options?: PeopleOptions) {}

  watch(card: HTMLElement, load: () => void) {
    this.pending.set(card, load);
    this.observer.observe(card);
  }

  clear() {
    this.observer.disconnect();
    this.pending = new WeakMap();
  }
}

export function renderDiscoverItem(plugin: Plugin, grid: HTMLElement, item: DiscoverItem, mode: TileMode, people: CardCredits, note?: { file: TFile; watched: boolean; frontmatter: Record<string, unknown>; posters: PosterImages }, onAdded?: (file: TFile) => void): void {
  const tile = buildTile(plugin, item, note !== undefined, note?.watched === true);
  const saved = note && getFrontmatterString(note.frontmatter, POSTER_PROPERTY);

  if (note && saved) {
    tile.posterUrl = resolvePosterUrl(plugin.app, saved);
    tile.identity = titleIdentity(note.frontmatter);
  }

  const { options, open } = people;
  const showCast = options?.cast ?? true;
  const showDirectors = options?.directors ?? true;

  tile.openPerson = open;
  tile.peopleOptions = options;
  if (note && !tile.cast.length) tile.cast = creditNames(note.frontmatter, false);
  if (note && !tile.directors.length) tile.directors = creditNames(note.frontmatter, true);
  if (!showCast) tile.cast = [];
  if (!showDirectors) tile.directors = [];
  const { el, button, credits } = renderTile(grid, tile, mode, plugin.people, saved ? note?.posters : undefined);

  if (credits && (showCast || showDirectors) && !tile.cast.length && !tile.directors.length && (item.title.source === "tmdb" || item.title.source === "tvmaze")) {
    people.watch(el, () => {
      void plugin.providers.cardCredits(item.title).then(details => {
        if (!details || !credits.isConnected) return;
        if (showCast) tile.cast = creditNames(details.fields, false);
        if (showDirectors) tile.directors = creditNames(details.fields, true);
        renderCardCredits(credits, tile, plugin.people);
      }).catch(() => undefined);
    });
  }

  if (note) {
    el.addEventListener("click", (evt) => {
      void plugin.app.workspace.openLinkText(note.file.path, "", Keymap.isModEvent(evt));
    });

    return;
  }

  el.removeClass("clickable");
  el.addClass("is-not-in-vault");

  let adding = false;

  button?.onClick(() => {
    if (adding) return;
    adding = true;
    button.setDisabled(true).setButtonText("Adding...");
    void plugin.createNoteForTitle(item.title).then((created) => {
      if (created) {
        if (onAdded) {
          el.remove();
          onAdded(created);
        }
      } else {
        adding = false;
        button.setDisabled(false).setButtonText("Add note");
      }
    });
  });
}
