// The name of the editor's pane, which says which file it shows, and the name that a note gives its tab.
import { panes, run, setShared, spaces } from "herdr";
import { NEW_NOTE } from "../../../shared/notes/model.js";
import { EDITOR, isKey } from "../../../shared/window/files/key.js";
import { baseName } from "../../../shared/paths.js";
import { TITLES } from "../../../shared/window/files/shared-keys.js";
import { tableOf } from "../../../shared/table.js";

const editors = () => panes().filter((p) => p.mod === EDITOR);

/** The editors in the tab that shows. */
function shownEditors() {
  const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
  return tab ? editors().filter((p) => p.tab === tab.id) : [];
}

/** This file's pane in the shown tab. A new pane gets its name a moment after its mod starts. @param {string} key @param {boolean} [unnamed] */
export const shownPane = (key, unnamed = false) => shownEditors().find((p) => p.name === key || (unnamed && !p.name));

/** Whether a command for the shown file is for this one: Herdr sends it to each editor of the tab. @param {string} key */
export function takesCommands(key) {
  const shown = shownEditors(), one = shown.find((p) => p.focused) ?? shown[0];
  return Boolean(one) && one === shown.find((p) => p.name === key);
}

/**
 * The pane's name says which file it shows, so undo a rename: else the file
 * could open twice. The tab can have any name. Herdr does not tell a mod its
 * pane, but only this one can lack a file's name when this file has no pane.
 * @param {string} key
 */
export function keepPaneName(key) {
  const all = editors(), renamed = all.filter((p) => !isKey(p.name));
  if (renamed.length !== 1 || all.some((p) => p.name === key)) return;
  run("pane.rename", { pane: renamed[0].pane, name: key });
}

// A note's first line names its tab, until the person renames the tab. In a
// split, only the first pane names it.
export class TabTitle {
  opened = ""; // the title when the note opened
  given = ""; // the last name that the note gave its tab

  /** @param {string} key @param {string} path */
  constructor(key, path) {
    this.key = key;
    this.path = path;
  }

  /** @param {string} title */
  open(title) { this.opened = title; }

  /** @param {string} title the first line, or "" */
  give(title) {
    const all = panes(), pane = all.find((p) => p.mod === EDITOR && p.name === this.key);
    if (!pane || all.find((p) => p.tab === pane.tab) !== pane) return;
    const tab = spaces().flatMap((s) => s.tabs).find((t) => t.id === pane.tab);
    if (!tab) return;
    const titles = tableOf(TITLES), name = title || NEW_NOTE;
    // A rename shows a moment later. Until then the tab has another name too.
    const own = this.given ? [this.given] : [titles[this.key], this.opened, NEW_NOTE, baseName(this.path)];
    if (tab.named && !own.includes(tab.name)) return;
    this.given = name;
    if (titles[this.key] !== name) {
      const open = Object.entries(titles).filter(([key]) => all.some((p) => p.name === key));
      setShared(TITLES, { ...Object.fromEntries(open), [this.key]: name });
    }
    if (tab.name !== name) run("tab.rename", { id: tab.id, name });
  }
}
