// Keeps the list of the files that show in all spaces right while their tabs come, go and get names. A file leaves the list when
// the person closes its tab, also with a key of Herdr. It stays when its whole space closes, or when its machine goes offline.
import { panes, setShared, shared, spaces } from "herdr";
import { PINNED } from "../../shared/sessions/close.js";
import { editorOf, globalFiles, replacedTabs, setGlobal } from "../../shared/window/open.js";

/** @import { Context } from "gpui-kit" */
/** `closing` is when the person asked to close it. @typedef {{ pane: string, tab: string, space: string, closing?: number }} Seen */

// Herdr can drop the tabs of a space a moment before the space, and its lists can be empty for a moment.
const SURE = 1000;
const ANSWER = 60_000; // the time for an answer to the question of Herdr

export class GlobalFiles {
  /** Where each file was last. @type {Map<string, Seen>} */
  seen = new Map();
  /** The files whose tab went away, until it is sure why. @type {Set<string>} */
  leaving = new Set();

  /** Call it with each change of the tabs. @param {(tab: string) => void} pin pins a tab @param {Context} cx */
  follow(pin, cx) {
    const files = globalFiles(), all = panes(), list = spaces();
    for (const key of this.seen.keys()) if (!Object.hasOwn(files, key)) this.seen.delete(key);
    for (const [key, name] of Object.entries(files)) {
      const pane = editorOf(key, all), old = this.seen.get(key);
      if (!pane) {
        if (old && !this.leaving.has(key) && !all.some((p) => p.pane === old.pane) && !replacedTabs().includes(old.pane)) this.left(key, old, cx);
        continue;
      }
      this.leaving.delete(key);
      const space = list.find((s) => s.tabs.some((t) => t.id === pane.tab)), tab = space?.tabs.find((t) => t.id === pane.tab);
      if (!tab) continue;
      if (old?.pane !== pane.pane) this.seen.set(key, { pane: pane.pane, tab: tab.id, space: space.id });
      // Its tab in a split can have the name of the terminal beside it.
      if (tab.named && tab.name !== name && all.filter((p) => p.tab === tab.id).length === 1) setGlobal(key, tab.name);
      if (old && old.tab !== tab.id) this.keepPin(old.tab, tab.id, pin);
    }
  }

  /** The new tab of a file has the pin of the old one. @param {string} old @param {string} tab @param {(tab: string) => void} pin */
  keepPin(old, tab, pin) {
    const { [old]: pinned, ...pins } = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
    if (!pinned || spaces().some((s) => s.tabs.some((t) => t.id === old))) return;
    setShared(PINNED, pins);
    pin(tab);
  }

  /** @param {string} key @param {Seen} old @param {Context} cx */
  left(key, old, cx) {
    const asked = Date.now() - (old.closing ?? -Infinity) < ANSWER, stays = () => spaces().some((s) => s.id === old.space && s.tabs.length);
    if (asked) return setGlobal(key, null);
    if (!stays()) return;
    this.leaving.add(key);
    cx.timer.after(SURE, (cx) => {
      if (!this.leaving.delete(key)) return; // it is back
      if (stays()) setGlobal(key, null);
      cx.notify();
    });
  }

  /** The person closes these tabs or this pane, perhaps after a question. @param {string[]} ids */
  closing(ids) {
    for (const old of this.seen.values()) if (ids.includes(old.tab) || ids.includes(old.pane)) old.closing = Date.now();
  }
}
