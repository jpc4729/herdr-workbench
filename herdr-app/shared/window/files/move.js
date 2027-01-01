// A file that shows in all spaces moves to the space where the person opens it: its editor closes there, and the next one gets
// its draft. Herdr moves no tab to another space.
import { panes, run, spaces } from "herdr";
import { exists } from "./disk.js";
import { isDirty, replaceTab, replacedTabs } from "./editors.js";
import { TROUBLE } from "./shared-keys.js";
import { EDITOR, keyMachine, keyPath } from "./key.js";
import { setEntry, tableOf } from "../../table.js";

/** @import { AsyncContext } from "gpui-kit" */
/** `kept`: its editor closed and kept the edits. @typedef {{ until: number, kept?: boolean }} Move */

// Shared: file key to its move, for each file whose editor closes now to open in another space.
const MOVING = "workbench-editor.moving";
const MOVE_LIMIT = 2000;
const LOOK_LIMIT = 3000; // a click must not show another space much later

/** @param {string} key @returns {Move | null} */
function moving(key) {
  const move = tableOf(MOVING)[key];
  return move && Date.now() < move.until ? move : null;
}

/** @param {string} key @param {Move | null} move */
const setMove = (key, move) => setEntry(MOVING, key, move);

/** Whether the editor of a file closes only to open in another space. @param {string} key */
export const isMoving = (key) => Boolean(moving(key));

/** The editor says that it closed, and that its draft is there for the next one. @param {string} key */
export function keptForMove(key) {
  const move = moving(key);
  if (move) setMove(key, { ...move, kept: true });
}

/** Waits for something of Herdr, and gives whether it came. @param {() => boolean} done @param {AsyncContext} cx */
async function until(done, cx) {
  const end = Date.now() + MOVE_LIMIT;
  while (!done() && Date.now() < end) await cx.sleep(20);
  return done();
}

/**
 * Closes the editor of a file in its space, so that it can open in `target`. False if it
 * stays there, and true if it is gone or another call moves it.
 * @param {import("herdr").PaneInfo} open @param {string | null} target @param {AsyncContext} cx
 */
export async function leaveSpace({ pane, tab, name: key }, target, cx) {
  const there = () => panes().some((p) => p.pane === pane), home = () => spaces().find((s) => s.tabs.some((t) => t.id === tab)), from = home();
  if (!from || !target || from.id === target) return false;
  // The text of a deleted file, or edits that no draft has yet, are only in that editor.
  const onlyThere = () => Boolean(tableOf(TROUBLE)[key]);
  if (onlyThere()) return false;
  // Two editors, as when an offline machine comes back with its tabs, share one draft: the other one could replace it.
  if (panes().filter((p) => p.mod === EDITOR && p.name === key).length > 1) return false;
  // A hidden editor does not read the disk, so it does not know that its file is gone. Unsaved edits have a draft.
  if (!isDirty(key)) {
    if (!await exists(keyPath(key), keyMachine(key), LOOK_LIMIT)) return false;
    if (isMoving(key) || !there()) return true;
  }
  setMove(key, { until: Date.now() + 2 * MOVE_LIMIT });
  /** Whether another tab or pane does not leave now. @param {string} id */
  const remains = (id) => !replacedTabs().includes(id);
  const alone = !panes().some((p) => p.tab === tab && p.pane !== pane && remains(p.pane));
  // Whether that space keeps another tab: others can have closed during the look at the disk, or can be on their way to another space.
  const othersStay = () => Boolean(home()?.tabs.some((t) => t.id !== tab && remains(t.id)));
  if (alone && !othersStay()) {
    // The last tab would close its space.
    run("tab.new", { space: from.id, focus: false, ...(from.folder ? { folder: from.folder } : {}) });
    if (!await until(othersStay, cx)) {
      setMove(key, null);
      return false;
    }
  }
  if (onlyThere()) { // the person can type during the wait
    setMove(key, null);
    return false;
  }
  setMove(key, { until: Date.now() + MOVE_LIMIT });
  replaceTab(pane);
  if (alone) replaceTab(tab);
  if (alone) run("tab.close", { id: tab, confirmed: true });
  else run("pane.close", { pane });
  await until(() => !there() && Boolean(moving(key)?.kept), cx);
  setMove(key, null);
  return !there();
}
