// @ts-nocheck: from Herdr 0.1.21's changes mod, under the Apache License 2.0 in
// LICENSE. The rows of a diff, for the panel and for the diff's own tab. The
// files of a commit, the changes to jump to and the two sides are not Herdr's.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { lineColor } from "../../shared/git-letters.js";

/** `number` is the line in the new file, or in the old one for a removed line. `old`: in the old file. @typedef {{ kind: string, text: string, number?: number, old?: number, path?: string, gone?: boolean }} DiffRow */
/** A row over both sides, or one side each. @typedef {{ full?: DiffRow, left?: DiffRow, right?: DiffRow }} SideRow */

export const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
export const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

/** The lines of a diff, at most `limit`, each short enough to draw. */
export const cutLines = (lines, limit) => lines.slice(0, limit).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line);

/** A new file has no diff in Git: all its lines are added. */
export function addedLines(text, limit) {
  if (text === null) return ["Cannot preview this file (binary, too large, or unreadable)"];
  if (text.includes("\0")) return ["Binary file · no text diff"];
  return [`@@ -0,0 +1,${countLines(text)} @@`, ...text.slice(0, limit * 300).replace(/\n$/, "").split("\n").slice(0, limit).map(l => `+${l}`)];
}

const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
/** A name as Git prints it in a diff: in quotes, with bytes as octal numbers, if it has other characters. */
function unquote(name) {
  name = name.replace(/\t$/, ""); // Git adds a tab after a name with a space
  if (!name.startsWith('"')) return name;
  const bytes = name.slice(1, -1).replace(/%/g, "%25").replace(/\\([0-7]{3}|.)/g, (_, code) => `%${(ESCAPES[code] ?? parseInt(code, 8)).toString(16).padStart(2, "0")}`);
  try { return decodeURIComponent(bytes); }
  catch { return name; }
}

/** The first row of a file in a commit, from the lines before its first change. */
function fileRow(head) {
  const field = (start) => { const line = head.find((l) => l.startsWith(start)); return line === undefined ? null : unquote(line.slice(start.length)); };
  const side = (start) => { const name = field(start); return name && name !== "/dev/null" ? name.slice(2) : null; };
  const names = head[0].slice("diff --git ".length);
  // Without a changed line, both names here are the same: "a/x b/x" or "\"a/x\" \"b/x\"".
  const same = unquote(names.slice(0, (names.length - 1) / 2)).slice(2);
  const gone = head.some((l) => l.startsWith("deleted file mode")), before = field("rename from ");
  const path = field("rename to ") ?? field("copy to ") ?? side("+++ ") ?? side("--- ") ?? same;
  const what = gone ? "deleted" : head.some((l) => l.startsWith("new file mode")) ? "new" : before ? `was ${before}` : head.some((l) => l.startsWith("old mode")) ? "new mode" : "";
  const binary = head.some((l) => l.startsWith("Binary files ")) ? "binary" : "";
  return { kind: "file", path, gone, text: [path.replace(/[\r\n\t]/g, " "), what, binary].filter(Boolean).join(" · ") };
}

// Numbers each diff line once, so a frame only draws the rows on screen. The
// counts of a hunk say where it ends: a removed line can look like a header.
/** @returns {DiffRow[]} */
export function diffRows(lines) {
  const rows = [];
  let old = 0, next = 0, oldLeft = 0, nextLeft = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], kind = line[0];
    if (kind === "-" && oldLeft > 0) { oldLeft--; rows.push({ kind, number: old++, text: untab(line.slice(1)) || " " }); continue; }
    if (kind === "+" && nextLeft > 0) { nextLeft--; rows.push({ kind, number: next++, text: untab(line.slice(1)) || " " }); continue; }
    if (kind === " " && oldLeft > 0 && nextLeft > 0) { oldLeft--; nextLeft--; rows.push({ kind, old: old++, number: next++, text: untab(line.slice(1)) || " " }); continue; }
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(line);
    if (match) {
      [old, next] = [+match[1], +match[3]];
      [oldLeft, nextLeft] = [Number(match[2] ?? 1), Number(match[4] ?? 1)];
      rows.push({ kind: "@", text: line });
    } else if (line.startsWith("diff --git ")) {
      let end = i + 1;
      while (end < lines.length && !lines[end].startsWith("@@ ") && !lines[end].startsWith("diff --git ")) end++;
      rows.push(fileRow(lines.slice(i, end)));
      i = end - 1;
    } else rows.push({ kind: "", text: line });
  }
  return rows;
}

