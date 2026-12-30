// The sets that the skills save for the window: one folder for each, below data/<kind>/ in the app home.
// A set never changes, so each one is read once. Only a read that failed runs again.
import { exists, readdir } from "fs/promises";
import { appHome, checking, readTextFile, watchFolder, window } from "herdr";

/** @import { Context, Task } from "gpui-kit" */

const SET = /^\d{13}-[0-9a-f]{16}$/; // as in workbench-sets.py
const PACE = 2000; // between two looks at the folder, and until a hidden panel stops
const MOST = 200; // as many as a save keeps
const RETRY = 5000, LONGEST = 300_000; // the first and the longest wait after a read that failed

/**
 * All copies of a mod share the result, so call this once in a file of the mod.
 * @template {{ id: string }} S @param {string} kind @param {(id: string, json: string, names: string[]) => S} read from set.json, "" if it cannot be read, and the names in the folder
 */
export function savedSets(kind, read) {
  const folder = () => `${appHome()}/data/${kind}`;

  /** `sets` are the newest first, and null before the first read. `failed`: the folder is there, but cannot be read. */
  const store = { version: 0, failed: false, sets: /** @type {S[] | null} */ (null) };

  /** The reads that failed, by the ID of the set, or "" for the folder. @type {Map<string, { at: number, wait: number }>} */
  const retries = new Map();

  /** Each failure doubles the wait before the next try. @param {string} id */
  function retryLater(id) {
    const wait = Math.min(2 * (retries.get(id)?.wait ?? RETRY / 2), LONGEST);
    retries.set(id, { at: Date.now() + wait, wait });
  }

  /** Whether something waits for another try, and its time has come. */
  const retryDue = () => [...retries.values()].some(({ at }) => at <= Date.now());

  /** @param {string} id @param {S | undefined} known @returns {Promise<S | null>} null if a newer save has removed it */
  async function open(id, known) {
    if (known && !(retries.get(id)?.at <= Date.now())) return known;
    const path = `${folder()}/${id}`;
    try {
      const [json, names] = await Promise.all([readTextFile(`${path}/set.json`), readdir(path)]);
      retries.delete(id);
      return read(id, json ?? "", names);
    } catch {
      if (!await exists(path).catch(() => true)) return null;
      retryLater(id);
      return known ?? read(id, "", []);
    }
  }

  async function load() {
    /** @type {string[]} */
    let ids = [], failed = false;
    try {
      const found = await readdir(folder(), { withFileTypes: true });
      ids = found.filter((entry) => SET.test(entry.name) && entry.isDirectory()).map(({ name }) => name).sort().reverse().slice(0, MOST);
    } catch { failed = await exists(folder()).catch(() => true); } // it is absent before the first save. Herdr lets a mod read nothing outside the user's home
    if (failed) retryLater("");
    else for (const id of retries.keys()) if (!ids.includes(id)) retries.delete(id);
    const known = new Map(store.sets?.map((set) => [set.id, set]));
    const sets = (await Promise.all(ids.map((id) => open(id, known.get(id))))).filter((set) => set !== null);
    if (store.sets && failed === store.failed && sets.length === store.sets.length && sets.every((set, i) => set === store.sets[i])) return;
    Object.assign(store, { version: store.version + 1, failed, sets });
  }

  /** The sets for one copy of the mod, which stay fresh while its panel shows. */
  return class SavedSets {
    /** @param {() => boolean} visible whether the user can see this copy */
    constructor(visible) {
      this.visible = visible;
      this.drawn = 0;
      /** @type {Task | null} */
      this.task = null;
    }

    shown() {
      return window()?.visible !== false && this.visible();
    }

    /** Call in `render`, which runs again when the panel or the window shows. @param {Context} cx */
    now(cx) {
      this.drawn = store.version;
      if (!checking() && (!this.task || this.task.is_done()) && this.shown()) this.task = cx.spawn((cx) => this.follow(cx));
      return store;
    }

    /** @param {Context} cx */
    async follow(cx) {
      while (this.shown()) {
        let changed = false;
        const end = () => { changed = true; }; // or there is no folder to watch yet
        const watch = watchFolder(folder()); // before the read, so that no save falls between them
        watch.then(end, end);
        try {
          await load();
          if (this.drawn !== store.version) cx.notify();
          do await cx.sleep(PACE); while (!changed && !retryDue() && this.shown());
        } finally { watch.cancel(); }
      }
    }
  }
}
