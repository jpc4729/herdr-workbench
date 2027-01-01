// The open tabs that the finder lists: what each one is called, where it is and which file it shows.
import { home, panes, spaces } from "herdr";
import { label, leadOf, shortFolder, tabFiles, tabNotes, viewIcon } from "../../../shared/window/layout/tab-names.js";
import { EDITOR, isKey, keyMachine, keyPath, keyPlace } from "../../../shared/window/files/key.js";

/** @import { PaneInfo, Program, Status, TabInfo } from "herdr" */
/** @import { Place } from "../model/ripgrep.js" */
/** `file` is the key of the file that it shows, and `on` its machine. `icon` is that of a view of Workbench, `here` says that it is in the shown space, and `shown` marks the tab in front. @typedef {{ id: string, name: string, where: string, program?: Program, icon: string | null, status: Status | null, file: string | null, on: string | null, here: boolean, shown: boolean }} Tab */

/** The folder of a file, from the folder of the finder if it is in there. @param {string} key @param {Place | null} place */
function folderOf(key, place) {
  const path = keyPath(key), end = path.lastIndexOf("/");
  if (place && path.startsWith(`${place.root}/`) && keyMachine(key) === place.on) return path.slice(place.root.length + 1, Math.max(end, place.root.length + 1));
  const full = keyPlace(key, home());
  return full.slice(0, full.lastIndexOf("/"));
}

/** Where a terminal is. Those with one name in one folder have the number of their tab. @param {string} name @param {TabInfo} tab @param {PaneInfo | undefined} pane @param {string | undefined} note from tabNotes */
const terminalPlace = (name, tab, pane, note) => [pane?.program?.name === name ? "" : pane?.program?.name, pane?.cwd && shortFolder(pane.cwd), note === String(tab.index) && `tab ${note}`];

/** The tabs of all spaces, the last used one first. The one in front is last, because the person sees it already. @param {Place | null} place @param {string[]} recent the IDs of the last used tabs @returns {Tab[]} */
export function openTabs(place, recent) {
  const all = panes(), list = spaces(), used = new Map(recent.map((id, i) => [id, i]));
  /** @param {TabInfo} tab */
  const lead = (tab) => leadOf(tab, all);
  /** @param {Tab} tab */
  const rank = ({ id, shown }) => shown ? Infinity : used.get(id) ?? recent.length;
  return [...list.filter((s) => s.active), ...list.filter((s) => !s.active)].flatMap((space) => {
    const files = tabFiles(space.tabs, lead), notes = tabNotes(space.tabs, lead, files);
    return space.tabs.map((tab) => {
      const pane = lead(tab), name = label(tab, pane, files.get(tab.id)), file = pane?.mod === EDITOR && isKey(pane.name) ? pane.name : null;
      const where = file ? [folderOf(file, place)] : pane?.terminal ? terminalPlace(name, tab, pane, notes.get(tab.id)) : [];
      return {
        id: tab.id, name, where: [space.name, ...where].filter(Boolean).join(" · "),
        program: pane?.program, icon: viewIcon(pane), status: tab.status, file, on: file && keyMachine(file), here: space.active, shown: space.active && tab.active,
      };
    });
  }).sort((a, b) => rank(a) === rank(b) ? 0 : rank(a) - rank(b));
}
