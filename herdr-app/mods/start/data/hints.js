// The state hints of the branches of a repo, which can outlive a popup.
import { outlive } from "../../../shared/window/outlive.js";
import { HINT_READS } from "./git.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hints } from "../model/branches.js" */

// One bounded cache per source, keyed by the primary checkout. A read updates only its own entry, even after a timeout or
// eviction has let another one take its place.
const MAX_REPOS = 32;
const PENDING_MS = 60_000; // allows two remote URL checks and gh, each with a 15 s timeout

/** @template T @param {(primary: string) => Promise<T>} read @param {number} freshMs */
function cached(read, freshMs) {
  /** @type {Map<string, {result: Promise<T | null>, started: number, expires: number}>} */
  const cache = new Map();
  /** @param {string} primary @param {Context} cx */
  return (primary, cx) => {
    const now = Date.now();
    const kept = cache.get(primary);
    if (kept && now >= kept.started && now < kept.expires) return kept.result;
    // The next popup can wait for the read of one that closed.
    const entry = { started: now, expires: now + PENDING_MS, result: outlive(cx, () => read(primary)).catch(/** @returns {null} */ () => null).then((facts) => {
      const finished = Date.now();
      entry.expires = facts && finished < entry.expires ? finished + freshMs : 0;
      return facts;
    }) };
    cache.delete(primary);
    cache.set(primary, entry);
    if (cache.size > MAX_REPOS) cache.delete(cache.keys().next().value);
    return entry.result;
  };
}

/** @type {{[K in keyof typeof HINT_READS]: (primary: string, cx: Context) => Promise<Hints[K] | null>}} */
export const readHints = { wt: cached(HINT_READS.wt, 5_000), prs: cached(HINT_READS.prs, 60_000), prune: cached(HINT_READS.prune, 5_000) };
