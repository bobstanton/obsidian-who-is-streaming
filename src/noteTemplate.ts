import { renderTemplate } from "./knap";

export type TitleSource = "streaming" | "letterboxd" | "jellyfin";
type Properties = Record<string, unknown>;

const DEFAULT_CONTENT = "\n```who-is-streaming-people\n```\n";

export async function renderTitleContent(template: string | undefined, path: string, kind: TitleSource, variables: Properties, properties: Properties): Promise<string> {
  if (template === undefined) return DEFAULT_CONTENT;
  const fields = Object.fromEntries(Object.entries(properties).map(([key, value]) => [variableName(key), value]));
  const result = await renderTemplate(template, {
    ...variables,
    ...fields,
    kind,
    name: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, ""),
    path,
    date: new Date().toISOString(),
    tags: properties.tags ?? [],
    properties,
  }, "content");

  if (result.error) throw new Error(result.error);

  return result.output;
}

function variableName(property: string): string {
  const words = property.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

  return words.map((word, index) => index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()).join("");
}

function listValues(key: string, value: unknown): string[] {
  const parts = Array.isArray(value) ? value as unknown[] : [value];

  return parts.flatMap(part => {
    if (typeof part !== "string" && typeof part !== "number" && typeof part !== "boolean") return [];
    const text = String(part).trim();

    if (key === "aliases") return Array.isArray(value) ? [text] : text.split(/[,\n]+/);
    if (key === "tags" && Array.isArray(value)) return [text.replace(/\s*-\s*|\s+/g, "-")];

    return text.split(/[,\s]+/);
  }).map(item => key === "tags" ? item.trim().replace(/^#+/, "") : item.trim()).filter(Boolean);
}

export function applyTemplateProperties(target: Properties, defaults: Properties) {
  const keys = new Map(Object.keys(target).map(key => [key.toLowerCase(), key]));

  for (const [key, value] of Object.entries(defaults)) {
    const lower = key.toLowerCase();
    const existing = keys.get(lower);

    if (["tags", "aliases", "cssclasses"].includes(lower)) {
      const current = existing ? listValues(lower, target[existing]) : [];

      target[existing ?? lower] = [...new Set([...listValues(lower, value), ...current])];
      keys.set(lower, existing ?? lower);
    } else if (!existing && !(key in target)) {
      target[key] = value;
      keys.set(lower, key);
    }
  }
}
