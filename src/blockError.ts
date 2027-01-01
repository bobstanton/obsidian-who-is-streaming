import { isRecord } from "./frontmatterUtils";

export function optionHint(choices: readonly { label: string }[]) {
  const labels = choices.map(choice => choice.label);

  return labels.slice(0, -1).join(", ") + " or " + labels[labels.length - 1];
}

export function blockSyntaxError(lines: string[], index: number, message?: string) {
  const text = lines[index]?.trim();
  const where = text ? `Line ${index + 1} ("${text.length > 60 ? text.slice(0, 57) + "..." : text}")` : "The block";

  return new Error(message ? where + ": " + message : where + ' is incomplete. Expected a setting in the form "key: value".');
}

export function yamlSyntaxError(lines: string[], error: unknown) {
  const mark = isRecord(error) && isRecord(error.mark) ? error.mark : undefined;
  let index = typeof mark?.line === "number" ? Math.min(mark.line, lines.length - 1) : -1;
  const reason = isRecord(error) && typeof error.reason === "string" ? error.reason : "Check the YAML formatting";

  if (reason.includes("implicit key")) {
    const incomplete = lines.findIndex(line => /^\s*[A-Za-z]\w*\s*(?:#.*)?$/.test(line));

    if (incomplete >= 0) return blockSyntaxError(lines, incomplete);
  }

  while (index > 0 && !lines[index].trim()) index--;

  return blockSyntaxError(lines, index, reason.replace(/\.$/, "") + ".");
}

export function renderBlockError(container: HTMLElement, message: string, syntax = false) {
  const panel = container.createDiv({ cls: "wis-block-error", attr: { role: "alert" } });

  panel.createEl("h3", { text: syntax ? "⚠️ Block Syntax Error" : "⚠️ Error" });
  panel.createEl("p", { text: message });
}
