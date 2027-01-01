import { registerMovieBlock } from "./MovieBlock";
import { peopleEditor } from "./peopleEditor";
import { Providers } from "./providers";
import { sharesId } from "./searchResults";
import { Identity, ID_PROPERTIES, titleIdentity, titleKey } from "./titleId";
import { type Title, identifiers, mergeIdentity } from "./catalog";
import { migrateProviders } from "./providerSettings";
import { syncCountry } from "./availability";
import { People } from "./People";
import { ItemView, Notice, Plugin, TFile } from "obsidian";
import { WhoIsStreamingSettingsTab } from "./WhoIsStreamingSettingsTab";
import { TitleSelectModal } from "./TitleSelectModal";
import { previewPlan } from "./PreviewRefreshModal";
import StreamingAvailabilityApiService from "./StreamingAvailabilityApiService";
import JellyfinApiService from "./JellyfinApiService";
import { TitlesBasesView, TitlesViewType } from "./TitlesBasesView";
import { CastGraphBasesView, CastGraphViewType } from "./CastGraphBasesView";
import { StatsBasesView, StatsViewType } from "./StatsBasesView";
import { DiscoverBasesView, DiscoverViewType } from "./DiscoverBasesView";
import TmdbApiService from "./TmdbApiService";
import { TmdbNotes } from "./TmdbNotes";
import { JellyfinNotes, applyJellyfin } from "./JellyfinNotes";
import { registerCommands } from "./commands";
import { runBulkOperation } from "./bulk";
import { DEFAULT_FIELD_SOURCES } from "./fields";
import { isRecord } from "./frontmatterUtils";
import { applyLeavingFromShow, updateLeavingSoon } from "./leavingSoon";
import { parseLastSynced } from "./lastSynced";
import { Outcome, failed, warned } from "./outcome";
import { LAST_SYNCED_PROPERTY, LETTERBOXD_PROPERTY } from "./properties";
import { WhoIsStreamingSettings, DEFAULT_SETTINGS, JellyfinInstance, isJellyfinInstanceComplete } from "./settings";
import { renderFileName } from "./templates";
import { getFrontmatter, getNoteTitle, getNoteYear, getVaultTitles, guessImportFolder, normaliseTitle, vaultTitleLookup } from "./vaultTitles";
import { addWatchDates, toDayString } from "./watchHistory";
import { RefreshPlan, applyPlan } from "./refreshPlan";
import { applyNoteTemplate, createTitleNote } from "./titleNotes";
import { RefreshReporter, describeError } from "./refreshReporter";

type TitleListView = TitlesBasesView | StatsBasesView;

export default class WhoIsStreamingPlugin extends Plugin {
  providers!: Providers;
  people!: People;
  settings!: WhoIsStreamingSettings;
  streamingAvailabilityApi!: StreamingAvailabilityApiService;
  jellyfinApiService!: JellyfinApiService;
  tmdbApi!: TmdbApiService;
  tmdbNotes!: TmdbNotes;
  jellyfinNotes!: JellyfinNotes;
  private titlesViews = new Set<TitlesBasesView>();
  readonly discoverViews = new Set<DiscoverBasesView>();
  private statsViews = new Set<StatsBasesView>();

  async onload() {
    await this.loadSettings();
    this.setupApiClient();
    this.tmdbApi = new TmdbApiService(this.settings);
    this.providers = new Providers(this);
    this.tmdbNotes = new TmdbNotes(this);
    this.jellyfinApiService = new JellyfinApiService();
    this.jellyfinApiService.tmdbIdResolver = async (ids) =>
      this.tmdbApi.isConfigured() ? this.tmdbApi.findByExternalId(ids.type, ids) : undefined;
    this.jellyfinNotes = new JellyfinNotes(this);

    this.addSettingTab(new WhoIsStreamingSettingsTab(this.app, this));
    this.people = new People(this);
    registerMovieBlock(this);
    this.registerEditorExtension(peopleEditor);
    this.registerViews();
    registerCommands(this);

    this.addRibbonIcon("popcorn", "Who is streaming", () => this.searchActiveNote());
  }

  onunload() {
    this.providers.posters.close();
    this.jellyfinApiService.clearCache();
  }

