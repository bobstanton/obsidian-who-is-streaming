import { blockSyntaxError, optionHint, yamlSyntaxError } from "./blockError";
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
  filmography: "Load filmography outside the collection",
};

export type PeopleKey = keyof typeof peopleKeys;
export type PeopleOptions = Record<Exclude<PeopleKey, "filmography">, boolean> & { filmography: WhoIsStreamingSettings["filmography"]; textOnly: boolean };

export function isPeopleKey(key: string): key is PeopleKey {
  return Object.prototype.hasOwnProperty.call(peopleKeys, key);
}

export const booleanChoices = [{ label: "true", value: true }, { label: "false", value: false }];
const filmographyChoices = [
  { label: "true", value: true, mode: "auto", detail: "Load automatically" },
  { label: "manual", value: "manual", mode: "manual", detail: "Load on request" },
  { label: "false", value: false, mode: "off", detail: "Don't load" },
] as const;

export function peopleValues(key: PeopleKey) {
  return key === "filmography" ? filmographyChoices : booleanChoices;
}

export function setPeopleOption(options: Partial<PeopleOptions>, key: PeopleKey, value: unknown): boolean {
  if (key === "filmography") {
    const mode = value === "automatic" ? "auto" : value;
    const match = filmographyChoices.find(choice => choice.value === mode || choice.mode === mode);

    if (!match) return false;
    options.filmography = match.mode;
  } else {
    const match = booleanChoices.find(choice => choice.value === value);

    if (!match) return false;
    options[key] = match.value;
  }

  return true;
}

export function parsePeopleOptions(source: string): Partial<PeopleOptions> {
  const text = source.trim();

  if (!text || text === "headshots") return {};
  if (text === "text") return { textOnly: true };
  const lines = source.split(/\r?\n/);
  let values: unknown;

  try {
    values = parseYaml(source);
  } catch (error) {
    throw yamlSyntaxError(lines, error);
  }

  if (values == null) return {};
  if (!isRecord(values)) throw new Error("The block must contain a YAML mapping of setting names to values.");
  const options: Partial<PeopleOptions> = {};

  for (const [key, value] of Object.entries(values)) {
    const problem = (message: string) => blockSyntaxError(lines, lines.findIndex(line => line.split(":", 1)[0].trim() === key), message);

    if (!isPeopleKey(key)) throw problem(`"${key}" is not a ${PEOPLE_BLOCK} setting.`);
    if (!setPeopleOption(options, key, value)) throw problem(`Set ${key} to ${optionHint(peopleValues(key))}.`);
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
    filmography: settings.filmography,
    ...overrides,
  };
}
