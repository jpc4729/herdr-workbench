// The runs of Sharpen. workbench-sharpen.py owns the history and starts each run, so a run goes on when this panel or the app closes. The text goes there
// in a file that this module creates, never in an argument.
import { appHome, writeTextFile } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { workbenchRoot } from "../../../shared/paths.js";
import { helper } from "../../../shared/sharpen/source.js";
import { isLive, threadsOf } from "./thread.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choice, Entry } from "../../../shared/sharpen/model.js" */
/** @import { Reads } from "../../../shared/sharpen/source.js" */
/** @import { Thread } from "./thread.js" */
/** @typedef {Choice & Required<Reads> & { state: "queued", prompt: string, thread: string | null }} Request */
/** `error`: it could not start. @typedef {{ saved: boolean, error?: unknown }} Start */

const POLL = 1000;

export class History {
  /** @type {Entry[]} */
  entries = [];
  /** Requests that the history does not have yet, and those that could not start. @type {Map<string, Entry>} */
  sent = new Map();
  /** The runs that end now. @type {Set<string>} */
  stopping = new Set();
  /** The new runs whose command has not returned. @type {Map<string, Promise<unknown>>} */
  starting = new Map();
  /** The entries that the helper deletes now. @type {Set<string>} */
  hidden = new Set();
  /** Why the last read failed, or "". */
  unread = "";
  folder = "";
  asked = 0; // the last read that began
  loaded = 0; // the newest one that shows
  polling = false;
  closed = false; // the panel

  /** @param {() => void} settle runs after each read, before the panel draws it */
  constructor(settle) {
    this.settle = settle;
  }

  get all() {
    return [...this.entries, ...this.sent.values()];
  }

  threads() {
    return threadsOf(this.all.filter(({ id }) => !this.hidden.has(id)));
  }

  /** @param {string} id */
  thread(id) {
    return this.threads().find((thread) => thread.id === id);
  }

  /** @returns {Promise<boolean>} whether something changed */
  async load() {
    const asked = ++this.asked;
    const { folder, entries } = JSON.parse(await helper("list"));
    if (folder !== `${workbenchRoot(appHome())}/state/workbench/sharpen`) throw Error("Unexpected Sharpen history folder.");
    // A pending submission still needs its destination if the panel closes during this read.
    this.folder = folder;
    if (this.closed || asked < this.loaded) return false; // a newer list came first
    const first = !this.loaded, old = JSON.stringify([this.all, this.unread]);
    this.loaded = asked;
    this.unread = "";
    this.entries = entries;
    for (const { id } of this.entries) this.sent.delete(id);
    for (const id of this.stopping) if (!this.sent.has(id) && !this.entries.some((e) => e.id === id && isLive(e))) this.stopping.delete(id);
    this.settle();
    return first || JSON.stringify([this.all, this.unread]) !== old;
  }

  /** Read it for the screen, which says why if that fails. @param {Context} cx */
  async read(cx) {
    try { if (await this.load()) cx.notify(); }
    catch (e) {
      this.unread = errorMessage(e);
      cx.notify();
    }
  }

  /** Read it each second, but only during a run, whose time shows too. @param {Context} cx */
  poll(cx) {
    if (this.polling || !this.entries.some(isLive)) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      while (!this.closed && !this.unread && this.entries.some(isLive)) {
        await cx.sleep(POLL);
        if (this.closed) break;
        await this.read(cx);
        cx.notify();
      }
      this.polling = false;
    });
  }

  /** Save the request and start its run. `check` throws if it must not go. @param {string} id @param {Request} request @param {() => Promise<void>} check @returns {Promise<Start>} */
  async start(id, request, check) {
    /** @type {() => void} */
    let started, saved = false;
    this.starting.set(id, new Promise((resolve) => { started = () => resolve(undefined); }));
    try {
      await check();
      if (!this.folder) await this.load();
      await this.save(id, request);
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

  /** @param {string} id @param {Request | Entry} entry */
  save(id, entry) {
    return writeTextFile(`${this.folder}/${id}.json`, JSON.stringify(entry), null);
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
    const writes = await Promise.allSettled(all.filter(({ id, unsaved }) => !unsaved && !back.has(id)).map((entry) => this.save(entry.id, entry)));
    await this.read(cx);
    const failed = writes.find((write) => write.status === "rejected");
    if (failed) throw failed.reason;
  }
}
