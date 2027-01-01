// The runs as the panel shows them: the history of the helper, and with it what this panel sends, stops and deletes now.
import { checking, shared } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { CHANGED } from "../../../shared/sharpen/model.js";
import { helper, saveEntry } from "../../../shared/sharpen/programs.js";
import { isLive, threadsOf } from "../model/threads.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice, Entry, Reads } from "../../../shared/sharpen/model.js" */
/** @import { Thread } from "../model/threads.js" */
/** @typedef {Choice & Required<Reads> & { state: "queued", prompt: string, thread: string | null }} Request */
/** `error`: it could not start. @typedef {{ saved: boolean, error?: unknown }} Start */

const PAUSE = 1000; // ms, before the next look at a run that could not say how it stands

export class History {
  /** @type {Entry[]} */
  entries = [];
  /** Requests that the history does not have yet, and those that could not start. @type {Map<string, Entry>} */
  sent = new Map();
  /** The runs that the user stopped. @type {Set<string>} */
  stopping = new Set();
  /** The new runs whose command has not returned. @type {Map<string, Promise<unknown>>} */
  starting = new Map();
  /** The runs whose end a program waits for. @type {Set<string>} */
  followed = new Set();
  /** The entries that the helper deletes now. @type {Set<string>} */
  hidden = new Set();
  /** Why the last read failed, or "". */
  error = "";
  asked = 0; // the last read that began
  loaded = 0; // the newest one that shows
  stale = true; // the next frame reads it
  typed = shared(CHANGED); // the last run of “Sharpen what I typed” that this read
  /** The entries of the threads that `threads` made last. @type {Entry[]} */
  from = [];
  /** @type {Thread[]} */
  made = [];

  /** @param {() => void} settle runs after each read, before the panel draws it */
  constructor(settle) {
    this.settle = settle;
  }

  get all() {
    return [...this.entries, ...this.sent.values()];
  }

  /** Each frame asks for them, so they are made again only for other entries. */
  threads() {
    const { from } = this, shown = this.all.filter(({ id }) => !this.hidden.has(id));
    if (shown.length !== from.length || shown.some((entry, i) => entry !== from[i])) {
      this.from = shown;
      this.made = threadsOf(shown);
    }
    return this.made;
  }

  /** @param {string} id */
  thread(id) {
    return this.threads().find((thread) => thread.id === id);
  }

  /** @returns {Promise<boolean>} whether something changed */
  async load() {
    const asked = ++this.asked;
    const { entries, error } = await helper("list").catch((error) => ({ error }));
    if (asked < this.loaded) return false; // a newer list came first
    if (error) throw error;
    const first = !this.loaded, old = JSON.stringify([this.all, this.error]);
    this.loaded = asked;
    this.error = "";
    this.entries = entries;
    for (const entry of this.entries) {
      this.sent.delete(entry.id);
      if (!isLive(entry)) this.stopping.delete(entry.id);
    }
    this.settle();
    return first || JSON.stringify([this.all, this.error]) !== old;
  }

  /** Read it for the screen, which says why if that fails, and again at the end of each run. @param {Context} cx */
  async read(cx) {
    let changed = true;
    try { changed = await this.load(); }
    catch (e) { this.error = errorMessage(e); }
    if (changed) cx.notify();
    if (!this.error) for (const entry of this.entries) if (isLive(entry)) this.follow(entry.id, cx);
  }

  /** Read it in the next frame. Herdr draws no hidden panel, so that one reads nothing. @param {Context} cx */
  refresh(cx) {
    this.stale = true;
    cx.notify();
  }

  /** Call it in `render`. It also reads after a run of “Sharpen what I typed”. @param {Context} cx */
  now(cx) {
    const typed = shared(CHANGED);
    if (checking() || !this.stale && typed === this.typed) return;
    this.stale = false;
    this.typed = typed;
    cx.spawn((cx) => this.read(cx));
  }

  /** One program waits for the end of a run. @param {string} id @param {Context} cx */
  follow(id, cx) {
    if (this.followed.has(id)) return;
    this.followed.add(id);
    cx.spawn(async (cx) => {
      // A run that still has to start does not wait, and a wait that fails says nothing.
      if (await helper("wait", id).then(isLive, () => true)) await cx.sleep(PAUSE);
      this.followed.delete(id);
      this.refresh(cx);
    });
  }

  /** Shows a request before the helper has it. @param {Entry} entry */
  add(entry) {
    this.sent.set(entry.id, entry);
  }

  /** The request shows no more, because its text is in a field again or in a new request. @param {string} id */
  drop(id) {
    this.sent.delete(id);
  }

  /** @param {string} id @param {string} error @param {boolean} unsaved @returns {boolean} false if the history has it already */
  fail(id, error, unsaved) {
    const entry = this.sent.get(id);
    if (entry) this.sent.set(id, { ...entry, state: "failed", unsaved, error });
    return Boolean(entry);
  }

  /** Save the request and start its run. `check` throws if it must not go. @param {string} id @param {Request} request @param {() => Promise<void>} check @returns {Promise<Start>} */
  async start(id, request, check) {
    /** @type {() => void} */
    let started, saved = false;
    this.starting.set(id, new Promise((resolve) => { started = () => resolve(undefined); }));
    try {
      await check();
      if (!this.loaded) await this.load(); // sharpen.py makes and checks the folder
      await saveEntry(id, request);
      saved = true;
      await helper("run", id);
      return { saved };
    } catch (error) {
      return { saved, error };
    } finally {
      this.starting.delete(id);
      started();
    }
  }

  /** @param {string} id */
  async stop(id) {
    this.stopping.add(id);
    try {
      await this.starting.get(id); // there is nothing to stop before that
      await helper("stop", id);
    } catch (e) {
      this.stopping.delete(id);
      throw e;
    }
  }

  /** Delete the entries that the thread has now. If this fails, it shows again. @param {Thread} thread @param {Context} cx */
  async remove({ all }, cx) {
    const ids = all.map(({ id }) => id), saved = all.filter(({ unsaved }) => !unsaved).map(({ id }) => id);
    for (const id of ids) this.hidden.add(id);
    try {
      if (saved.length) await helper("clear", ...saved);
      for (const id of ids) this.sent.delete(id);
      this.entries = this.entries.filter(({ id }) => !ids.includes(id));
      await this.read(cx); // so that no older read brings them back
    } finally {
      for (const id of ids) this.hidden.delete(id);
    }
  }

  /** Save the entries of a deleted thread again. A second try saves only those that the first one could not. @param {Thread} thread @param {Context} cx */
  async restore({ all }, cx) {
    const back = new Set(this.entries.map(({ id }) => id));
    for (const entry of all) if (entry.unsaved) this.sent.set(entry.id, entry);
    const writes = await Promise.allSettled(all.filter(({ id, unsaved }) => !unsaved && !back.has(id)).map((entry) => saveEntry(entry.id, entry)));
    await this.read(cx);
    const failed = writes.find((write) => write.status === "rejected");
    if (failed) throw failed.reason;
  }
}
