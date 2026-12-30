// Text of the session, such as the output of a command, made safe and short for a row.

const LONG = 400; // more characters of one line are not on screen

// The codes for colors and the like, which only a terminal needs.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;
// Some of these turn the direction of the text beside them.
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** With a sign in place of each control character. @param {string} text */
export const visible = (text) => text.replace(CODES, "").replace(CONTROL, (c) => c < " " ? String.fromCharCode(0x2400 + c.charCodeAt(0)) : "\uFFFD");

/** `hidden` counts the lines that are left out. @typedef {{ lines: string[], hidden: number }} Part */

/** The first lines of a text, or with `last` the last ones. @param {string} text @param {number} most @param {boolean} [last] @returns {Part} */
export function linesOf(text, most, last) {
  const all = text.trimEnd().split(/\r?\n/), hidden = Math.max(0, all.length - most), shown = last ? all.slice(hidden) : all.slice(0, most);
  // A progress bar writes over its line, so only the last state counts.
  return { hidden, lines: shown.map((line) => visible(line.slice(line.lastIndexOf("\r") + 1).slice(0, 4 * LONG).replaceAll("\t", "    ")).slice(0, LONG)) };
}
