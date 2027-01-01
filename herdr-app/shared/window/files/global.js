// The files that show in all spaces, as the row of tabs has them. The space with the editor of such a file has its tab. In
// each other space the row draws an entry in its place, and a click on it brings the file there.
import { panes, run } from "herdr";
import { EDITOR } from "./key.js";
import { editorOf, globalFiles, isGlobal } from "./editors.js";
import { isOpening } from "./open.js";

/** @import { PaneInfo, SpaceInfo, TabInfo } from "herdr" */

const ENTRY = "all-spaces:";

/** The ID that the entry of a file has in place of the ID of a tab. @param {string} key */
export const entryOf = (key) => `${ENTRY}${key}`;

/** The file of an entry, or null for the ID of a tab. @param {string | null | undefined} id */
export function entryKey(id) {
  const key = id?.startsWith(ENTRY) ? id.slice(ENTRY.length) : null;
  return isGlobal(key) ? key : null;
}

/** The tab with the editor of an entry, if one is open. The ID of a tab stays as it is. @param {string} id */
export function tabOf(id) {
  const key = entryKey(id);
  return key ? editorOf(key)?.tab : id;
}

/** Shows a tab, or brings the file of an entry to this space. The tab bar does that, because a popup ends its own tasks. @param {string} id */
export function selectTab(id) {
  if (entryKey(id)) run(`workbench-tabs.bring:${id}`);
  else run("tab.select", { id });
}

/**
 * What the row of a space shows: its tabs, then the files of all spaces that have none of them, with the panes of both.
 * @param {SpaceInfo} space @param {(key: string) => boolean} [leaves] a file that closes right now @returns {{ tabs: TabInfo[], panes: PaneInfo[] }}
 */
export function rowTabs({ tabs }, leaves = () => false) {
  const all = panes(), here = new Set(tabs.map((t) => t.id));
  const away = Object.entries(globalFiles()).filter(([key]) => !all.some((p) => p.mod === EDITOR && p.name === key && here.has(p.tab)) && !isOpening(key) && !leaves(key));
  return {
    tabs: [...tabs, ...away.map(([key, name], i) => /** @type {TabInfo} */ ({
      id: entryOf(key), index: tabs.length + 1 + i, name, named: true, active: false, status: null, panes: 1, zoomed: false,
      settled: false, settled_at: null, changed_at: null, working_since: null,
    }))],
    panes: [...all, ...away.map(([key, name]) => /** @type {PaneInfo} */ (/** @type {unknown} */ ({
      pane: entryOf(key), tab: entryOf(key), mod: EDITOR, terminal: null, title: name, name: key, focused: false, zoomed: false, program_background: null,
    })))],
  };
}
