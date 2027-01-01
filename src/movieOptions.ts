import { blockSyntaxError, optionHint } from "./blockError";
import { booleanChoices } from "./peopleOptions";

export const MOVIE_BLOCK = "who-is-streaming-movie";
export const movieKeys = {
  note: "Movie or series note. Repeat for more titles.",
  layout: "Card or poster with a detail overlay",
  poster: "Show poster artwork",
  title: "Show the title",
  year: "Show the release year",
  type: "Show movie or series",
  runtime: "Show the running time",
  ratings: "Show personal and provider ratings",
  genres: "Show genres",
  directors: "Show director links",
  cast: "Show cast links",
  services: "Show streaming and leaving soon badges",
  overview: "Show the description",
  watched: "Show the watched indicator",
};

type MovieKey = keyof typeof movieKeys;
export type MovieOptions = Partial<Record<Exclude<MovieKey, "note" | "layout">, boolean>> & {
  notes?: string[];
  layout?: "card" | "poster";
};

const layouts = [{ label: "card", value: "card" }, { label: "poster", value: "poster" }] as const;

export function isMovieKey(key: string): key is MovieKey {
  return Object.prototype.hasOwnProperty.call(movieKeys, key);
}

export function movieValues(key: Exclude<MovieKey, "note">) {
  return key === "layout" ? layouts : booleanChoices;
}

function notePath(input: string) {
  const value = input.replace(/^(["'])(.*)\1$/, "$2");
  const link = /^\[\[(.*?)\]\]$/.exec(value);
  const path = (link ? link[1].split(/[|#]/, 1)[0] : value).trim();

  if (!path || path.startsWith("#") || (!link && (path.startsWith("[[") || path.endsWith("]]"))))
    return;

  return path;
}

export function parseMovieOptions(source: string): MovieOptions {
  const options: MovieOptions = {};
  const lines = source.split(/\r?\n/);

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();

    if (!line || line.startsWith("#")) continue;
    const match = /^(\w+):\s+(.+)$/.exec(line);

    if (!match) throw blockSyntaxError(lines, index);
    if (!isMovieKey(match[1])) throw blockSyntaxError(lines, index, `"${match[1]}" is not a ${MOVIE_BLOCK} setting.`);
    const key = match[1];
    const value = match[2].replace(/\s+#.*$/, "").trim();

    if (key === "note") {
      const path = notePath(value);

      if (!path) throw blockSyntaxError(lines, index, "Enter a note name or path.");
      (options.notes ??= []).push(path);
      continue;
    }

    if (key in options) throw blockSyntaxError(lines, index, `Duplicate setting "${key}".`);
    const choices = movieValues(key);
    const choice = choices.find(item => item.label === value);

    if (!choice) throw blockSyntaxError(lines, index, "Set " + key + " to " + optionHint(choices) + ".");
    Object.assign(options, { [key]: choice.value });
  }

  return options;
}
