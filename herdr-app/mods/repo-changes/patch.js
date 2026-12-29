// One change of a file, without the others: as a patch for the index, or taken
// out of the text of the file.
import { changeEnd, changeStarts, diffRows } from "./diff.js";

/** The lines of a file's diff before its first change. @param {string} diff as Git gives it */
export function headOf(diff) {
  const lines = diff.split("\n"), first = lines.findIndex((line) => line.startsWith("@@"));
  return first < 0 ? lines : lines.slice(0, first);
}

/** The part of a file's diff that shows, from its first change on. @param {string} diff as Git gives it */
export function bodyOf(diff) {
  return diff.replace(/\n$/, "").split("\n").slice(headOf(diff).length).join("\n");
}

/**
 * The patch for one change. The other changes near it stay as they are, so
 * their lines are left out or only show the place. `back` is for a patch that
 * Git applies in reverse, to the new side.
 * @param {string} diff of one file, as Git gives it @param {number} number of the change, from 0 @param {boolean} back
 */
export function changePatch(diff, number, back) {
  const body = bodyOf(diff).split("\n"), rows = diffRows(body), start = changeStarts(rows)[number], end = changeEnd(rows, start);
  let top = start, bottom = end;
  while (rows[top].kind !== "@") top--;
  while (bottom < rows.length && rows[bottom].kind !== "@") bottom++;
  const missing = back ? "-" : "+", lines = [];
  let old = 0, next = 0, kept = true;
  for (let i = top + 1; i < bottom; i++) {
    const kind = body[i][0], own = i >= start && i < end;
    // "\ No newline at end of file" belongs to the line before it.
    if (kind === "\\") {
      if (kept) lines.push(body[i]);
      continue;
    }
    kept = own || kind !== missing;
    if (!kept) continue;
    const mark = own ? kind : " ";
    lines.push(mark + body[i].slice(1));
    if (mark !== "+") old++;
    if (mark !== "-") next++;
  }
  const [, before, after] = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(body[top]), line = back ? after : before;
  // Git's own names have the right quotes. A new mode is not part of a change.
  const head = headOf(diff).filter((text) => /^(diff --git|---|\+\+\+) /.test(text));
  return [...head, `@@ -${line},${old} +${line},${next} @@`, ...lines, ""].join("\n");
}

/**
 * The text of a file with one change taken back, or null if the diff is not of this text.
 * @param {string} text @param {string} diff of the file, with this text as its new side @param {number} number of the change, from 0
 */
export function withoutChange(text, diff, number) {
  const body = bodyOf(diff).split("\n"), rows = diffRows(body), start = changeStarts(rows)[number], end = changeEnd(rows, start);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [], old = [];
  let at = 0, from = 0, added = 0;
  for (let i = 0; i < body.length; i++) {
    const kind = body[i][0];
    if (i === start) from = at;
    if (kind === "@") {
      const [, line, count = "1"] = /^@@ \S+ \+(\d+)(?:,(\d+))?/.exec(body[i]);
      at = Number(line) - (Number(count) ? 1 : 0); // a side without lines names the line before it
    }
    if (kind === "@" || kind === "\\") continue;
    const line = body[i].slice(1) + (body[i + 1]?.[0] === "\\" ? "" : "\n"), own = i >= start && i < end;
    if (own && kind === "-") old.push(line);
    if (kind === "-") continue;
    if (lines[at++] !== line) return null;
    if (own) added++;
  }
  lines.splice(from, added, ...old);
  return lines.join("");
}
