// The marks that Git leaves in a file with a conflict.
/** @import { DiffRow } from "./rows.js" */

/** The first or the last mark of a conflict. */
const EDGE = /^(<{7}|>{7})( |\r?$)/;
/** A mark that Git leaves in a file with a conflict. @param {string} line */
const isMark = (line) => /^(<{7}|\|{7}|={7}|>{7})( |\r?$)/.test(line);

/** The rows of a file with a conflict, with its marks. They would look like good code. @param {DiffRow[]} rows @returns {DiffRow[]} */
export const withMarks = (rows) => rows.map((row) => row.kind === "+" && isMark(row.text) ? { ...row, mark: true } : row);

/** Where a file still has the marks of a conflict: the first line and the last one, or null. Only these count, because a line of “=” can also be below a title. @param {string} text */
export function markedLines(text) {
  const lines = text.split("\n"), first = lines.findIndex((line) => EDGE.test(line));
  return first < 0 ? null : { first: first + 1, last: lines.findLastIndex((line) => EDGE.test(line)) + 1 };
}
