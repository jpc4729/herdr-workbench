// The room that a text needs, for a view that must choose its words or places before Herdr draws them.

/** The width of a character in em, a little more than usual. @param {string} char */
const emOf = (char) => char > "~" ? char < "\u1100" ? 0.66 : 1.1 : /[ !'(),.:;I[\]fijlrt|]/.test(char) ? 0.36 : /[MW@mw%]/.test(char) ? 0.92 : /[A-Z0-9]/.test(char) ? 0.68 : 0.58;
/** @type {Map<string, number>} */
const ems = new Map();
/** A mod cannot measure text, so this is a guess. @param {string} text @param {number} size */
export function widthOf(text, size) {
  if (!size) return 0;
  let width = 0;
  for (const char of text) {
    let em = ems.get(char);
    if (em === undefined) ems.set(char, em = emOf(char));
    width += em;
  }
  return Math.ceil(width * size) + 2;
}
