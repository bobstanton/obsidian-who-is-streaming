import { App, TFile } from "obsidian";
import { NOTE_NAME_FIELD } from "./fields";
import { FrontmatterWriter, isRecord } from "./frontmatterUtils";
import { providerImage } from "./posterUtils";
import { renameNote } from "./notes";
import { ID_PROPERTIES } from "./titleId";
import { LAST_SYNCED_PROPERTY, POSTER_PROPERTY, TYPE_PROPERTY } from "./properties";

export interface RefreshPlan {
  heading: string;
  details: string;
  posterUrl?: string;
  newName?: string;
  writers: FrontmatterWriter[];
  posterDownload?: () => Promise<void>;
  afterWrite?: (firstSync: boolean, properties: Record<string, unknown>) => Promise<void>;
  warning?: string;
}

export interface PlannedChange {
  property: string;
  before: unknown;
  after: unknown;
}

const ALWAYS_WRITTEN = new Set([...ID_PROPERTIES, TYPE_PROPERTY, LAST_SYNCED_PROPERTY]);

export function writeFields(fm: Record<string, unknown>, fields: Record<string, unknown>, keys = Object.keys(fields), posterFailed = false) {
  for (const key of keys) {
    const value = fields[key];

    if (key === POSTER_PROPERTY && (fm["Poster locked"] || (posterFailed && !(typeof value === "string" && providerImage(value))))) continue;
    if (value === undefined) delete fm[key];
    else fm[key] = value;
  }
}

function propose(current: Record<string, unknown>, writers: FrontmatterWriter[]): Record<string, unknown> {
  const next = structuredClone(current);

  for (const write of writers) write(next);

  return next;
}

function changedKeys(current: Record<string, unknown>, next: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(current), ...Object.keys(next)])].filter(
    (key) => JSON.stringify(current[key]) !== JSON.stringify(next[key]),
  );
}

export function plannedChanges(current: Record<string, unknown>, currentName: string, plan: RefreshPlan): PlannedChange[] {
  const changes: PlannedChange[] = [];

  if (plan.newName && plan.newName !== currentName)
    changes.push({ property: NOTE_NAME_FIELD, before: currentName, after: plan.newName });
  const next = propose(current, plan.writers);

  for (const key of changedKeys(current, next)) {
    if (!ALWAYS_WRITTEN.has(key)) changes.push({ property: key, before: current[key], after: next[key] });
  }

  return changes;
}

export async function applyPlan(app: App, file: TFile, plan: RefreshPlan, accepted?: Set<string>): Promise<string | undefined> {
  const accepts = (property: string) => !accepted || accepted.has(property);

  let posterFailed = false;

  const downloadPoster = async () => {
    try {
      await plan.posterDownload?.();
    } catch (error) {
      console.warn("Poster download failed:", error);
      posterFailed = true;
    }
  };

  const posterAccepted = accepts(POSTER_PROPERTY);
  let unchangedPoster = false;

  if (plan.posterDownload && posterAccepted) await downloadPoster();

  const renameWarning = plan.newName && accepts(NOTE_NAME_FIELD) ? await renameNote(app, file, plan.newName) : undefined;

  let firstSync = false;
  let properties: Record<string, unknown> | undefined;

  await app.fileManager.processFrontMatter(file, (frontmatter: unknown) => {
    if (!isRecord(frontmatter)) return;
    const next = propose(frontmatter, plan.writers);

    unchangedPoster = !!frontmatter[POSTER_PROPERTY] && frontmatter[POSTER_PROPERTY] === next[POSTER_PROPERTY];
    firstSync = frontmatter[LAST_SYNCED_PROPERTY] == null && next[LAST_SYNCED_PROPERTY] != null;
    properties = frontmatter;

    const keys = changedKeys(frontmatter, next).filter(key => ALWAYS_WRITTEN.has(key) || accepts(key));

    writeFields(frontmatter, next, keys, posterFailed);
  });

  if (plan.posterDownload && !posterAccepted && unchangedPoster) await downloadPoster();
  if (properties) await plan.afterWrite?.(firstSync, properties);

  return [plan.warning, renameWarning, posterFailed && "Could not download the poster."].filter(Boolean).join(" ") || undefined;
}
