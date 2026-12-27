import { App, Modal, Notice, DropdownComponent } from "obsidian";
import type { Providers } from "./providers";
import { labels, enabled } from "./providerSettings";
import type { Title } from "./catalog";
import { describeError } from "./refreshReporter";
import { titleIdentity } from "./titleId";
import { getFrontmatter } from "./vaultTitles";

export class TitleSelectModal extends Modal {
  private revision = 0;
  constructor(app: App, private providers: Providers, private query: string, private select: (t: Title) => void) {
    super(app);
  }
  onClose() {
    this.revision++;
  }
  onOpen() {
    this.setTitle("Search");
    const controls = this.contentEl.createDiv({ cls: "wis-controls" });
    const input = controls.createEl("input", { type: "search", value: this.query, attr: { "aria-label": "Title" } });
    const kind = new DropdownComponent(controls).addOptions({ all: "All titles", movie: "Movies", series: "Series" });
    const source = new DropdownComponent(controls).addOption("auto", "Configured providers");
    const sources = ["streaming", "tmdb", "tvmaze", "wikidata"] as const;

    for (const key of sources)
      if (enabled(this.providers.settings, key)) source.addOption(key, labels[key]);
    kind.selectEl.setAttribute("aria-label", "Title type");
    source.selectEl.setAttribute("aria-label", "Search provider");
    const button = controls.createEl("button", { text: "Search", cls: "mod-cta" });
    const list = this.contentEl.createDiv({ attr: { "aria-live": "polite" } });
    const search = async () => {
      const rev = ++this.revision;

      if (!input.value.trim()) return list.empty();
      list.setText("Searching...");

      try {
        const type = kind.getValue();
        const results = await this.providers.search(
          input.value.trim(),
          sources.find((key) => key === source.getValue()) ?? "auto",
          type === "movie" || type === "series" ? type : undefined,
        );

        if (rev !== this.revision) return;
        list.empty();
        if (!results.length) list.setText("No titles found.");

        for (const title of results) {
          const row = list.createEl("button", { cls: "wis-search-row" });

          if (title.poster) {
            const img = row.createEl("img", { attr: { alt: "", loading: "lazy" } });

            void this.providers.plugin.tmdbApi.previewPoster(title.poster, 116).then(url => {
              if (rev === this.revision) img.src = url;
            });
          }

          const info = row.createDiv();
          const providers = (title.sources ?? [title.source]).map((source) => labels[source]).join(", ");

          info.createEl("strong", { text: title.title });
          info.createEl("small", {
            text: [title.year, title.type === "movie" ? "Movie" : "Series", providers].filter(Boolean).join(" - "),
          });
          if (typeof title.fields.Overview === "string") info.createSpan({ text: String(title.fields.Overview) });

          row.onclick = () => {
            this.close();
            this.select(title);
          };
        }
      } catch (error) {
        if (rev === this.revision) list.setText(describeError(error));
      }
    };

    button.onclick = () => void search();

    input.onkeydown = (e) => {
      if (e.key === "Enter") void search();
    };

    controls.onkeydown = (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        list.querySelector("button")?.focus();
      }
    };

    list.onkeydown = (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const buttons = Array.from(list.querySelectorAll("button"));
      const active = buttons.findIndex((b) => b.matches(":focus"));
      const next = buttons[active + (event.key === "ArrowDown" ? 1 : -1)];

      event.preventDefault();
      if (next) next.focus();
      else if (event.key === "ArrowUp") input.focus();
    };

    source.onChange((value) => {
      if (value === "tvmaze") kind.setValue("series");
      void search();
    });
    kind.onChange((value) => {
      if (value === "movie" && source.getValue() === "tvmaze") source.setValue("auto");
      void search();
    });
    input.select();
    void search();
  }
}

export function choosePoster(providers: Providers) {
  const { app } = providers.plugin;
  const file = app.workspace.getActiveFile();
  const id = file && titleIdentity(getFrontmatter(app, file));

  if (!file || !id) return new Notice("Search for a title first.");
  const modal = new Modal(app);

  modal.setTitle("Choose poster");
  const reset = modal.contentEl.createEl("button", { text: "Use automatic selection" });

  reset.onclick = () => {
    void app.fileManager
      .processFrontMatter(file, (fm: Record<string, unknown>) => {
        delete fm["Poster locked"];
      })
      .then(() => {
        modal.close();
        new Notice("Refresh the note to update the poster.");
      });
  };

  const grid = modal.contentEl.createDiv({ cls: "wis-artwork", text: "Loading posters..." });

  modal.open();
  void providers
    .artwork(id)
    .then((choices) => {
      grid.empty();
      if (!choices.length) grid.setText("No posters found.");

      for (const art of choices) {
        const button = grid.createEl("button");

        button.createEl("img", { attr: { src: art.url, alt: "", loading: "lazy" } });
        button.createSpan({ text: labels[art.source] });

        button.onclick = () => {
          const poster = providers.poster(id, art.url);

          button.disabled = true;
          void Promise.resolve(poster.download?.())
            .then(() =>
              app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
                fm.Poster = poster.value;
                fm["Poster locked"] = true;
              }),
            )
            .then(() => modal.close())
            .catch((error: unknown) => {
              button.disabled = false;
              new Notice(describeError(error));
            });
        };
      }
    })
    .catch((error: unknown) => grid.setText(describeError(error)));
}
