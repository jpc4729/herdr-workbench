// Places in a text, and what differs between two texts. No UI and no herdr import.

/** Whether `at` is inside a CRLF or a surrogate pair. @param {string} text @param {number} at */
const splitsPair = (text, at) => /^(\r\n|[\uD800-\uDBFF][\uDC00-\uDFFF])$/.test(text.slice(at - 1, at + 1));

/** The nearest place in the text that is not inside a pair. @param {string} text @param {number} at */
export function nearest(text, at) {
  const near = Math.min(Math.max(at, 0), text.length);
  return splitsPair(text, near) ? near - 1 : near;
}

/** Where a line and column start, or the last place before them. Both count from 1. @param {string} text @param {number} line @param {number} column */
export function offsetOf(text, line, column) {
  let start = 0;
  for (let n = 1; n < line; n++) {
    const end = text.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  const end = text.indexOf("\n", start);
  return nearest(text, Math.min(start + Math.max(column, 1) - 1, end < 0 ? text.length : end));
}

/**
 * The part of `old` to replace, from `from` to `to`, and what `text` has there. `moved` gives the new place of the cursor.
 * @param {string} old @param {string} text
 */
export function difference(old, text) {
  const shorter = Math.min(old.length, text.length);
  let start = 0, end = 0;
  while (start < shorter && old[start] === text[start]) start++;
  while (end < shorter - start && old.at(-1 - end) === text.at(-1 - end)) end++;
  if (splitsPair(old, start)) start--;
  if (splitsPair(old, old.length - end)) end--;
  const from = start, to = old.length - end, part = text.slice(from, text.length - end);
  // Two changes at once make one range, and the cursor can be between them.
  const moved = (/** @type {number} */ at) => {
    if (at > from && at >= to) return at + text.length - old.length;
    const near = Math.min(at, from + part.length);
    return near > from && splitsPair(text, near) ? near - 1 : near;
  };
  return { from, to, part, moved };
}

/** Whether each line ends in CRLF. @param {string | null} text */
export const isCrlf = (text) => Boolean(text?.includes("\r\n")) && !/(^|[^\r])\n/.test(text);
