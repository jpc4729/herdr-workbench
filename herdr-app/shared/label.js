// The names of the open tabs and the room that they take. The tab row draws
// them, and the buttons at its right (workbench-notes) leave them that room.
import { EDITOR, baseName, keyPath, keyPlace } from "./open.js";

/** @import { PaneInfo, TabInfo } from "herdr" */
/** `folder` tells files with the same name apart. @typedef {{ name: string, place: string, folder?: string }} TabFile */

// Drops a status glyph and any emoji, which clean() in place.js keeps; keeps a leading bracket or quote.
/** @param {string | null | undefined} s */
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

/** A tab's main pane. @param {TabInfo} tab @param {PaneInfo[]} panes */
export const leadOf = (tab, panes) => panes.find((p) => p.tab === tab.id && p.program?.agent) ?? panes.find((p) => p.tab === tab.id);

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
/** @param {TabInfo} tab @param {PaneInfo | undefined} lead @param {TabFile | undefined} file @returns {string} */
export function label(tab, lead, file) {
  const prog = lead?.program?.name;
  // Herdr names the new tab of a moved terminal after the terminal's ID.
  const named = tab.named && tab.name !== lead?.terminal;
  const base = named ? tab.name : prog ?? file?.name ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !named) && telling ? live : base;
}

/** The last `depth` folders above a file. @param {string} place @param {number} depth */
const folders = (place, depth) => place.split("/").slice(-1 - depth, -1).join("/");

/**
 * The file of each tab that shows one, by the tab's id. `lead` gives a tab's
 * main pane. A pane gets its file's key a moment after its tab opens with the
 * file's name.
 * @param {TabInfo[]} tabs @param {(tab: TabInfo) => PaneInfo | undefined} lead @returns {Map<string, TabFile>}
 */
export function tabFiles(tabs, lead) {
  /** @type {Map<string, TabFile>} */
  const files = new Map();
  for (const tab of tabs) {
    const pane = lead(tab);
    if (pane?.mod === EDITOR) files.set(tab.id, pane.name ? { name: baseName(keyPath(pane.name)), place: keyPlace(pane.name) } : { name: tab.name, place: tab.name });
  }
  // A tab that the person renamed needs no folder.
  const named = tabs.filter((tab) => files.has(tab.id) && (!tab.named || tab.name === files.get(tab.id).name)).map((tab) => files.get(tab.id));
  for (const file of named) {
    const twins = named.filter((other) => other !== file && other.name === file.name && other.place !== file.place);
    if (!twins.length) continue;
    let depth = 1;
    while (depth < file.place.split("/").length && twins.some((twin) => folders(twin.place, depth) === folders(file.place, depth))) depth++;
    file.folder = folders(file.place, depth);
  }
  return files;
}

// An estimate, because a measured width changes with what is shown. The
// letters are 12.5 px high. 7 px is a little too wide for most, and Chinese,
// Japanese and Korean ones are nearly square.
/** @param {string} text */
export const textWidth = (text) => text.length * 7 + (text.match(/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/g)?.length ?? 0) * 6;

/** The room that all tabs of a space need, with the sizes of the tab row. @param {TabInfo[]} tabs @param {PaneInfo[]} panes */
export function tabsWidth(tabs, panes) {
  const files = tabFiles(tabs, (tab) => leadOf(tab, panes));
  return tabs.reduce((sum, tab) => {
    const lead = leadOf(tab, panes), file = files.get(tab.id);
    // The padding, then a status that can come and go and the place of the ×: 12 px and a gap of 7 each.
    return sum + 26 + 19 + 19 + Math.min(170, textWidth(label(tab, lead, file)))
      + (file || lead?.program?.icon ? 21 : 0) + (file?.folder ? 7 + Math.min(110, textWidth(file.folder)) : 0)
      + (tab.zoomed ? 19 : 0) + (tab.active ? 18 : 0); // the feet
  }, 0);
}
