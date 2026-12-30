// What the finder looks for and how well a name fits. No UI and no herdr
// import, so that node can test it.

/** @typedef {{ mode: "go" | "text", words: string, line?: number, column?: number }} Query */
/** `hits`: the places of the matched letters. @typedef {{ score: number, hits: number[] }} Fit */
/** @typedef {{ path: string, line: number, column: number, text: string }} Found */

/** `%` starts a text search. A name can end in :12 or :12:5. @param {string} value @returns {Query} */
export function parse(value) {
  if (value.startsWith("%")) return { mode: "text", words: value.slice(1).trim() };
  const [, words, line, column] = /^(.*?)(?::(\d*)(?::(\d*))?)?$/s.exec(value.trim());
  return { mode: "go", words: words.trim(), ...(Number(line) ? { line: Number(line) } : {}), ...(Number(line) && Number(column) ? { column: Number(column) } : {}) };
}

const SEPARATOR = /[/\\_\-. ]/;

/** Whether a word begins at this letter. @param {string} text @param {number} at */
const begins = (text, at) => at === 0 || SEPARATOR.test(text[at - 1]) || (/[a-z\d]/.test(text[at - 1]) && /[A-Z]/.test(text[at]));

/** The letters of `word` in their order in `text` from `from`, as near to each other as a look from the end finds. @param {string} word @param {string} text @param {string} lower @param {number} from @returns {Fit | null} */
function letters(word, text, lower, from) {
  let at = from - 1;
  for (const letter of word) {
    at = lower.indexOf(letter, at + 1);
    if (at < 0) return null;
  }
  // Back from the last letter: this drops a first letter that stands far away.
  /** @type {number[]} */
  const hits = [];
  for (let i = word.length - 1; i >= 0; i--, at--) {
    at = lower.lastIndexOf(word[i], at);
    hits.unshift(at);
  }
  let score = 0;
  hits.forEach((hit, i) => { score += 1 + (begins(text, hit) ? 8 : 0) + (i && hits[i - 1] === hit - 1 ? 5 : 0); });
  return { score, hits };
}

/** @param {string} word @param {string} text @param {string} lower @param {number} from @returns {Fit | null} */
function whole(word, text, lower, from) {
  let best = null;
  for (let at = lower.indexOf(word, from); at >= 0; at = lower.indexOf(word, at + 1)) {
    const score = word.length * 6 + (begins(text, at) ? 20 : 0) + (at === from ? 15 : 0);
    if (!best || score > best.score) best = { score, at };
  }
  return best && { score: best.score, hits: Array.from(word, (_, i) => best.at + i) };
}

/** How well a path or a title has each word of the query. A match in the file's name counts more than one in its folders. @param {string} words @param {string} text @returns {Fit | null} */
export function fit(words, text) {
  const lower = text.toLowerCase(), name = text.lastIndexOf("/") + 1, hits = new Set();
  // Some letters change their length in lower case. Then only the places are wrong.
  let score = 0;
  for (const word of words.toLowerCase().split(/\s+/).filter(Boolean)) {
    // A word with a slash is a part of the path.
    const inName = word.includes("/") ? null : whole(word, text, lower, name) ?? letters(word, text, lower, name);
    const found = inName ? { ...inName, score: inName.score + 40 } : whole(word, text, lower, 0) ?? letters(word, text, lower, 0);
    if (!found) return null;
    score += found.score;
    for (const hit of found.hits) hits.add(hit);
  }
  return { score: score - text.length / 20, hits: [...hits].sort((a, b) => a - b) };
}

/** The best `limit` of the list. @template T @param {T[]} list @param {string} words @param {(item: T) => string} text @param {number} limit @returns {{ item: T, fit: Fit }[]} */
export function best(list, words, text, limit) {
  const found = [];
  for (const item of list) {
    const how = fit(words, text(item));
    if (how) found.push({ item, fit: how });
  }
  return found.sort((a, b) => b.fit.score - a.fit.score || text(a.item).length - text(b.item).length || (text(a.item) < text(b.item) ? -1 : 1)).slice(0, limit);
}

/** The lines of `rg --null --line-number --column --no-heading`. @param {string} out @returns {Found[]} */
export function foundLines(out) {
  const list = [];
  for (const line of out.split("\n")) {
    const end = line.indexOf("\0"), [, row, column, text] = /^(\d+):(\d+):(.*)$/s.exec(line.slice(end + 1)) ?? [];
    // A last line that was cut off, or the end of a name with a line break: rg starts each name with "./".
    if (!line.startsWith("./") || end < 0 || !row) continue;
    // rg counts bytes, the editor letters. The search is for plain text, so the panel finds the letter again.
    list.push({ path: line.slice(2, end), line: Number(row), column: Number(column), text: text.replace(/\r$/, "") });
  }
  return list;
}

/** Where the text stands in a line, as rg's smart case sees it, or -1. @param {string} line @param {string} words */
export const placeIn = (line, words) => /\p{Lu}/u.test(words) ? line.indexOf(words) : line.toLowerCase().indexOf(words.toLowerCase());
