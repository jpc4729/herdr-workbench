// The sets that the skills save for the window: one folder for each, below data/<kind>/ in the app home.
// A set never changes, so each one is read once. Only a read that failed runs again.
import { dataHome } from "../paths.js";
import { exists, readdir } from "fs/promises";
import { appHome, checking, readTextFile, watchFolder, window } from "herdr";

/** @import { Context, Task } from "gpui-kit" */

/** @typedef {{ tool: string, profile: string, id: string }} Owner */
/** The same ID in another account is a different session. @param {Owner | null} owner @param {Owner} session */
export const belongsTo = (owner, session) => !!owner && owner.tool === session.tool && owner.profile === session.profile && owner.id === session.id;

const SET = /^\d{13}-[0-9a-f]{16}$/; // as in workbench-sets.py
const PACE = 2000; // between two looks at the folder, and until a hidden panel stops
const READS = 4; // sets at once, each with its own file and directory listing
const MOST = 200; // as many as a save keeps
const RETRY = 5000, LONGEST = 300_000; // the first and the longest wait after a read that failed

/** Bound the saved sets and the choices that can outlive them. @template T @param {Map<string, T>} map @param {string} key @param {T} value */
export function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MOST) map.delete(map.keys().next().value);
}

/**
 * All copies of a mod share the result, so call this once in a file of the mod.
 * @template {{ id: string }} S @param {string} kind @param {(id: string, json: string, names: string[]) => S} read from set.json, "" if it cannot be read, and the names in the folder
 */
export function savedSets(kind, read) {
  let folder = "";

  /** `sets` are the newest first, and null before the first read. `failed`: the folder is there, but cannot be read. */
  const store = { version: 0, failed: false, sets: /** @type {S[] | null} */ (null) };

  /** One pane watches and loads for all visible copies. A new owner supersedes any late reads. @type {SavedSets | null} */
  let owner = null;

  /** Keep completed reads even when the pane hides before the whole list is ready. @type {Map<string, S>} */
  const known = new Map();

  /** The reads that failed, by the ID of the set, or "" for the folder. @type {Map<string, { at: number, wait: number }>} */
  const retries = new Map();

  /** Each failure doubles the wait before the next try. @param {string} id */
  function retryLater(id) {
    const wait = Math.min(2 * (retries.get(id)?.wait ?? RETRY / 2), LONGEST);
    retries.set(id, { at: Date.now() + wait, wait });
  }

  /** Whether something waits for another try, and its time has come. */
  const retryDue = () => [...retries.values()].some(({ at }) => at <= Date.now());

  /** @param {string} id @param {SavedSets} pane */
  async function open(id, pane) {
    const path = `${pane.folder}/${id}`;
    try {
      const [json, names] = await Promise.all([readTextFile(`${path}/set.json`), readdir(path)]);
      if (owner !== pane) return;
      remember(known, id, read(id, json ?? "", names));
      retries.delete(id);
    } catch {
      if (owner !== pane) return;
      const present = await exists(path).catch(() => true);
      if (owner !== pane) return;
      if (!present) {
        known.delete(id);
        return;
      }
      retryLater(id);
      if (!known.has(id)) remember(known, id, read(id, "", []));
    }
  }

  /** @param {SavedSets} pane */
  async function load(pane) {
    /** @type {string[]} */
    let ids = [], failed = false;
    try {
      const found = await readdir(pane.folder, { withFileTypes: true });
      ids = found.filter((entry) => SET.test(entry.name) && entry.isDirectory()).map(({ name }) => name).sort().reverse().slice(0, MOST);
    } catch {
      if (owner !== pane) return;
      failed = await exists(pane.folder).catch(() => true); // absent before the first save
    }
    if (owner !== pane) return;
    if (failed) retryLater("");
    else {
      const present = new Set(ids);
      for (const id of retries.keys()) if (!present.has(id)) retries.delete(id);
      for (const id of known.keys()) if (!present.has(id)) known.delete(id);
    }
    const needed = ids.filter(id => !known.has(id) || retries.get(id)?.at <= Date.now());
    for (let i = 0; i < needed.length; i += READS) {
      if (owner !== pane || !pane.shown()) return;
      await Promise.all(needed.slice(i, i + READS).map(id => open(id, pane)));
    }
    if (owner !== pane || !pane.shown()) return;
    const sets = ids.map(id => known.get(id)).filter(Boolean);
    if (store.sets && failed === store.failed && sets.length === store.sets.length && sets.every((set, i) => set === store.sets[i])) return;
    Object.assign(store, { version: store.version + 1, failed, sets });
  }

  /** The sets for one copy of the mod, which stay fresh while its panel shows. */
  class SavedSets {
    /** @param {() => boolean} visible whether the user can see this copy */
    constructor(visible) {
      this.visible = visible;
      this.folder = `${dataHome(appHome())}/data/${kind}`;
      if (folder !== this.folder) {
        folder = this.folder;
        owner?.watch?.cancel();
        owner = null;
        known.clear();
        retries.clear();
        Object.assign(store, { version: 0, failed: false, sets: null });
      }
      this.pending = false;
      this.closed = false;
      this.drawn = 0;
      /** @type {Task | null} */
      this.task = null;
      /** @type {import("herdr").FolderWatch | null} */
      this.watch = null;
    }

    shown() {
      return !this.closed && this.folder === folder && window()?.visible !== false && this.visible();
    }

    close() {
      this.closed = true;
      if (owner === this) owner = null;
      this.watch?.cancel();
      this.task?.cancel();
    }

    /** Call in `render`, which runs again when the panel or the window shows. @param {Context} cx */
    now(cx) {
      this.drawn = store.version;
      if (!checking() && !this.pending && (!this.task || this.task.is_done()) && this.shown()) {
        this.pending = true;
        cx.timer.after(0, cx => {
          this.pending = false;
          if (this.shown()) this.task = cx.spawn(cx => this.follow(cx));
        });
      }
      return store;
    }

    /** @param {Context} cx */
    async follow(cx) {
      while (this.shown()) {
        // A task belongs to its own view. If that view closes, its promise may never settle.
        if (owner && owner !== this && !owner.task?.is_done() && owner.shown()) {
          if (this.drawn !== store.version) cx.notify();
          await cx.sleep(PACE);
          continue;
        }
        owner?.watch?.cancel();
        owner = this;
        let changed = false;
        const end = () => { changed = true; }; // or there is no folder to watch yet
        const watch = this.watch = watchFolder(this.folder); // before the read, so that no save falls between them
        watch.then(end, end);
        try {
          await load(this);
          if (owner !== this || !this.shown()) continue;
          if (this.drawn !== store.version) cx.notify();
          do await cx.sleep(PACE); while (owner === this && !changed && !retryDue() && this.shown());
        } finally {
          if (owner === this) owner = null;
          watch.cancel();
          this.watch = null;
        }
      }
    }
  }
  return SavedSets;
}
