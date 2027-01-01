import { Notice, TFile } from "obsidian";
import { runBulkOperation } from "./bulk";
import type WhoIsStreamingPlugin from "./main";

import { Outcome, failed, warned } from "./outcome";
import { TMDB_ID_PROPERTY, TYPE_PROPERTY } from "./properties";
import { renderFileName } from "./templates";
import { fromTmdb } from "./catalog";
import { getFrontmatter, getNoteTitle, getNoteYear } from "./vaultTitles";
import { numericId, titleIdentity, TitleId, TitleType, toTitleType } from "./titleId";
import { previewPlan } from "./PreviewRefreshModal";
import { RefreshPlan, applyPlan } from "./refreshPlan";
import { RefreshReporter } from "./refreshReporter";

export class TmdbNotes {
  constructor(private plugin: WhoIsStreamingPlugin) {}

  private get api() {
    return this.plugin.tmdbApi;
  }

  private get settings() {
    return this.plugin.settings;
  }

  isConfigured(): boolean {
    return this.api.isConfigured();
  }

  async plan(file: TFile, known?: TitleId): Promise<{ plan: RefreshPlan } | { failure: string }> {
    const frontmatter = getFrontmatter(this.plugin.app, file);
    const type: TitleType = known?.type ?? toTitleType(frontmatter[TYPE_PROPERTY]);
    const stored = frontmatter[TMDB_ID_PROPERTY];

    let tmdbId = known?.tmdbId ?? numericId(stored);

    const existing = titleIdentity(frontmatter);

    if (tmdbId === undefined && existing && (existing.tvdbId || existing.wikiId || existing.imdbId))
      tmdbId = await this.api.findByExternalId(type, existing);

    if (tmdbId === undefined) {
      if (type !== "movie") return { failure: "No TMDB ID; use Search on this note" };
      tmdbId = await this.api.findMovieId(getNoteTitle(file, frontmatter), getNoteYear(file, frontmatter));
    }

    if (tmdbId === undefined) return { failure: "No exact match on TMDB" };

    const details = fromTmdb(type, await this.api.getTitleCredits({ type, tmdbId }));

    if (!details || details.tmdbId !== tmdbId) return { failure: "Title not found on TMDB" };
    if (existing?.tvdbId && details.tvdbId && existing.tvdbId !== details.tvdbId)
      return { failure: "Conflicting series IDs. Use Search to select a match." };
    const parts = this.plugin.providers.tmdbFields(details, frontmatter);
    const template = type === "movie" ? this.settings.noteNameFormat : this.settings.noteNameFormatSeries;
    const named = parts.name && template.length > 0;

    return {
      plan: {
        heading: details.title,
        details: `${type === "movie" ? "Movie" : "Series"} - ${details.year ?? ""}`,
        posterUrl: parts.poster,
        newName: named ? (await renderFileName(template, parts.variables)) || undefined : undefined,
        writers: [(fm) => {
          fm[TMDB_ID_PROPERTY] ??= tmdbId;
          fm[TYPE_PROPERTY] ??= type;
          if (details.tvdbId) fm.tvdb_id = details.tvdbId;
          Object.assign(fm, parts.fields);
        }],
        posterDownload: parts.download,
      },
    };
  }

  async refresh(file: TFile, known?: TitleId): Promise<Outcome> {
    const planned = await this.plan(file, known);

    if ("failure" in planned) return failed(planned.failure);

    return warned(await applyPlan(this.plugin.app, file, planned.plan));
  }

  async refreshActiveNote(): Promise<void> {
    const file = this.plugin.app.workspace.getActiveFile();

    if (!file) {
      new Notice("No active note");

      return;
    }

    const reporter = new RefreshReporter("TMDB");

    try {
      const planned = await this.plan(file);

      if ("failure" in planned) {
        reporter.done(failed(planned.failure));

        return;
      }

      let accepted: Set<string> | undefined;

      if (this.settings.showPreviewDialog) {
        reporter.pause();
        const current = getFrontmatter(this.plugin.app, file);

        accepted = await previewPlan(this.plugin.app, current, file.basename, planned.plan, !numericId(current[TMDB_ID_PROPERTY]));

        if (!accepted) {
          reporter.cancel();

          return;
        }
      }

      reporter.done(warned(await applyPlan(this.plugin.app, file, planned.plan, accepted)));
    } catch (error: unknown) {
      reporter.fail(error);
    }
  }

  async refreshAllNotes(): Promise<void> {
    const { files, scope } = this.plugin.getBulkTargets();

    if (files.length === 0) {
      new Notice(`No titles found in ${scope}`);

      return;
    }

    await runBulkOperation(this.plugin.app, files, "TMDB: bulk refresh", (file) => this.refresh(file));
  }
}
