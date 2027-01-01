// What Git's status of a file means, as one letter.

/** Conflicted, modified, added, untracked or deleted. @typedef {"!" | "M" | "A" | "U" | "D"} Letter */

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
