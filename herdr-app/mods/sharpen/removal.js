// The deletion of a thread. It goes at once, with no question, and Undo brings back the last one until the panel opens again.
import { errorMessage } from "../../shared/window/open.js";

/** @import { Context } from "gpui-kit" */
/** @import { History } from "./history.js" */
/** @import { Thread } from "./thread.js" */
/** @import { Left, Threads } from "./threads.js" */
/** `busy`: the helper deletes it or brings it back now. @typedef {{ thread: Thread, left: Left, busy: boolean }} Removed */
/** `back`: this thread shows again. @typedef {{ back: (id: string) => void, failed: (text: string, cx: Context, thread?: string | null) => void }} Panel */

export class Removal {
  /** @type {Removed | null} */
  last = null;

  /** @param {History} history @param {Threads} threads @param {Panel} panel */
  constructor(history, threads, { back, failed }) {
    this.history = history;
    this.threads = threads;
    this.back = back;
    this.failed = failed;
  }

  /** @param {Thread} thread @param {Context} cx */
  remove(thread, cx) {
    /** @type {Removed} */
    const removed = { thread, left: this.threads.take(thread.id), busy: true };
    this.last = removed;
    cx.spawn(async (cx) => {
      try {
        await this.history.remove(thread, cx);
        removed.busy = false;
        cx.notify();
      } catch (e) {
        this.show(removed);
        this.failed(`The thread was not deleted. ${errorMessage(e)}`, cx, thread.id);
      }
    });
    cx.notify();
  }

  /** @param {Context} cx */
  undo(cx) {
    const removed = this.last;
    if (!removed || removed.busy) return;
    removed.busy = true;
    cx.spawn(async (cx) => {
      try {
        await this.history.restore(removed.thread, cx);
        this.show(removed);
        cx.notify();
      } catch (e) {
        removed.busy = false;
        this.failed(`The thread is not back. ${errorMessage(e)}`, cx);
      }
    });
    cx.notify();
  }

  /** @param {Removed} removed */
  show(removed) {
    if (this.last === removed) this.last = null;
    if (this.history.closed) return;
    const { thread: { id }, left } = removed;
    this.threads.show(id);
    this.threads.put(id, left);
    this.back(id);
  }
}