  private registerViews(): void {
    this.registerBasesView(TitlesViewType, {
      name: "Movie and TV library",
      icon: "film",
      factory: (controller, scrollEl) => new TitlesBasesView(controller, scrollEl, this),
      options: (config) => TitlesBasesView.getViewOptions(config),
    });

    this.registerBasesView(CastGraphViewType, {
      name: "Cast graph",
      icon: "waypoints",
      factory: (controller, scrollEl) => new CastGraphBasesView(controller, scrollEl, this.people),
      options: CastGraphBasesView.getViewOptions,
    });

    this.registerBasesView(StatsViewType, {
      name: "Viewing stats",
      icon: "chart-column",
      factory: (controller, scrollEl) => new StatsBasesView(controller, scrollEl, this),
      options: StatsBasesView.getViewOptions,
    });

    this.registerBasesView(DiscoverViewType, {
      name: "Discover movies and TV",
      icon: "telescope",
      factory: (controller, scrollEl) => new DiscoverBasesView(controller, scrollEl, this),
      options: (config) => DiscoverBasesView.getViewOptions(config, this.settings),
    });
  }

  setupApiClient() {
    this.streamingAvailabilityApi = new StreamingAvailabilityApiService(this.settings);
  }

  async loadSettings() {
    const loadedData: unknown = await this.loadData();
    const loaded = isRecord(loadedData) ? loadedData : {};

    if (!("portraitMode" in loaded) && loaded["cachePhotos"] === false) loaded["portraitMode"] = "remote";
    delete loaded["cachePhotos"];
    delete loaded["streamingFallback"];
    delete loaded["addPeopleBlock"];
    delete loaded["registerPeopleLists"];
    delete loaded["otherTitles"];
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);

    this.settings.fieldSources = {
      ...DEFAULT_FIELD_SOURCES,
      ...(isRecord(loaded["fieldSources"]) ? loaded["fieldSources"] : {}),
    };

    migrateProviders(this.settings, loaded);
    syncCountry(this.settings);
    const services = Object.values(this.settings.streamingServicesToSync ?? {}).filter(
      (service) => isRecord(service) && typeof service.id === "string",
    );

    this.settings.streamingServicesToSync = Object.fromEntries(services.map((service) => [service.id, service]));
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  getJellyfinInstances(): JellyfinInstance[] {
    return this.settings.jellyfinInstances.filter(isJellyfinInstanceComplete);
  }

  registerTitlesView(view: TitlesBasesView): void {
    this.titlesViews.add(view);
  }

  unregisterTitlesView(view: TitlesBasesView): void {
    this.titlesViews.delete(view);
  }

  registerStatsView(view: StatsBasesView): void {
    this.statsViews.add(view);
  }

  unregisterStatsView(view: StatsBasesView): void {
    this.statsViews.delete(view);
  }

  private getActiveTitlesView(): TitlesBasesView | null {
    return this.findActiveView(this.titlesViews);
  }

  getActiveTitleListView(): TitleListView | null {
    return this.getActiveTitlesView() ?? this.findActiveView(this.statsViews);
  }

  private findActiveView<T extends { containerEl: HTMLElement }>(views: Set<T>): T | null {
    const activeView = this.app.workspace.getActiveViewOfType(ItemView);

    if (!activeView) return null;

    for (const view of views) {
      if (activeView.containerEl.contains(view.containerEl) && view.containerEl.isShown()) return view;
    }

    return null;
  }

  async checkLeavingSoon(): Promise<void> {
    const loadingNotice = new Notice("Checking what's leaving soon...", 0);

    try {
      const summary = await updateLeavingSoon(this.app, this.streamingAvailabilityApi);

      loadingNotice.hide();
      if (!summary) return;

      if (summary.leaving.length === 0) {
        const cleared = summary.cleared > 0 ? ` Cleared ${summary.cleared} that are no longer leaving.` : "";

        new Notice(`No titles in the vault are leaving the selected services soon.${cleared}`, 8000);

        return;
      }

      const lines = summary.leaving
        .slice(0, 5)
        .map((title) => `${title.file.basename}: ${title.services.join(", ")}, ${title.date ?? "soon"}`);

      if (summary.leaving.length > 5) lines.push(`And ${summary.leaving.length - 5} more`);
      const partial = summary.complete ? "" : "\nOnly the soonest departures were checked.";

      new Notice(`Leaving soon (${summary.leaving.length}):\n${lines.join("\n")}${partial}`, 15000);
    } catch (error: unknown) {
      loadingNotice.hide();
      new Notice(`❌ Could not check what's leaving: ${await this.describeApiError(error)}`, 10000);
      console.error("Leaving soon check failed:", error);
    }
  }

