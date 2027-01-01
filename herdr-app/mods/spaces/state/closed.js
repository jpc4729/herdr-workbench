// The recently closed sessions, which all parts share.
import { setShared, shared } from "herdr";
import { CLOSED_KEY } from "../../../shared/sessions/search/model.js";
import { addClosed, historyKey, keptClosed } from "../model/closed.js";

/** @import { Closed } from "../model/closed.js" */

// The recently closed sessions, as keptClosed and addClosed keep them.
// They are shared: Herdr keeps a localStorage for each mod and its props, so the bar and the list have
// different ones. Each change starts from what the shared one holds now.
export const closedStore = (now = Date.now()) => keptClosed(shared(CLOSED_KEY), now);
/** @param {Closed[]} list */
export const saveClosed = (list) => { setShared(CLOSED_KEY, list); };

/** Adds the records that an earlier version kept in the localStorage of the list. Only the list can read them. @param {Map<string, number>} forgotten when each removed account lost its records */
export function moveClosed(forgotten) {
  const saved = localStorage.getItem(CLOSED_KEY);
  if (saved == null) return;
  const now = Date.now();
  /** @type {Closed[]} */
  let old = [];
  try { old = keptClosed(JSON.parse(saved), now).filter((r) => !(forgotten.get(r.profile) >= r.at)); } catch {}
  const list = closedStore(), known = new Set(list.map(historyKey));
  saveClosed(old.reverse().filter((r) => !known.has(historyKey(r))).reduce((all, r) => addClosed(all, r, now), list));
  localStorage.removeItem(CLOSED_KEY);
}

// Marks the stored `record` as resumed by the copy `by`
// at `at`, or drops the mark when `at` is null. A new close of the session
// writes a new record, with no mark.
/** @param {Closed} record @param {string} by @param {number} at */
export function markReopened(record, by, at) {
  const key = historyKey(record);
  saveClosed(closedStore().map((r) => {
    if (r.at !== record.at || historyKey(r) !== key) return r;
    const { reopened: _, ...rest } = r;
    return at === null ? rest : { ...rest, reopened: { by, at } };
  }));
}
