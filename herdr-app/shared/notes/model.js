// The names of notes.

/** The tab of a note without text. */
export const NEW_NOTE = "New note";
const TITLE_LIMIT = 80;

/** The first line with text, without its `#`. @param {string} text */
export function noteTitle(text) {
  const line = /\S.*/.exec(text)?.[0] ?? "";
  return [...line.replace(/^#+/, "").replace(/\s+/g, " ").trim()].slice(0, TITLE_LIMIT).join("").trim();
}
