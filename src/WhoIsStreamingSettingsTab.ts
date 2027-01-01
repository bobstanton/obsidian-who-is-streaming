import { hasOwnKey } from "./frontmatterUtils";
import tmdbLogo from "./tmdb.svg";
import { enabled, extras, preferred, supports, labels, type Source } from "./providerSettings";
import { loadRegions, syncCountry } from "./availability";
import { AbstractInputSuggest, App, Notice, Setting, PluginSettingTab, SettingDefinitionItem, SettingGroupItem, debounce } from "obsidian";
import WhoIsStreamingPlugin from "./main";
import { DEFAULT_SETTINGS, JellyfinInstance, WhoIsStreamingSettings, isJellyfinInstanceComplete } from "./settings";
import {
  FieldId,
  JELLYFIN_AVAILABILITY_FIELD,
  JELLYFIN_LINKS_FIELD,
  JELLYFIN_ONLY_FIELDS,
  NOTE_NAME_FIELD,
  SHARED_FIELDS,
  STREAMING_AVAILABILITY_FIELD,
  STREAMING_LINKS_FIELD,
  STREAMING_ONLY_FIELDS,
  TMDB_ONLY_FIELDS,
  getFieldSource,
  isFieldId,
  onlySourceOf,
} from "./fields";
import { validateTemplate } from "./knap";
import { SEASON_AVAILABILITY_PROPERTY, EPISODES_WATCHED_PROPERTY, WATCHED_DATES_PROPERTY, WATCHED_PROPERTY } from "./properties";

const FIELD_KEY_PREFIX = "field:";
const SOURCE_KEY_PREFIX = "source:";
const SERVICE_KEY_PREFIX = "service:";
const JELLYFIN_KEY_PREFIX = "jellyfin:";

const JELLYFIN_PROPERTIES = ["name", "url", "apiKey", "userId"] as const;

type JellyfinProperty = (typeof JELLYFIN_PROPERTIES)[number];

const FIELD_LABELS: Record<FieldId, { name: string; desc: string }> = {
  [NOTE_NAME_FIELD]: { name: "Note name", desc: "Rename the note to the configured name format" },
  Poster: { name: "Poster", desc: "" },
  Year: { name: "Year", desc: "Release year or first air year" },
  Directors: { name: "Directors", desc: "" },
  Cast: { name: "Cast", desc: "" },
  Overview: { name: "Overview", desc: "" },
  Genres: { name: "Genres", desc: "" },
  Runtime: { name: "Runtime", desc: "Minutes" },
  Seasons: { name: "Seasons", desc: "" },
  Episodes: { name: "Episodes", desc: "" },
  "Streaming Availability rating": { name: "Streaming Availability rating", desc: "" },
  "TMDB rating": { name: "TMDB rating", desc: "Out of 10" },
  [STREAMING_AVAILABILITY_FIELD]: { name: "Streaming availability", desc: "One availability property per selected service" },
  [STREAMING_LINKS_FIELD]: { name: "Streaming links", desc: "Save individual service links or a single watch page." },
  [WATCHED_PROPERTY]: { name: "Watched", desc: "Checked for titles with playback or watch dates" },
  [WATCHED_DATES_PROPERTY]: { name: "Watched dates", desc: "Last playback date per movie or episode" },
  [EPISODES_WATCHED_PROPERTY]: { name: "Episodes watched", desc: "Count of played episodes" },
  [JELLYFIN_AVAILABILITY_FIELD]: { name: "Jellyfin availability", desc: "One availability property per server" },
  [JELLYFIN_LINKS_FIELD]: { name: "Jellyfin links", desc: "A link to the title on each Jellyfin server that has it" },
};

const API_SIGNUP_URL = "https://developers.movieofthenight.com/";
const TMDB_KEY_URL = "https://www.themoviedb.org/settings/api";
const TMDB_SITE_URL = "https://www.themoviedb.org/";

const COUNTRY_RELOAD_DELAY_MS = 1000;

const KNAP_DOCS_URL = "https://knap.md";

function checkTemplate(value: string): string | undefined {
  const problem = validateTemplate(value);

  return problem ? `Template problem: ${problem}` : undefined;
}

