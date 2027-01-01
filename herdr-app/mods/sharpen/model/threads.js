// The threads of the history and their texts. A thread is a prompt that the user can go on with.

/** @import { Entry } from "../../../shared/sharpen/model.js" */
/** `turns` has no failed run that the user tried again. `results`: how many it has. @typedef {{ id: string, title: string, all: Entry[], turns: Entry[], last: Entry, results: number }} Thread */

/** As in the helper, which refuses a longer one. */
export const PROMPT_CHARACTERS = 50_000;

/** @param {Entry} entry */
export const isLive = ({ state }) => state === "queued" || state === "running";

/** The stops of a thread in the list: its row, and its field. @param {string} id */
export const rowOf = (id) => `row-${id}`, fieldOf = (/** @type {string} */ id) => `field-${id}`;

/** The start of a text, on one line. @param {string} text @param {number} most */
export function startOf(text, most) {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > most ? `${line.slice(0, most).trimEnd()}…` : line;
}

/** An entry in a few words: the title that the model gave, else the first words of the result or of the rough prompt. @param {Entry} entry */
function titleOf({ title, result, prompt }) {
  if (title) return title;
  const words = (result?.trim() || prompt).replace(/^[#>*\s-]+/, "").split(/\s+/), few = words.slice(0, 7).join(" ");
  return startOf(words.length > 7 ? `${few}…` : few, 60);
}

/** The threads, the last used one first, each with its entries in their order. @param {Entry[]} entries @returns {Thread[]} */
export function threadsOf(entries) {
  /** @type {Map<string, Entry[]>} */
  const found = new Map();
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const id = entry.thread ?? entry.id, all = found.get(id);
    if (all) all.push(entry);
    else found.set(id, [entry]);
  }
  return [...found].map(([id, all]) => {
    const done = all.filter(({ state }) => state === "done");
    return {
      id, all, title: titleOf(done[0] ?? all[0]), results: done.length, last: all.at(-1),
      turns: all.filter(({ state, prompt }, i) => state !== "failed" || all[i + 1]?.prompt !== prompt),
    };
  }).sort((a, b) => b.last.at - a.last.at);
}

/** Markdown that shows exactly this text. Only Markdown can be selected with the mouse, and a code block has a frame. @param {string} text */
export const exactly = (text) => text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "").split("\n").map((line) => line
  .replace(/[!-/:-@[-`{-~]/g, "\\$&")
  .replace(/^\s+|\s+$/g, (spaces) => [...spaces].map((space) => `&#${space.codePointAt(0)};`).join(""))).join("\\\n");