const changed = (row) => row?.kind === "+" || row?.kind === "-";
/** The note "\ No newline at end of file", which can be in the middle of a change. */
const isNote = (row) => row?.kind === "" && row.text.startsWith("\\");

/** Old lines left and new lines right. A removed line is beside the added one that took its place. @param {DiffRow[]} rows @returns {SideRow[]} */
export function sideRows(rows) {
  const out = [];
  for (let i = 0; i < rows.length;) {
    if (!changed(rows[i])) {
      const row = rows[i++];
      out.push(row.kind === " " ? { left: { ...row, number: row.old }, right: row } : { full: row });
      continue;
    }
    const left = [], right = [];
    for (let side = left; changed(rows[i]) || isNote(rows[i]); i++) {
      if (changed(rows[i])) side = rows[i].kind === "-" ? left : right;
      side.push(rows[i]);
    }
    for (let j = 0; j < Math.max(left.length, right.length); j++) out.push({ left: left[j], right: right[j] });
  }
  return out;
}

const inChange = (row) => changed(row) || changed(row.left) || changed(row.right);

/** Where a change ends that starts at `start`. @param {(DiffRow | SideRow)[]} rows @param {number} start */
export function changeEnd(rows, start) {
  let end = start;
  while (end < rows.length && (inChange(rows[end]) || isNote(rows[end]) || isNote(rows[end].left) || isNote(rows[end].right))) end++;
  return end;
}

/** Where each change starts: the first of the changed lines that follow each other. @param {(DiffRow | SideRow)[]} rows */
export function changeStarts(rows) {
  const starts = [];
  for (let i = 0; i < rows.length;) {
    if (!inChange(rows[i])) { i++; continue; }
    starts.push(i);
    i = changeEnd(rows, i);
  }
  return starts;
}

/** Each change: its lines with their marks, and the lines of both files where it starts. @param {DiffRow[]} rows */
export const changesOf = (rows) => changeStarts(rows).map((start) => {
  const before = rows[start - 1], [, old, next] = before.kind === " " ? [0, before.old + 1, before.number + 1] : /^@@ -(\d+)\S* \+(\d+)/.exec(before.text).map(Number);
  return { old, next, lines: rows.slice(start, changeEnd(rows, start)).map(({ kind, text }) => `${kind} ${text}`) };
});

/** What the rows need to draw: the widest text, and the characters of a line number. @param {DiffRow[]} rows */
export const measure = (rows) => ({
  longest: rows.reduce((most, row) => Math.max(most, displayColumns(row.text)), 0),
  gutterChars: Math.max(4, String(rows.reduce((most, row) => Math.max(most, row.number ?? 0), 0)).length),
});

export const gutterWidth = (chars, size) => Math.ceil(chars * charWidth(size)) + 2;

/** One row. `mark`: the change that the user went to. @param {DiffRow} row @param {Record<string, any>} t @param {number} size @param {number} gutter @param {boolean} [mark] */
export function drawRow({ kind, number, text }, t, size, gutter, mark = false) {
  const height = rowHeight(size);
  if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
  if (kind === "file") return h_flex().w_full().px(12).h(height).flex_none().items_center().bg(t.selected).font_semibold().child(div().min_w(0).truncate().child(text));
  return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(lineColor("A") + "26")).when(kind === "-", (e) => e.bg(lineColor("D") + "26"))
    .child(div().w(gutter).flex_none().text_right().text_color(mark ? t.accent : t.dim).child(number === undefined ? "" : String(number)))
    .child(div().flex_1().min_w(0).truncate().child(text));
}

/** One row with two sides. A line that is cut shows whole in its tooltip. @param {SideRow} row @param {number} i @param {Record<string, any>} t @param {number} size @param {number} gutter @param {boolean} [mark] */
export function drawSides({ full, left, right }, i, t, size, gutter, mark = false) {
  if (full) return drawRow(full, t, size, gutter);
  const columns = Math.max(displayColumns(left?.text ?? ""), displayColumns(right?.text ?? ""));
  const side = (row, name) => div().id(`${name}-${i}`).flex_1().min_w(0).h(rowHeight(size)).overflow_hidden()
    .when(columns > 60 && Boolean(row), (e) => e.tooltip(row.text.trim()))
    .when(!row, (e) => e.bg(t.raised)).when(Boolean(row), (e) => e.child(drawRow(row, t, size, gutter, mark)));
  return h_flex().w_full().h(rowHeight(size)).flex_none()
    .child(side(left, "old")).child(div().w(1).h_full().flex_none().bg(t.border)).child(side(right, "new"));
}