function defaultValue(key: string): unknown {
  if (key.startsWith(SOURCE_KEY_PREFIX)) return extras.includes(key.split(":")[2]) ? "off" : "default";
  if (key.startsWith(FIELD_KEY_PREFIX)) return getFieldSource(DEFAULT_SETTINGS, key.slice(FIELD_KEY_PREFIX.length)) !== "off";

  return isSettingKey(key) ? DEFAULT_SETTINGS[key] : undefined;
}

function isSettingKey(key: string): key is keyof WhoIsStreamingSettings {
  return hasOwnKey(DEFAULT_SETTINGS, key);
}

function required(label: string): (value: string) => string | undefined {
  return (value: string) => (value.trim().length === 0 ? `${label} is required.` : undefined);
}

export class WhoIsStreamingSettingsTab extends PluginSettingTab {
  plugin: WhoIsStreamingPlugin;

  private countriesRequested = false;

  private readonly reloadCountries = debounce(
    () => {
      void this.loadCountries();
    },
    COUNTRY_RELOAD_DELAY_MS,
    true,
  );

  constructor(app: App, plugin: WhoIsStreamingPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private fieldPage(type: "movie" | "series"): SettingGroupItem {
    const items = [...SHARED_FIELDS, ...extras].flatMap((field) => {
      const sources = supports(field, type);

      if (!sources.length || field === "Poster") return [];

      return [
        this.choices(field === NOTE_NAME_FIELD ? "Note name" : field, SOURCE_KEY_PREFIX + type + ":" + field, [
          ...(extras.includes(field) ? [] : ["default" as const]),
          ...sources,
          "off",
        ]),
      ];
    });

    if (type === "series") {
      items.push(this.toggle(
        SEASON_AVAILABILITY_PROPERTY,
        "seasonAvailability",
        "List services that offer only some seasons. Checking each season can slow down refreshes.",
      ));
    }

    return { type: "page", name: type === "movie" ? "Movie fields" : "Series fields", items };
  }

  private reset<T extends string | number | boolean>(setting: Setting, key: string, initial: T, fallback: T, show: (value: T) => void) {
    setting.setClass("wis-setting-field");
    if (typeof initial === "boolean") setting.setClass("wis-toggle-field");
    if (typeof initial === "string" || key === "bulkRefreshLimit") setting.setClass("wis-text-field");
    let update: (value: T) => void;

    setting.settingEl.querySelectorAll(":scope > .wis-settings-reset").forEach((el) => el.remove());
    setting.addExtraButton((button) => {
      button.setIcon("rotate-ccw").setTooltip("Reset to default");
      button.extraSettingsEl.addClass("wis-settings-reset");
      setting.controlEl.before(button.extraSettingsEl);

      update = (value) => {
        const disabled = value === fallback;

        button.setDisabled(disabled);
        button.extraSettingsEl.setAttribute("aria-disabled", String(disabled));
      };

      update(initial);
      button.onClick(async () => {
        show(fallback);
        update(fallback);

        await this.setControlValue(key, fallback);
      });
    });

    return (value: T, valid = true) => {
      update(value);
      if (valid) void this.setControlValue(key, value);
    };
  }

  private dropdown(name: string, key: string, options: Record<string, string>, desc = "", disabled = false): SettingGroupItem {
    return {
      name,
      id: key,
      desc,
      render: (setting) => {
        setting.addDropdown((input) => {
          const fallback = defaultValue(key);

          if (typeof fallback !== "string") throw new Error("Missing dropdown default for " + key);
          const stored = this.getControlValue(key);
          const current = typeof stored === "string" ? stored : fallback;
          const save = this.reset(setting, key, current, fallback, (value) => {
            input.setValue(value);
          });

          input.addOptions(options).setValue(current).setDisabled(disabled).onChange(save);
        });
      },
    };
  }

  private readonly choices = (name: string, key: string, values: Source[], desc = "") =>
    this.dropdown(name, key, Object.fromEntries(values.map((v) => [v, labels[v]])), desc);

  private readonly toggle = (name: string, key: string, desc = ""): SettingGroupItem => ({
    name,
    id: key,
    desc,
    render: (setting) => {
      setting.addToggle((input) => {
        const current = this.getControlValue(key) === true;
        const save = this.reset(setting, key, current, defaultValue(key) === true, (value) => {
          input.setValue(value);
        });

        input.setValue(current).onChange(save);
      });
    },
  });

  private slider(setting: Setting, key: "rateLimitWarningThreshold" | "gridPosterSize", min: number, max: number, step: number, unit: string) {
    setting.addSlider((input) => {
      const current = this.plugin.settings[key];
      const save = this.reset(setting, key, current, DEFAULT_SETTINGS[key], (value) => {
        input.setValue(value);
      });

      input
        .setLimits(min, max, step)
        .setDisplayFormat((value) => value + unit)
        .setValue(current)
        .onChange(save);
    });
  }

  private pathSetting(setting: Setting, key: "noteTemplateFile" | "posterFolder" | "portraitFolder") {
    const folder = key !== "noteTemplateFile";
    let suggest: PathSuggest | undefined;

    setting.addText((text) => {
      const current = this.plugin.settings[key];
      const save = this.reset(setting, key, current, DEFAULT_SETTINGS[key], (value) => {
        text.setValue(value);
      });

      text
        .setPlaceholder(folder ? DEFAULT_SETTINGS[key] : "Templates/Title.knap.md")
        .setValue(current)
        .onChange(save);
      suggest = new PathSuggest(this.app, text.inputEl, folder);
      suggest.onSelect((path) => {
        text.setValue(path);
        save(path);
        suggest?.close();
      });
    });

    return () => suggest?.close();
  }

  private nameFormat(setting: Setting, key: "noteNameFormat" | "noteNameFormatSeries") {
    const error = setting.controlEl.createDiv({ cls: "wis-setting-error" });

    setting.addText((input) => {
      const check = (value: string) => {
        const message = checkTemplate(value) ?? "";

        input.inputEl.setCustomValidity(message);
        input.inputEl.setAttribute("aria-invalid", String(!!message));
        error.setText(message);

        return !message;
      };
      const current = this.plugin.settings[key];
      const save = this.reset(setting, key, current, DEFAULT_SETTINGS[key], (value) => {
        input.setValue(value);
        check(value);
      });

      check(current);
      input
        .setPlaceholder(DEFAULT_SETTINGS[key])
        .setValue(current)
        .onChange((value) => save(value, check(value)));
    });
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    this.requestCountries();

    const { choices, toggle } = this;

    const movies: Source[] = ["auto", "tmdb", "streaming"];
    const series: Source[] = [...movies, "tvmaze"];
    const people: Source[] = ["auto", "tmdb", "tvmaze", "off"];
    const storage = { remote: "Remote", plugin: "Plugin folder", local: "Vault folder" };
    const definitions: SettingDefinitionItem[] = [
      {
        type: "group",
        cls: "wis-settings-group wis-credentials",
        heading: "Providers",
        items: [
          {
            name: "Movie of the Night API key",
            desc: createFragment((frag) => {
              frag.createEl("a", { text: "Developer portal", href: API_SIGNUP_URL });
            }),
            control: { type: "text", key: "apiKey", placeholder: "API key" },
          },
          {
            name: "TMDB API key",
            desc: createFragment((frag) => {
              frag.createEl("a", { text: "Account settings", href: TMDB_KEY_URL });
            }),
            control: { type: "text", key: "tmdbApiKey", placeholder: "TMDB key or token" },
          },
          toggle("TVmaze", "tvmaze", "Send series titles, IDs and names for TV credits, episode details and photos."),
          toggle("Wikidata", "wikidata", "Search by title and send title and person IDs to load details."),
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "Search",
        items: [
          choices("Movie search", "movieSearch", [...movies, "wikidata"]),
          choices("Series search", "seriesSearch", [...series, "wikidata"]),
          choices("Discover movies and TV", "discoverSource", movies, "Select the same provider as streaming availability to filter by service."),
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "Streaming availability",
        items: [
          choices("Provider", "availability", [...movies, "off"]),
          this.dropdown(
            "Country",
            "country",
            this.getCountryOptions(),
            this.getCountryDescription(),
            !Object.keys(this.plugin.settings.countriesCache).length,
          ),
          this.getStreamingServicesPage(),
          {
            name: "Movie of the Night quota warning",
            desc: "Percentage of the API quota used. Set to 0 to disable warnings.",
            render: (setting) => this.slider(setting, "rateLimitWarningThreshold", 0, 100, 5, "%"),
          },
          {
            name: "Bulk refresh limit",
            desc: 'Maximum notes per run, including "Refresh imported notes". Notes with the oldest refresh dates come first. Set to 0 for no limit.',
            render: (setting) => {
              setting.addText((input) => {
                const current = this.plugin.settings.bulkRefreshLimit;
                const html = input.inputEl;

                html.type = "number";
                html.min = "0";
                html.step = "1";
                const save = this.reset(setting, "bulkRefreshLimit", current, DEFAULT_SETTINGS.bulkRefreshLimit, (value) => {
                  input.setValue(String(value));
                  html.removeAttribute("aria-invalid");
                });

                input.setValue(String(current)).onChange(() => {
                  const value = html.valueAsNumber;
                  const valid = Number.isSafeInteger(value) && value >= 0;

                  html.setAttribute("aria-invalid", String(!valid));
                  save(value, valid);
                });
              });
            },
          },
        ],
      },
      this.getJellyfinList(),
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "Refresh",
        items: [
          toggle("Show preview dialog", "showPreviewDialog", "Choose which changes to apply before refreshing a single note."),
          {
            type: "page",
            name: "Field sources",
            desc: "Choose which frontmatter properties are updated during refresh.",
            items: [
              choices("Movie details", "movieDetails", [...movies, "wikidata"]),
              choices("Series details", "seriesDetails", [...series, "wikidata"]),
              toggle(
                "Try other metadata sources",
                "metadataFallback",
                "Fill missing values from other enabled providers.",
              ),
              this.fieldPage("movie"),
              this.fieldPage("series"),
              ...[...STREAMING_ONLY_FIELDS, ...TMDB_ONLY_FIELDS, ...JELLYFIN_ONLY_FIELDS]
                .filter((field) => field !== STREAMING_AVAILABILITY_FIELD)
                .map((field) => toggle(FIELD_LABELS[field].name, FIELD_KEY_PREFIX + field, FIELD_LABELS[field].desc)),
            ],
          },
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "Notes",
        items: [
          {
            name: "Movie note name format",
            desc: "Use ${title}, ${year}, ${tmdb_id}, ${rating}, ${runtime} or Knap expressions such as {{ title | upper }}.",
            render: (setting) => this.nameFormat(setting, "noteNameFormat"),
          },
          {
            name: "Series note name format",
            desc: "Use ${title}, ${firstAirYear}, ${lastAirYear}, ${tmdb_id}, ${rating} or Knap expressions.",
            render: (setting) => this.nameFormat(setting, "noteNameFormatSeries"),
          },
          {
            name: "Note template",
            desc: createFragment((frag) => {
              frag.createEl("a", { text: "Knap", href: KNAP_DOCS_URL });
              frag.appendText(" file for initial properties and note content. Leave blank to insert the People block.");
            }),
            render: (setting) => this.pathSetting(setting, "noteTemplateFile"),
          },
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "People",
        items: [
          choices("People search and profiles", "peopleSource", people),
          this.dropdown(
            "Biography source",
            "biographySource",
            { auto: "Automatic", tmdb: "TMDB", wikipedia: "Wikipedia", off: "Off" },
            "Automatic uses TMDB first, then Wikipedia. Wikipedia requires Wikidata.",
          ),
          choices("Photographs", "photoSource", people),
          this.dropdown("Portrait shape", "portraitShape", { circle: "Circle", rounded: "Rounded square", square: "Square" }),
          this.dropdown("Portrait storage", "portraitMode", storage),
          ...(this.plugin.settings.portraitMode === "local"
            ? [{ name: "Portrait folder", render: (setting: Setting) => this.pathSetting(setting, "portraitFolder") }]
            : []),
          toggle("Show character names", "showCharacters"),
          toggle("Show collection", "showCollection"),
          this.dropdown("Show filmography", "filmography", { auto: "Automatic", manual: "Manual", off: "Off" }),
          toggle("Show birth and death dates", "showDates"),
          toggle("Show birthplace", "showBirthplace"),
          toggle("Show awards", "showAwards", "Requires Wikidata."),
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "Artwork",
        items: [
          choices("Movie posters", "moviePoster", [...movies, "off"]),
          choices("Series posters", "seriesPoster", [...series, "off"]),
          toggle("Try other image sources", "imageFallback"),
          this.dropdown(
            "Image size",
            "artworkSize",
            { small: "Small", medium: "Medium", large: "Large" },
            "Uses the closest available size.",
          ),
          this.dropdown("Poster storage", "posterMode", {
            none: "Don't use posters",
            ...storage,
          }),
          ...(this.plugin.settings.posterMode === "local"
            ? [{ name: "Poster folder", render: (setting: Setting) => this.pathSetting(setting, "posterFolder") }]
            : []),
        ],
      },
      {
        type: "group",
        cls: "wis-settings-group",
        heading: "General",
        items: [
          {
            name: "Poster size",
            desc: "Default poster width in pixels for Bases views.",
            render: (setting) => this.slider(setting, "gridPosterSize", 120, 300, 10, "px"),
          },
        ],
      },
    ];

    definitions.push({
      name: "Credits",
      desc: createFragment((frag) => {
        frag.appendText("Streaming availability from ");
        frag.createEl("a", { text: labels.streaming, href: API_SIGNUP_URL });
        frag.appendText(" and ");
        frag.createEl("a", { href: "https://www.justwatch.com/" }).appendText("JustWatch");
        frag.appendText(". ");
        frag.createEl("a", { text: labels.tvmaze, href: "https://www.tvmaze.com/" });
        frag.appendText(" (");
        frag.createEl("a", { href: "https://www.tvmaze.com/api#licensing" }).appendText("CC BY-SA");
        frag.appendText("), ");
        frag.createEl("a", { text: labels.wikidata, href: "https://www.wikidata.org/" });
        frag.appendText(" and ");
        frag.createEl("a", { href: TMDB_SITE_URL }).createEl("img", { attr: { src: tmdbLogo, alt: "TMDB", width: "80" } });
        frag.appendText(".");
        frag.createEl("br");
        frag.appendText(
          "This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
        );
      }),
      searchable: false,
    });

    return definitions;
  }

  getControlValue(key: string): unknown {
    if (key.startsWith(SOURCE_KEY_PREFIX)) {
      const id = key.slice(SOURCE_KEY_PREFIX.length);

      return this.plugin.settings.overrides[id] ?? defaultValue(key);
    }

    if (key.startsWith(FIELD_KEY_PREFIX)) {
      return getFieldSource(this.plugin.settings, key.slice(FIELD_KEY_PREFIX.length)) !== "off";
    }

    if (key.startsWith(SERVICE_KEY_PREFIX)) {
      return Object.prototype.hasOwnProperty.call(
        this.plugin.settings.streamingServicesToSync,
        key.slice(SERVICE_KEY_PREFIX.length),
      );
    }

    if (key.startsWith(JELLYFIN_KEY_PREFIX)) {
      const instance = this.getJellyfinInstance(key);
      const property = this.getJellyfinProperty(key);

      return instance && property ? instance[property] : "";
    }

    return isSettingKey(key) ? this.plugin.settings[key] : undefined;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key.startsWith(SOURCE_KEY_PREFIX)) {
      const field = key.slice(SOURCE_KEY_PREFIX.length);

      if (hasOwnKey(labels, value)) {
        if (value === defaultValue(key)) delete this.plugin.settings.overrides[field];
        else this.plugin.settings.overrides[field] = value;
      }
    } else if (key.startsWith(FIELD_KEY_PREFIX)) {
      const field = key.slice(FIELD_KEY_PREFIX.length);

      if (isFieldId(field)) this.plugin.settings.fieldSources[field] = value === true ? (onlySourceOf(field) ?? "off") : "off";
    } else if (key.startsWith(SERVICE_KEY_PREFIX)) {
      this.setServiceEnabled(key.slice(SERVICE_KEY_PREFIX.length), value === true);
    } else if (key.startsWith(JELLYFIN_KEY_PREFIX)) {
      const instance = this.getJellyfinInstance(key);
      const property = this.getJellyfinProperty(key);

      if (!instance || !property) return;
      instance[property] = typeof value === "string" ? value : "";
    } else {
      Object.assign(this.plugin.settings, { [key]: value });
    }

    if (key === "portraitShape") this.plugin.people.updatePortraitShape();
    const reload = ["country", "availability", "apiKey", "tmdbApiKey"].includes(key);

    if (reload) {
      syncCountry(this.plugin.settings);
      this.plugin.setupApiClient();
      if (key === "tmdbApiKey") this.plugin.tmdbApi.clearCache();
      this.countriesRequested = true;
      this.reloadCountries();
    }

    if (["photoSource", "imageFallback", "tmdbApiKey", "tvmaze", "portraitMode", "portraitFolder"].includes(key)) {
      for (const refresh of this.plugin.people.graphPhotoListeners) refresh();
    }

    await this.plugin.saveSettings();
    if (key === "availability" || key === "country" || key === "posterMode" || key === "portraitMode") this.update();
    if (key === "discoverSource") void this.plugin.providers.getGenres();

    if (reload || key.startsWith(SERVICE_KEY_PREFIX) || ["discoverSource", "includeFree", "includeRentals", "includePurchases"].includes(key)) {
      for (const view of this.plugin.discoverViews) view.onDataUpdated();
    }
  }

  private getJellyfinList(): SettingDefinitionItem {
    return {
      type: "list",
      heading: "Jellyfin servers",
      emptyState: "Add a Jellyfin server to check library availability.",
      addItem: {
        name: "Add server",
        action: () => {
          this.plugin.settings.jellyfinInstances.push({ name: "", url: "", apiKey: "", userId: "" });
          void this.saveAndUpdate();
        },
      },
      onDelete: (index) => {
        this.plugin.settings.jellyfinInstances.splice(index, 1);
        void this.saveAndUpdate();
      },
      onReorder: (oldIndex, newIndex) => {
        const instances = this.plugin.settings.jellyfinInstances;
        const [moved] = instances.splice(oldIndex, 1);

        instances.splice(newIndex, 0, moved);
        void this.saveAndUpdate();
      },
      items: this.plugin.settings.jellyfinInstances.map((instance, index) => this.getJellyfinPage(instance, index)),
    };
  }

  private getJellyfinPage(instance: JellyfinInstance, index: number): SettingGroupItem {
    const keyFor = (property: JellyfinProperty) => `${JELLYFIN_KEY_PREFIX}${index}:${property}`;

    return {
      type: "page",
      name: instance.name.trim().length > 0 ? instance.name : "Untitled server",
      desc: "",
      displayValue: () => this.plugin.settings.jellyfinInstances[index]?.url || "Not configured",
      status: () => (isJellyfinInstanceComplete(instance) ? null : "warning"),
      items: [
        {
          type: "group",
          cls: "wis-settings-group wis-credentials",
          items: [
            {
              name: "Name",
              desc: "",
              control: { type: "text", key: keyFor("name"), placeholder: "Server name", validate: required("Name") },
            },
            {
              name: "URL",
              desc: "",
              control: { type: "text", key: keyFor("url"), placeholder: "http://localhost:8096", validate: required("URL") },
            },
            {
              name: "API key",
              desc: "",
              control: { type: "text", key: keyFor("apiKey"), placeholder: "API key", validate: required("API key") },
            },
            {
              name: "User ID",
              desc: "Required for watched status and dates.",
              control: { type: "text", key: keyFor("userId"), placeholder: "User ID" },
            },
          ],
        },
      ],
    };
  }

  private getStreamingServicesPage(): SettingGroupItem {
    const country = this.plugin.settings.countriesCache[this.plugin.settings.country];
    const services = country?.services ?? [];

    return {
      type: "page",
      name: "Streaming services",
      desc: country ? `Services and offer types to check in ${country.name}.` : "Select offer types. Choose a country to list services.",
      displayValue: () => services.length ? `${Object.keys(this.plugin.settings.streamingServicesToSync).length} of ${services.length}` : "",
      items: [
        {
          type: "group",
          cls: "wis-settings-group",
          heading: "Offer types",
          items: [
            this.toggle("Include free services", "includeFree"),
            this.toggle("Include rentals", "includeRentals"),
            this.toggle("Include purchases", "includePurchases"),
          ],
        },
        ...services.map((service) => ({
          name: service.name,
          control: { type: "toggle" as const, key: `${SERVICE_KEY_PREFIX}${service.id}` },
        })),
      ],
    };
  }

  private getCountryDescription(): string {
    return Object.keys(this.plugin.settings.countriesCache).length === 0
      ? "Add an API key to load the list of countries."
      : "Determines the available streaming services.";
  }

  private getCountryOptions(): Record<string, string> {
    const countries = this.plugin.settings.countriesCache;
    const options: Record<string, string> = { "": "" };

    const userCountryCode = Intl.DateTimeFormat().resolvedOptions().locale.split("-")[1]?.toLowerCase() || "us";
    const sorted = Object.values(countries).sort((lv, rv) => {
      if (lv.countryCode === userCountryCode) return -1;
      if (rv.countryCode === userCountryCode) return 1;

      return lv.name.localeCompare(rv.name);
    });

    for (const country of sorted) {
      options[country.countryCode] = country.name;
    }

    // Keep a country chosen before the cache was built selectable.
    const current = this.plugin.settings.country;

    if (current && !(current in options)) {
      options[current] = current.toUpperCase();
    }

    return options;
  }

  private setServiceEnabled(serviceId: string, enabled: boolean): void {
    if (!enabled) {
      delete this.plugin.settings.streamingServicesToSync[serviceId];

      return;
    }

    const country = this.plugin.settings.countriesCache[this.plugin.settings.country];
    const service = country?.services.find((candidate) => candidate.id === serviceId);

    if (service) {
      this.plugin.settings.streamingServicesToSync[serviceId] = service;
    }
  }

  private getJellyfinInstance(key: string): JellyfinInstance | undefined {
    const index = Number.parseInt(key.slice(JELLYFIN_KEY_PREFIX.length).split(":")[0], 10);

    return Number.isNaN(index) ? undefined : this.plugin.settings.jellyfinInstances[index];
  }

  private getJellyfinProperty(key: string): JellyfinProperty | undefined {
    const property = key.split(":")[2];

    return JELLYFIN_PROPERTIES.find((candidate) => candidate === property);
  }

  private async saveAndUpdate(): Promise<void> {
    await this.plugin.saveSettings();
    this.update();
  }

  /**
   * The country list comes from the API and is cached in settings, so the definitions
   * are built from the cache. Fetching is left until the tab is on screen, which keeps
   * it off the plugin's load path, where the definitions are only read for search.
   */
  private requestCountries(): void {
    if (this.countriesRequested || !this.containerEl.isShown()) return;
    if (!enabled(this.plugin.settings, preferred(this.plugin.settings, "availability"))) return;

    this.countriesRequested = true;
    void this.loadCountries();
  }

  private async loadCountries(): Promise<void> {
    try {
      await loadRegions(this.plugin);

      await this.plugin.saveSettings();
    } catch {
      new Notice("Could not load streaming services. Check the provider and API key.");
    }

    this.update();
  }
}

class PathSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, private folders: boolean) {
    super(app, input);
  }

  protected getSuggestions(query: string): string[] {
    const search = query
      .trim()
      .replace(/^\[\[|\]\]$/g, "")
      .toLowerCase();

    if (this.folders)
      return this.app.vault
        .getAllFolders(true)
        .map((folder) => folder.path)
        .filter((path) => path.toLowerCase().includes(search))
        .sort();
    const priority = (path: string) => (/\.knap(?:\.md)?$/i.test(path) ? 0 : 1);

    return this.app.vault
      .getFiles()
      .map((file) => file.path)
      .filter((path) => /\.(?:md|knap)$/i.test(path) && path.toLowerCase().includes(search))
      .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  }

  renderSuggestion(path: string, el: HTMLElement) {
    el.setText(path);
  }
}
