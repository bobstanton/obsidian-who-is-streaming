import type { CastCatalog, CastEpisode } from "./castCatalog";
import type { PersonMatch } from "./tmdb";

const pageSize = 24;
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function peoplePager(parent: HTMLElement) {
  const status = parent.createDiv({ cls: "wis-controls" });
  const count = status.createEl("small", { attr: { role: "status" } });
  const previous = status.createEl("button", { text: "Previous", type: "button" });
  const next = status.createEl("button", { text: "Next", type: "button" });

  return { count, previous, next };
}

export function castBrowser(parent: HTMLElement, catalog: CastCatalog, characters: boolean, display: (matches: PersonMatch[]) => void) {
  const filters = parent.createDiv({ cls: "wis-controls wis-cast-filters" });
  const search = filters.createEl("input", {
    type: "search",
    placeholder: characters ? "Search cast and characters" : "Search cast",
    attr: { "aria-label": "Search cast" },
  });
  const { count, previous, next } = peoplePager(parent);
  let credits = catalog.cast;
  let scope = catalog.maze ? "Main cast" : "Cast";
  let offset = 0;

  function draw() {
    const query = normalize(search.value.trim());
    const matches = credits.filter((p) => normalize(p.name + (characters ? " " + p.description : "")).includes(query));
    const end = Math.min(offset + pageSize, matches.length);

    count.setText(
      matches.length > pageSize ? `${scope} ${offset + 1}-${end} of ${matches.length}` : `${scope} (${matches.length})`,
    );
    if (!matches.length)
      count.setText(query ? "No matches." : scope === "Guest stars" ? "No guest stars listed." : "No cast listed.");
    previous.hidden = next.hidden = matches.length <= pageSize;
    previous.disabled = offset === 0;
    next.disabled = end >= matches.length;
    display(matches.slice(offset, end));
  }

  search.oninput = () => {
    offset = 0;
    draw();
  };

  previous.onclick = () => {
    offset -= pageSize;
    draw();
  };

  next.onclick = () => {
    offset += pageSize;
    draw();
  };

  draw();

  const { seasons, episodes } = catalog;

  if (!seasons || !episodes) return;
  const season = filters.createEl("select", { cls: "dropdown", attr: { "aria-label": "Season" } });

  season.createEl("option", { value: "", text: "All seasons" });
  const episode = filters.createEl("select", { cls: "dropdown", attr: { "aria-label": "Episode" } });

  episode.hidden = true;
  const message = filters.createEl("small", { attr: { role: "status" } });
  let version = 0;
  let options: CastEpisode[] = [];

  function reset() {
    credits = catalog.cast;
    scope = catalog.maze ? "Main cast" : "Cast";
    offset = 0;
    message.empty();
    search.disabled = false;
    draw();
  }

  void seasons()
    .then((values) => {
      for (const n of values) season.createEl("option", { value: String(n), text: n ? "Season " + n : "Specials" });
      season.hidden = !values.length;
    })
    .catch(() => message.setText("Could not load seasons."));

  season.onchange = async () => {
    const current = ++version;

    episode.hidden = true;
    episode.empty();
    reset();
    if (!season.value) return;
    message.setText("Loading episodes...");
    const list = await episodes(Number(season.value)).catch(() => undefined);

    if (version !== current || !parent.isConnected) return;

    if (!list?.length) {
      message.setText(list ? "No episodes listed." : "Could not load episodes.");

      return;
    }

    message.empty();
    options = list;
    episode.createEl("option", { value: "", text: "Choose episode" });
    list.forEach(({ label }, i) => episode.createEl("option", { value: String(i), text: label }));
    episode.hidden = false;
  };

  episode.onchange = async () => {
    const current = ++version;

    if (!episode.value) return reset();
    search.disabled = true;
    previous.hidden = next.hidden = true;
    count.setText("Loading credits...");
    display([]);
    const matches = await options[Number(episode.value)].load().catch(() => undefined);

    if (version !== current || !parent.isConnected) return;

    if (!matches) {
      count.setText("Could not load episode credits.");

      return;
    }

    search.disabled = false;
    offset = 0;
    scope = catalog.maze ? "Guest stars" : "Episode cast";
    credits = matches;
    draw();
  };
}
