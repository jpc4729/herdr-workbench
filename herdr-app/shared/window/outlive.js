// Work that goes on when the dialog or popup that started it closes. Herdr ends all that a closed copy of a mod waits for,
// also in a task with `owner: null`. So the bar of Spaces, which always shows, starts the work, and waits for it.
import { run } from "herdr";

/** @import { Context } from "gpui-kit" */

const TAKEN = 1000; // in ms

/** What the bar starts next. All mods share one VM. @type {Set<() => void>} */
const waiting = (/** @type {any} */ (globalThis))[Symbol.for("workbench.outlive.v1")] ??= new Set();

/**
 * What `work` gives. The caller goes on after it too, until its first use of `cx`, which Herdr refuses after the close. So
 * first tell the user how it ended. @template T @param {Context} cx @param {() => Promise<T>} work @returns {Promise<T>}
 */
export const outlive = (cx, work) => new Promise((done, failed) => {
  const start = () => { if (waiting.delete(start)) work().then(done, failed); };
  waiting.add(start);
  run("workbench-spaces.outlive");
  cx.timer.after(TAKEN, start); // in a layout without Spaces, the work ends with the dialog
});

/** For the bar. */
export const startWaiting = () => { for (const start of waiting) start(); };
