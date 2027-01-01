// Keeps a file's unsaved edits in localStorage. Herdr takes up to 1 MiB of
// JSON per value and 8 MiB per store, so a text goes in as parts. The head
// names the parts in use and changes last: a crash or a full store halfway
// leaves the earlier draft whole. Two editors can have the same file, as in
// two windows, and each keeps its own draft: the names of the second one have
// a number. A later tab opens the first, and then the next.
import { errorMessage } from "../../../shared/errors.js";
import { newId } from "../../../shared/window/files/editors.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** `base` is the text on disk that the edits are based on. @typedef {{ base: string, text: string }} Draft */
/** The number of a write and how many parts it has. @typedef {[number, number]} Slot */
/** `revision` is another one at each write, also if the numbers of the parts start again. @typedef {{ base?: Slot, text?: Slot, revision?: string }} Head */

const HEAD = "draft";
// A character takes at most 6 bytes of JSON.
const PART = 128 * 1024;

/** @param {string} name @param {Slot} [slot] */
const keys = (name, [id, count] = [0, 0]) => Array.from({ length: count }, (_, i) => `${name}:${id}:${i}`);

/** The head as it is in the store, or null. @param {string} place */
const headText = (place) => localStorage.getItem(HEAD + place) ?? null; // a missing key can be undefined

/** @param {string} place @returns {Head | null} */
const readHead = (place) => JSON.parse(headText(place));

const allKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));

/** The places that have a draft, the first one first: "" and then numbers. */
const places = () => allKeys().filter((key) => /^draft\d*$/.test(key)).map((key) => key.slice(HEAD.length)).sort((a, b) => Number(a) - Number(b));

/** The keys of the parts that a head names. @param {string} place @param {Head | null} head */
const partsOf = (place, head) => [...keys(`base${place}`, head?.base), ...keys(`text${place}`, head?.text)];

/** @param {string} text */
function split(text) {
  const parts = [];
  for (let start = 0; start < text.length;) {
    let end = start + PART;
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // keep a surrogate pair whole
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

/** @param {string} name @param {string} text @param {Slot} [old] @returns {Slot} */
function put(name, text, old) {
  const parts = split(text);
  /** @type {Slot} */
  const slot = [(old?.[0] ?? 0) + 1, parts.length];
  keys(name, slot).forEach((key, i) => localStorage.setItem(key, parts[i]));
  return slot;
}

// Removes the parts that no head names.
function tidy() {
  const used = new Set(places().flatMap((place) => [HEAD + place, ...partsOf(place, readHead(place))]));
  for (const key of allKeys()) if (!used.has(key)) localStorage.removeItem(key);
}

/** @param {string} place @returns {Draft | null} */
function readDraft(place) {
  const head = readHead(place);
  if (!head) return null;
  /** @param {string} name @param {Slot} [slot] */
  const join = (name, slot) => keys(name, slot).map((key) => localStorage.getItem(key)).join("");
  return { base: join(`base${place}`, head.base), text: join(`text${place}`, head.text) };
}

/** `stored` is the draft that is there now. Its base mostly stays, so it is not written again. @param {string} place @param {Draft} draft @param {Draft | null} stored */
function writeDraft(place, { base, text }, stored) {
  const head = readHead(place);
  try {
    const next = {
      base: head && stored?.base === base ? head.base : put(`base${place}`, base, head?.base),
      text: put(`text${place}`, text, head?.text),
      revision: newId(),
    };
    localStorage.setItem(HEAD + place, JSON.stringify(next));
  } finally {
    tidy();
  }
}

/** @param {unknown} error */
export const storageError = (error) => errorMessage(error) || "Storage failed";

// Quitting Herdr ends the app before the tab can store text, so keep this short.
const DELAY = 100;

/** The draft of the file in a tab. */
export class Drafts {
  /** What is in the store, or null if nobody knows. @type {Draft | null} */
  stored = null;
  waits = false;
  error = "";
  /** Where this editor keeps its draft. */
  place = "";
  /** The head that it read or wrote last there. Another one is of another editor. @type {string | null} */
  seen = null;

  /** The draft of an earlier edit, or null. */
  read() {
    this.place = places()[0] ?? "";
    this.seen = headText(this.place);
    return this.stored = readDraft(this.place);
  }

  /** Whether the store has the edits of another editor. */
  others() {
    return places().some((place) => place !== this.place || headText(place) !== this.seen);
  }

  /** @param {Draft} draft */
  keep(draft) {
    for (let head = headText(this.place); head !== null && head !== this.seen; head = headText(this.place)) {
      this.place = String(Number(this.place || 1) + 1);
      this.seen = this.stored = null;
    }
    writeDraft(this.place, draft, this.stored);
    this.seen = headText(this.place);
    this.stored = draft;
  }

  /** `current` gives the edits when their time comes, or null if there are none any more. @param {Draft} draft @param {() => Draft | null} current @param {(cx: AsyncContext) => void} done @param {Context} cx */
  keepSoon({ base, text }, current, done, cx) {
    if (this.waits || (this.stored?.text === text && this.stored.base === base && headText(this.place) === this.seen)) return;
    this.waits = true;
    cx.timer.after(DELAY, (cx) => { cx.spawn((cx) => this.keepNow(current, done, cx)); });
  }

  /** @param {() => Draft | null} current @param {(cx: AsyncContext) => void} done @param {AsyncContext} cx */
  async keepNow(current, done, cx) {
    this.waits = false;
    const draft = current();
    if (!draft) return;
    let error = "";
    try {
      this.keep(draft);
      await localStorage.flush();
    } catch (e) {
      this.stored = null; // the next poll tries again
      error = storageError(e);
    }
    this.error = error;
    done(cx);
  }

  /** @param {Context} cx */
  drop(cx) {
    this.error = "";
    if (this.seen === null) return; // `stored` is also null after a failed write
    if (headText(this.place) === this.seen) {
      localStorage.removeItem(HEAD + this.place);
      tidy();
    }
    this.seen = this.stored = null;
    // Without a flush, a crash would bring back a draft that was saved. If it
    // fails, that is still the only harm.
    cx.spawn(() => localStorage.flush().catch(() => {}));
  }
}
