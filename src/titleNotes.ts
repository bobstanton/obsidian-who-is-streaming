import { App, Notice, TFile, getFrontMatterInfo, normalizePath, parseYaml } from "obsidian";
import { FrontmatterWriter, isRecord } from "./frontmatterUtils";
import { ensureFolder, findFreePath } from "./notes";
import { TITLE_PROPERTY } from "./properties";
import { WhoIsStreamingSettings } from "./settings";
import { TitleSource, applyTemplateProperties, renderTitleContent } from "./noteTemplate";
import { renderFileName } from "./templates";
import { TitleType } from "./titleId";
import { toFileName } from "./vaultTitles";

export interface NewTitleNote {
  title: string;
  type: TitleType;
  year?: number;
  folder: string;
  variables?: Record<string, unknown>;
  write: FrontmatterWriter[];
  kind: TitleSource;
}

export async function createTitleNote(app: App, settings: WhoIsStreamingSettings, note: NewTitleNote): Promise<TFile> {
  const properties: Record<string, unknown> = {};

  for (const write of note.write) write(properties);
  if (toFileName(note.title, true) !== note.title) properties[TITLE_PROPERTY] = note.title;

  const variables = { title: note.title, type: note.type, year: note.year ?? "", firstAirYear: note.year ?? "", lastAirYear: "", ...note.variables };
  const format = note.type === "movie" ? settings.noteNameFormat : settings.noteNameFormatSeries;
  const plainName = toFileName(note.title, true) || "Untitled";
  const fallback = note.year !== undefined ? `${plainName} (${note.year})` : plainName;
  const name = (format.length > 0 ? await renderFileName(format, variables) : "") || fallback;
  const path = findFreePath(app, note.folder, name);

  const template = note.kind === "streaming" ? undefined
    : await renderNoteTemplate(app, settings.noteTemplateFile, path, note.kind, variables, properties);

  if (template) applyTemplateProperties(properties, template.properties);

  await ensureFolder(app, note.folder);
  const file = await app.vault.create(path, template?.body ?? "");

  await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
    Object.assign(frontmatter, properties);
  });

  return file;
}

export async function applyNoteTemplate(app: App, settings: WhoIsStreamingSettings, file: TFile, variables: Record<string, unknown>, properties: Record<string, unknown>): Promise<void> {
  const current = await app.vault.cachedRead(file);

  if (current.slice(getFrontMatterInfo(current).contentStart).trim()) return;
  const template = await renderNoteTemplate(app, settings.noteTemplateFile, file.path, "streaming", variables, properties);

  if (!template) return;

  let applied = false;

  await app.vault.process(file, content => {
    const start = getFrontMatterInfo(content).contentStart;

    if (content.slice(start).trim()) return content;
    applied = true;
    const head = content.slice(0, start);
    const gap = head && !head.endsWith("\n") ? "\n" : "";

    return head + gap + template.body;
  });

  if (applied && Object.keys(template.properties).length) {
    await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
      applyTemplateProperties(frontmatter, template.properties);
    });
  }
}

interface RenderedTemplate {
  body: string;
  properties: Record<string, unknown>;
}

async function renderNoteTemplate(app: App, reference: string, path: string, kind: TitleSource, variables: Record<string, unknown>, properties: Record<string, unknown>): Promise<RenderedTemplate | undefined> {
  try {
    let source: string | undefined;

    if (reference.trim()) {
      const link = reference.trim().replace(/^\[\[(.*?)\]\]$/, "$1");
      const file = app.vault.getFileByPath(normalizePath(link))
        ?? app.metadataCache.getFirstLinkpathDest(link, path)
        ?? app.vault.getFileByPath(normalizePath(link + ".md"));

      if (!file || !/^(md|knap)$/i.test(file.extension)) throw new Error("Template file not found.");
      source = await app.vault.cachedRead(file);
    }

    const rendered = await renderTitleContent(source, path, kind, variables, properties);
    const info = getFrontMatterInfo(rendered);

    if (!info.exists) {
      if (/^\uFEFF?---\r?\n/.test(rendered)) throw new Error("Missing closing --- in template frontmatter.");

      return { body: rendered, properties: {} };
    }

    const parsed: unknown = parseYaml(info.frontmatter);

    if (parsed != null && !isRecord(parsed)) throw new Error("Template frontmatter must be a YAML mapping.");

    return { body: rendered.slice(info.contentStart), properties: parsed ?? {} };
  } catch (error) {
    new Notice(`Note template "${reference}": ${error instanceof Error ? error.message : String(error)}`, 10000);

    return undefined;
  }
}
