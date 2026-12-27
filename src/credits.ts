import { cleanName } from "./castGraphModel";

export function creditNames(fm: Record<string, unknown>, director: boolean): string[] {
  const entries = Object.entries(fm).filter(([key]) => director ? /^directors?$/i.test(key) : /^cast$/i.test(key));

  return [...new Set(entries.flatMap(([, value]): unknown[] => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === "string").map(cleanName).filter(Boolean))];
}