  private addingTitles = new Map<string, Promise<TFile | undefined>>();

  createNoteForTitle(title: Title): Promise<TFile | undefined> {
    if (!title.tmdbId) return this.addTitle(title);
    const key = titleKey({ type: title.type, tmdbId: title.tmdbId });
    const pending = this.addingTitles.get(key);

    if (pending) return pending;
    const adding = this.addTitle(title).finally(() => this.addingTitles.delete(key));

    this.addingTitles.set(key, adding);

    return adding;
  }

  private async addTitle(title: Title): Promise<TFile | undefined> {
    try {
      const data = await this.providers.resolve(title, {}, true, title);
      const existing = vaultTitleLookup(this.app)({ ...title, ...data.id });

      if (existing) return existing.file;
      const file = await createTitleNote(this.app, this.settings, {
        title: title.title,
        kind: "streaming",
        type: title.type,
        year: title.year,
        folder: guessImportFolder(this.app),
        variables: data.variables,
        write: [(fm) => Object.assign(fm, identifiers(data.id))],
      });
      const warning = await applyPlan(this.app, file, await this.planRefresh(file, data));

      new Notice(warning ? "Added " + file.basename + ". " + warning : "Added " + file.basename);

      return file;
    } catch (error) {
      new Notice("Could not add title. " + describeError(error));
    }
  }

  searchActiveNote() {
    const file = this.app.workspace.getActiveFile();

    if (!file) return;
    const query = getNoteTitle(file, getFrontmatter(this.app, file));

    new TitleSelectModal(this.app, this.providers, query, (title) => void this.identifyNote(file, title)).open();
  }

  private refreshId(file: TFile) {
    const fm = getFrontmatter(this.app, file);

    return fm.Type === "series" || fm.Type === "movie" ? titleIdentity(fm) : undefined;
  }

  async refreshActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();

    if (!file) {
      new Notice("No active note");

      return;
    }

    const id = this.refreshId(file);

    if (!id) return this.searchActiveNote();

    const reporter = new RefreshReporter();

