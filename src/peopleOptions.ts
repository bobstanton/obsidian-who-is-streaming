import { parseYaml } from "obsidian";
import { isRecord } from "./frontmatterUtils";
import type { WhoIsStreamingSettings } from "./settings";

export const PEOPLE_BLOCK = "who-is-streaming-people";
export const peopleKeys = {
  photos: "Show photographs",
  characters: "Show character names",
  directors: "Show directors",
  cast: "Show cast members",
  biography: "Show biographies",
  connections: "Show connections and collaborators",
  collection: "Show titles in the collection",
  otherTitles: "Load other movies and series",
};

export type PeopleKey = keyof typeof peopleKeys;
type OtherTitles = WhoIsStreamingSettings["otherTitles"];
export type PeopleOptions = Record<Exclude<PeopleKey, "otherTitles">, boolean> & { otherTitles: OtherTitles; textOnly: boolean };

export function isPeopleKey(key: string): key is PeopleKey {
  return Object.prototype.hasOwnProperty.call(peopleKeys, key);
}

const booleans = [{ label: "true", value: true }, { label: "false", value: false }];
const titleChoices = [
  { label: "true", value: true, mode: "auto", detail: "Load automatically" },
  { label: "manual", value: "manual", mode: "manual", detail: "Load on request" },
  { label: "false", value: false, mode: "off", detail: "Don't load" },
] as const;

export function peopleValues(key: PeopleKey) {
  return key === "otherTitles" ? titleChoices : booleans;
}

export function setPeopleOption(options: Partial<PeopleOptions>, key: PeopleKey, value: unknown): boolean {
  if (key === "otherTitles") {
    const mode = value === "automatic" ? "auto" : value;
    const match = titleChoices.find(choice => choice.value === mode || choice.mode === mode);

    if (!match) return false;
    options.otherTitles = match.mode;
  } else {
    const match = booleans.find(choice => choice.value === value);

    if (!match) return false;
    options[key] = match.value;
  }

  return true;
}

export function parsePeopleOptions(source: string): Partial<PeopleOptions> {
  const text = source.trim();

  if (!text || text === "headshots") return {};
  if (text === "text") return { textOnly: true };
  const values: unknown = parseYaml(text);

  if (values == null) return {};
  if (!isRecord(values)) throw new Error("Expected People block options.");
  const options: Partial<PeopleOptions> = {};

  for (const [key, value] of Object.entries(values)) {
    if (!isPeopleKey(key) || !setPeopleOption(options, key, value)) throw new Error("Invalid block option.");
  }

  return options;
}

export function peopleOptions(settings: WhoIsStreamingSettings, overrides: Partial<PeopleOptions> = {}): PeopleOptions {
  return {
    textOnly: false,
    photos: true,
    characters: settings.showCharacters,
    directors: true,
    cast: true,
    biography: true,
    connections: true,
    collection: settings.showCollection,
    otherTitles: settings.otherTitles,
    ...overrides,
  };
}
