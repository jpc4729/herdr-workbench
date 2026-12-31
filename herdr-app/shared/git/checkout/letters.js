// What Git's status of a file means, as one letter.
import { settings } from "herdr";

/** @import { Color } from "gpui-kit" */
/** Conflicted, modified, added, untracked or deleted. @typedef {"!" | "M" | "A" | "U" | "D"} Letter */

/** The colors of VS Code's Dark 2026 and Light 2026 themes. @type {Record<"dark" | "light", Record<Letter, Color>>} */
export const LETTER_COLORS = {
  dark: { M: "#e5ba7d", A: "#73c991", U: "#73c991", D: "#f48771", "!": "#f48771" },
  light: { M: "#667309", A: "#587c0c", U: "#587c0c", D: "#ad0707", "!": "#ad0707" },
};

/** The color of a letter, and of added or deleted lines and their counts. @param {Letter} letter */
export const letterColor = (letter) => LETTER_COLORS[settings().dark ? "dark" : "light"][letter];

/** For a tooltip and a screen reader. @type {Record<Letter, string>} */
export const LETTER_WORDS = { M: "Modified", A: "Added", U: "Untracked", D: "Deleted", "!": "Conflicted" };

const CONFLICTS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

// As in VS Code, a change after `git add` counts, not the one before it.
/** @param {string} xy The two status letters: the index, then the folder @returns {Letter} */
export function gitLetter(xy) {
  if (xy === "??") return "U";
  if (CONFLICTS.has(xy)) return "!";
  const last = xy[1] === " " ? xy[0] : xy[1];
  return last === "A" || last === "D" ? last : "M"; // " A" is from git add --intent-to-add
}

/** What is staged and what is not, each with its letter, or null for no change. A conflict is never staged. @param {string} xy @returns {{ staged: Letter | null, changes: Letter | null }} */
export function splitStatus(xy) {
  if (xy === "??" || CONFLICTS.has(xy)) return { staged: null, changes: gitLetter(xy) };
  return { staged: xy[0] === " " ? null : gitLetter(`${xy[0]} `), changes: xy[1] === " " ? null : gitLetter(` ${xy[1]}`) };
}