    try {
      await this.refreshWithPreview(file, id, reporter);
    } catch (error: unknown) {
      reporter.fail(error, await this.describeApiError(error));
    }
  }

  getBulkTargets(): { files: TFile[]; scope: string } {
    const view = this.getActiveTitleListView();

    return {
      files: view ? view.getDisplayedFiles() : getVaultTitles(this.app).map((title) => title.file),
      scope: view ? "this base" : "the vault",
    };
  }

  async bulkRefresh(): Promise<void> {
    const { files: candidates, scope } = this.getBulkTargets();
    const files = candidates.filter((file) => this.refreshId(file) !== undefined);

    if (files.length === 0) {
      new Notice(`No identified titles found in ${scope}`);

      return;
    }

    const lastSynced = (file: TFile) =>
      parseLastSynced(getFrontmatter(this.app, file)[LAST_SYNCED_PROPERTY]) ?? Number.MIN_SAFE_INTEGER;
    const ordered = [...files].sort((a, b) => lastSynced(a) - lastSynced(b));
    const toRefresh = this.settings.bulkRefreshLimit > 0 ? ordered.slice(0, this.settings.bulkRefreshLimit) : ordered;

    if (toRefresh.length < files.length) {
      new Notice(`Refreshing the ${toRefresh.length} least recently refreshed of ${files.length} notes`);
    }

    await this.runStreamingBulk(toRefresh, "Bulk refresh", async (file) => {
      const id = this.refreshId(file);

      if (!id) return failed("Missing title ID");

      return this.refreshById(file, id);
    });
  }

  getImportedNotesToRefresh(): TFile[] {
    return getVaultTitles(this.app)
      .filter(({ frontmatter: fm }) => typeof fm[LETTERBOXD_PROPERTY] === "string" && fm[LAST_SYNCED_PROPERTY] == null)
      .map((title) => title.file);
  }

  async refreshImportedNotes(): Promise<void> {
    const imported = this.getImportedNotesToRefresh();
    const limit = this.settings.bulkRefreshLimit;
    const files = limit > 0 ? imported.slice(0, limit) : imported;

    if (files.length < imported.length) {
      new Notice(`Refreshing ${files.length} of ${imported.length} imported notes. Run again for the rest.`);
    }

    await this.runStreamingBulk(files, "Refresh imported notes", async (file) => {
      const frontmatter = getFrontmatter(this.app, file);
      const title = getNoteTitle(file, frontmatter);
      const year = getNoteYear(file, frontmatter);

      const stored = titleIdentity(frontmatter);

      if (stored) return this.refreshById(file, stored);
      const wanted = normaliseTitle(title);
      const matches = (await this.providers.search(title, "auto", "movie")).filter(
        (t) => normaliseTitle(t.title) === wanted && (year === undefined || t.year === year),
      );

      if (matches.length !== 1) return failed("No unique match. Run Search on this note.");

      return this.refreshById(file, matches[0]);
    });
  }

  private async refreshById(file: TFile, id: Identity): Promise<Outcome> {
    const data = await this.providers.resolve(id, getFrontmatter(this.app, file));

    return warned(await applyPlan(this.app, file, await this.planRefresh(file, data)));
  }

  private runStreamingBulk(files: TFile[], title: string, processFile: (file: TFile) => Promise<Outcome>): Promise<void> {
    return runBulkOperation(this.app, files, title, processFile, (error) => this.describeApiError(error));
  }

  private async describeApiError(error: unknown): Promise<string> {
    const apiMessage = await this.streamingAvailabilityApi.handleApiError(error, false);

    return apiMessage || describeError(error);
  }

  private async identifyNote(file: TFile, show: Title): Promise<void> {
    const reporter = new RefreshReporter();

    try {
      await this.refreshWithPreview(file, show, reporter, show);
    } catch (error: unknown) {
      reporter.fail(error, await this.describeApiError(error));
    }
  }

  private async refreshWithPreview(file: TFile, id: Identity, reporter: RefreshReporter, seed?: Title): Promise<void> {
    const current = getFrontmatter(this.app, file);
    const existing = this.refreshId(file);

    if (seed && existing && sharesId(id, existing)) mergeIdentity(id, existing);
    const data = await this.providers.resolve(id, current, true, seed);
    const plan = await this.planRefresh(file, data, !!seed);
    let accepted: Set<string> | undefined;

    if (this.settings.showPreviewDialog) {
      reporter.pause();
      accepted = await previewPlan(this.app, getFrontmatter(this.app, file), file.basename, plan);

      if (!accepted) {
        reporter.cancel();

        return;
      }
    }

    reporter.done(warned(await applyPlan(this.app, file, plan, accepted)));
  }

  private async planRefresh(file: TFile, data: Awaited<ReturnType<Providers["resolve"]>>, identifying = false): Promise<RefreshPlan> {
    const { id, fields, variables } = data;
    const s = this.settings;
    const jelly = id.tmdbId
      ? await this.jellyfinApiService.checkAvailability(this.getJellyfinInstances(), id.tmdbId, id.type)
      : { availability: [], warning: undefined };
    const template = id.type === "movie" ? s.noteNameFormat : s.noteNameFormatSeries;

    return {
      heading: data.title || file.basename,
      details: [id.type === "movie" ? "Movie" : "Series", data.year].filter(Boolean).join(" - "),
      newName: data.name && template ? await renderFileName(template, variables) : undefined,
      posterUrl: data.poster,
      posterDownload: data.download,
      warning: [data.warning, jelly.warning].filter(Boolean).join(" ") || undefined,
      writers: [
        (fm) => {
          if (identifying) {
            for (const key of ID_PROPERTIES) delete fm[key];
          }

          Object.assign(fm, fields);
          if (data.show) applyLeavingFromShow(fm, s, data.show);
          applyJellyfin(fm, s, jelly.availability);
        },
      ],
      afterWrite: async (first, properties) => {
        if (first || (identifying && s.noteTemplateFile.trim()))
          await applyNoteTemplate(this.app, s, file, variables, properties);
      },
    };
  }

  async markWatchedToday(file: TFile): Promise<void> {
    const today = toDayString(new Date());
    let added = false;

    await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
      if (isRecord(frontmatter)) added = addWatchDates(frontmatter, [today]);
    });

    new Notice(added ? `Marked as watched on ${today}` : `Already marked as watched on ${today}`);
  }
}
