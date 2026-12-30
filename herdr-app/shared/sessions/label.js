// The names of the open tabs and the room that they take. The tab row draws
// them, and the buttons at its right (workbench-notes) leave them that room.
import { home } from "herdr";
import { ICON } from "../ui/icon.js";
import { EDITOR, baseName, isPreview, keyPath, keyPlace } from "../window/open.js";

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

/** As many folders above a file as tell it apart from the others. @param {string} place @param {string[]} others */
function apart(place, others) {
  let depth = 1;
  while (depth < place.split("/").length && others.some((other) => folders(other, depth) === folders(place, depth))) depth++;
  return folders(place, depth);
}

/** A folder with `~` for the home of this computer. @param {string} path */
export const shortFolder = (path) => path === home() || path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path;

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
    if (twins.length) file.folder = apart(file.place, twins.map((twin) => twin.place));
  }
  return files;
}

/**
 * The gray text after the name of each tab whose name does not tell it apart, by the tab's id: the
 * folder of a file or of a terminal. Terminals that share a folder have the position of their tab.
 * @param {TabInfo[]} tabs @param {(tab: TabInfo) => PaneInfo | undefined} lead @param {Map<string, TabFile>} files from tabFiles @returns {Map<string, string>}
 */
export function tabNotes(tabs, lead, files) {
  /** @type {Map<string, string>} */
  const notes = new Map();
  for (const [id, { folder }] of files) if (folder) notes.set(id, folder);
  const shells = tabs.map((tab) => ({ tab, pane: lead(tab) }))
    // A tab that the person renamed needs no note.
    .filter(({ tab, pane }) => pane?.terminal && (!tab.named || tab.name === pane.terminal || tab.name === pane.program?.name))
    .map(({ tab, pane }) => ({ tab, name: label(tab, pane, undefined), folder: pane.cwd ? `${shortFolder(pane.cwd).replace(/\/$/, "")}/` : null }));
  for (const one of shells) {
    const twins = shells.filter((other) => other !== one && other.name === one.name);
    if (!twins.length) continue;
    const alone = one.folder && !twins.some((twin) => twin.folder === one.folder);
    notes.set(one.tab.id, alone ? apart(one.folder, twins.map((twin) => twin.folder).filter(Boolean)) || "/" : String(one.tab.index));
  }
  return notes;
}

/** The views of Workbench that have a tab of their own. @type {Record<string, string>} */
const VIEW_ICONS = { "workbench-prompt-insights": ICON.insights, "workbench-changes": ICON.diff };
/** The icon of a tab that shows such a view. @param {PaneInfo | undefined} lead */
export const viewIcon = (lead) => VIEW_ICONS[lead?.mod] ?? null;

/** Whether the next file takes the place of this tab. @param {string} tab @param {PaneInfo[]} panes */
export const showsPreview = (tab, panes) => panes.some((p) => p.tab === tab && p.name && isPreview(p.name));
export const PREVIEW_WORD = "preview";

// An estimate, because a measured width changes with what is shown. The
// letters are 13 px high. 7.5 px is a little too wide for most, and Chinese,
// Japanese and Korean ones are nearly square.
/** @param {string} text */
export const textWidth = (text) => text.length * 7.5 + (text.match(/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/g)?.length ?? 0) * 6.5;

/** The room that all tabs of a space need, with the sizes of the tab row. @param {TabInfo[]} tabs @param {PaneInfo[]} panes */
export function tabsWidth(tabs, panes) {
  /** @param {TabInfo} tab */
  const main = (tab) => leadOf(tab, panes);
  const files = tabFiles(tabs, main), notes = tabNotes(tabs, main, files);
  return tabs.reduce((sum, tab) => {
    const lead = main(tab), file = files.get(tab.id), note = notes.get(tab.id);
    // The padding, then a status that can come and go and the place of the ×: 12 px and a gap of 7 each.
    return sum + 26 + 19 + 19 + Math.min(170, textWidth(label(tab, lead, file)))
      + (file || lead?.program?.icon || viewIcon(lead) ? 21 : 0) + (note ? 7 + Math.min(110, textWidth(note)) : 0)
      + (showsPreview(tab.id, panes) ? 7 + textWidth(PREVIEW_WORD) : 0)
      + (tab.zoomed ? 19 : 0) + (tab.active ? 14 : 0); // the feet
  }, 0);
}
