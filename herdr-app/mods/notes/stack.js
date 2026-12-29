// The one stack of stickies in localStorage. The list holds the order. Each card
// has its own key, so that typing in one never writes the others.

/** @typedef {{ id: string, text: string, color: number }} Sticky */
/** `raw` is the list as stored, to see changes of another window. `copied` has the cards of a store before 0.1.0, and an older Workbench refuses a list without it. @typedef {{ raw: string | null, items: Map<string, Sticky>, copied: string[] }} Stack */

const LIST = "stack";
export const COLOR_COUNT = 4;
/** @param {string} id */
export const cardKey = (id) => `card:${id}`;
export const storedList = () => localStorage.getItem(LIST) ?? null; // a missing key can be undefined

// An error of JSON.parse can quote the text, so it never leaves this function.
/** @param {string} text */
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("The saved data is damaged");
  }
}

/** @param {unknown} value */
const isColor = (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) < COLOR_COUNT;

/** @param {string} id @returns {Sticky | undefined} */
export function readCard(id) {
  const saved = localStorage.getItem(cardKey(id));
  if (saved == null) return undefined;
  const card = parse(saved);
  if (!card || card.id !== id || typeof card.text !== "string" || !isColor(card.color)) throw Error("Invalid sticky data");
  return card;
}

/** @param {unknown} value */
const strings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string") && new Set(value).size === value.length;

/** @returns {Stack} */
export function readStack() {
  const raw = storedList();
  const list = raw === null ? { cards: [], copied: [] } : parse(raw);
  if (!strings(list?.cards) || !strings(list.copied)) throw Error("Invalid sticky list");
  const items = new Map();
  for (const id of list.cards) {
    const card = readCard(id);
    if (card) items.set(id, card);
  }
  return { raw, items, copied: list.copied };
}

/** @param {Stack} stack */
export function writeList(stack) {
  const raw = JSON.stringify({ cards: [...stack.items.keys()], copied: stack.copied });
  localStorage.setItem(LIST, raw);
  stack.raw = raw;
}

// The card comes first: a list never names a card that is not there. When the
// store is full, no part of the new card stays.
/** @param {Stack} stack @param {Sticky} card that the list in storage does not have yet */
export function addCard(stack, card) {
  try {
    localStorage.setItem(cardKey(card.id), JSON.stringify(card));
    writeList(stack);
  } catch (e) {
    localStorage.removeItem(cardKey(card.id));
    throw e;
  }
}
