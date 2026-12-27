import { autocompletion, insertCompletionText, pickedCompletion, startCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState, StateField, type Line, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { parseYaml } from "obsidian";
import { isRecord } from "./frontmatterUtils";
import { PEOPLE_BLOCK, isPeopleKey, peopleKeys, peopleValues, setPeopleOption } from "./peopleOptions";

interface Marker {
  prefix: string;
  fence: string;
  info: string;
}

interface OptionLine {
  start: number;
  key: string;
  colon: number;
  valueStart: number;
  value: string;
  comment: number;
  keys: Set<string>;
}

function scan(doc: Text, markers: Map<number, Marker>, first: number, last: number) {
  for (let number = first; number <= last; number++) {
    const text = doc.line(number).text;
    const match = /^((?:[ \t]*>[ \t]?)*)[ \t]*(`{3,}|~{3,})(.*)$/.exec(text);

    if (match) markers.set(number, { prefix: match[1].trimEnd(), fence: match[2], info: match[3].trim() });
    else if (text === "---") markers.set(number, { prefix: "", fence: text, info: "" });
    else markers.delete(number);
  }
}

function readLine(line: Line, prefix: string, keys: Set<string>): OptionLine {
  const body = line.text.slice(prefix.length);
  const start = line.from + prefix.length + body.length - body.trimStart().length;
  const text = body.trimStart();
  const hash = /(^|\s)#/.exec(text);
  const comment = hash ? start + hash.index + hash[1].length : line.to + 1;
  const content = text.slice(0, comment - start);
  const delimiter = content.indexOf(":");
  const colon = delimiter < 0 ? -1 : start + delimiter;
  const key = (delimiter < 0 ? content : content.slice(0, delimiter)).trimEnd();
  const tail = delimiter < 0 ? "" : content.slice(delimiter + 1);
  const valueStart = colon + 1 + tail.length - tail.trimStart().length;

  return { start, key, colon, valueStart, value: tail.trim(), comment, keys };
}

function mark(marks: Range<Decoration>[], from: number, to: number, kind: string, error?: string, incomplete = false) {
  if (from >= to) return;
  const style = error
    ? { class: "wis-option-error", incomplete, attributes: { title: error, "aria-invalid": "true" } }
    : { class: "wis-option-" + kind };

  marks.push(Decoration.mark(style).range(from, to));
}

function highlight(row: OptionLine, line: Line, marks: Range<Decoration>[]) {
  const { start, key, colon, valueStart, value, comment, keys } = row;

  mark(marks, comment, line.to, "comment");
  if (!key && colon < 0) return;

  if (colon < 0 && (key === "text" || key === "headshots")) {
    mark(marks, start, start + key.length, "mode");

    return;
  }

  const known = isPeopleKey(key);
  const error = !known ? "Unknown option." : keys.has(key) ? "Duplicate option." : colon < 0 ? "Add a colon and a value." : undefined;

  const typingKey = colon < 0 && Object.keys(peopleKeys).some(label => label.startsWith(key));

  mark(marks, start, start + Math.max(1, key.length), "key", error, typingKey);
  if (colon < 0) return;
  keys.add(key);
  if (!known) return;
  const choices = peopleValues(key);
  const labels = choices.map(choice => choice.label);
  const expected = "Use " + labels.slice(0, -1).join(", ") + " or " + labels[labels.length - 1] + ".";

  if (!value) {
    mark(marks, colon, colon + 1, "error", expected, true);

    return;
  }

  let parsed: unknown;

  try {
    parsed = choices.find(choice => choice.label === value)?.value ?? parseYaml(value);
  } catch {
    parsed = undefined;
  }

  const valid = valueStart > colon + 1 && setPeopleOption({}, key, parsed);

  mark(marks, valueStart, valueStart + value.length, typeof parsed === "boolean" ? "boolean" : "mode",
    valid ? undefined : valueStart === colon + 1 ? "Add a space after the colon." : expected,
    labels.some(label => label.startsWith(value) && label !== value));
}

function indexBlocks(doc: Text, markers: Map<number, Marker>) {
  const lines = new Map<number, OptionLine>();
  const marks: Range<Decoration>[] = [];
  let open: Marker | undefined;
  let first = 0;

  function addBlock(last: number) {
    if (!open || open.info.split(/\s+/, 1)[0] !== PEOPLE_BLOCK) return;
    const keys = new Set<string>();

    for (let number = first; number <= last; number++) {
      const line = doc.line(number);

      if (!line.text.startsWith(open.prefix)) break;
      const row = readLine(line, open.prefix, keys);

      lines.set(number, row);
      highlight(row, line, marks);
    }
  }

  for (const [number, marker] of [...markers].sort(([a], [b]) => a - b)) {
    if (marker.fence === "---" && number !== 1 && open?.fence !== "---") continue;

    if (!open) {
      open = marker;
      first = number + 1;
    } else if (open.prefix === marker.prefix && marker.fence.startsWith(open.fence) && !marker.info) {
      addBlock(number - 1);
      open = undefined;
    }
  }

  addBlock(doc.lines);

  return { markers, lines, decorations: Decoration.set(marks, true) };
}

export const peopleBlocks = StateField.define<ReturnType<typeof indexBlocks>>({
  create({ doc }) {
    const markers = new Map<number, Marker>();

    scan(doc, markers, 1, doc.lines);

    return indexBlocks(doc, markers);
  },
  update(previous, transaction) {
    if (!transaction.docChanged) return previous;
    const doc = transaction.newDoc;
    const markers = new Map<number, Marker>();

    for (const [number, marker] of previous.markers) {
      const pos = transaction.changes.mapPos(transaction.startState.doc.line(number).from, 1);

      markers.set(doc.lineAt(pos).number, marker);
    }

    transaction.changes.iterChangedRanges((_a, _b, from, to) => {
      scan(doc, markers, doc.lineAt(from).number, doc.lineAt(to).number);
    });

    return indexBlocks(doc, markers);
  },
  provide: field => EditorView.decorations.compute([field, "selection"], state => {
    const { lines, decorations } = state.field(field);
    const pos = state.selection.main.head;
    const line = state.doc.lineAt(pos);

    if (!lines.has(line.number)) return decorations;

    return decorations.update({
      filterFrom: line.from,
      filterTo: line.to,
      filter: (from, to, mark) => {
        const spec: unknown = mark.spec;

        if (!isRecord(spec) || !spec.incomplete || pos < from) return true;

        return pos > to && state.sliceDoc(to, pos).trim() !== "";
      },
    });
  }),
});

export function completePeople({ state, pos }: CompletionContext): CompletionResult | null {
  const row = state.field(peopleBlocks, false)?.lines.get(state.doc.lineAt(pos).number);

  if (!row || pos < row.start || pos >= row.comment) return null;
  const { start, key, colon, valueStart, value, keys } = row;

  if (colon >= 0 && pos > colon) {
    if (!isPeopleKey(key) || pos < valueStart || pos > valueStart + value.length) return null;
    const space = valueStart === colon + 1 ? " " : "";

    return {
      from: valueStart,
      to: valueStart + value.length,
      options: peopleValues(key).map((choice, index) => ({
        boost: -index,
        label: choice.label,
        detail: "detail" in choice ? choice.detail : undefined,
        type: "constant",
        apply: space + choice.label,
      })),
    };
  }

  if (pos > start + key.length || !/^\w*$/.test(key)) return null;
  const options = Object.entries(peopleKeys).filter(([label]) => !keys.has(label));

  if (!options.length) return null;

  return {
    from: start,
    to: start + key.length,
    options: options.map(([label, detail]) => ({
      label, detail, type: "property",
      apply(view, completion, from, to) {
        const insert = label + (colon < 0 ? ": " : "");

        view.dispatch({ ...insertCompletionText(view.state, insert, from, to), annotations: pickedCompletion.of(completion) });
        if (colon < 0) startCompletion(view);
      },
    })),
  };
}

export const peopleEditor = [
  peopleBlocks,
  autocompletion(),
  EditorState.languageData.of((state, pos) =>
    state.field(peopleBlocks).lines.has(state.doc.lineAt(pos).number) ? [{ autocomplete: completePeople }] : []),
];
