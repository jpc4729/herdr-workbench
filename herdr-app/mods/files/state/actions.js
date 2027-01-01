// What the menu of a row does with its file: the dialogs that it opens, and the work after them.
import { notify, openOverlay, panes, run, setShared, spaces } from "herdr";
import { askFirst } from "../../../shared/window/ask.js";
import { shortName } from "../../../shared/words.js";
import { DIRTY, PINNED } from "../../../shared/window/files/shared-keys.js";
import { popupSize } from "../../../shared/ui/layout/popup.js";
import { editorOf, globalFiles, isDirty, replaceTab, setGlobal } from "../../../shared/window/files/editors.js";
import { EDITOR, fileKey, keyPath } from "../../../shared/window/files/key.js";
import { baseName, within } from "../../../shared/paths.js";
import { openFile } from "../../../shared/window/files/open.js";
import { tableOf } from "../../../shared/table.js";
import { moveToTrash } from "../../../shared/window/files/outside.js";
import { above, targetOf, under } from "../model/paths.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { File, Kind } from "../model/paths.js" */
/** @import { FileList } from "./rows.js" */
/** @import { Made } from "./name.js" */
/** @import { Projects } from "./projects.js" */

/** Whether the file, or one in the folder, has unsaved edits. @param {File} file */
function hasEdits({ place, on }) {
  return Object.entries(tableOf(DIRTY))
    .some(([key, dirty]) => dirty && within(keyPath(key), place) && fileKey(keyPath(key), on) === key);
}

/** Whether the tab has no other pane. @param {string} tab @param {string} pane */
const alone = (tab, pane) => panes().every((p) => p.tab !== tab || p.pane === pane);

export class FileActions {
  /** `opens` runs before each dialog. @param {{ projects: Projects, list: FileList, opens: () => void }} panel */
  constructor({ projects, list, opens }) {
    this.projects = projects;
    this.list = list;
    this.opens = opens;
  }

  /** @param {Kind} kind @param {File} file */
  askName(kind, file) {
    // Unsaved edits belong to the path of their file.
    if (kind === "rename" && hasEdits(file)) {
      notify({ level: "warning", title: `“${shortName(baseName(file.path))}” has unsaved edits`, body: "Save them, then rename it.", timeout: 5000 });
      return;
    }
    this.opens();
    // With room for an error of two lines below the field.
    openOverlay({ mod: "workbench-files", kind: "dialog", ...popupSize(420, 222), props: { ask: kind, file, place: this.projects.placeName(targetOf(kind, file), file.on) } });
  }

  /** @param {File} file */
  askTrash(file) {
    const edits = hasEdits(file);
    this.opens();
    askFirst({
      title: `Move “${shortName(baseName(file.path))}” to the Trash?`, verb: "Move to Trash", destructive: edits,
      detail: file.dir ? "This takes the folder and all that is in it. You can put it back from the Trash." : "You can put it back from the Trash.",
      lines: edits ? [file.dir ? "A file in it has unsaved edits" : "It has unsaved edits"] : [],
      command: { name: `workbench-files.trash-now:${JSON.stringify(file)}` },
    });
  }

  /** @param {File} file */
  async trash({ path, place }) {
    await moveToTrash(path);
    // An open tab keeps the text. A file of all spaces without a tab has nothing left to show.
    for (const key of Object.keys(globalFiles())) if (within(keyPath(key), place) && fileKey(keyPath(key)) === key && !editorOf(key)) setGlobal(key, null);
  }

  /** The dialog made or renamed a file: show it, and open it if it is new. @param {Made} made @param {AsyncContext} cx */
  async made({ kind, file, to }, cx) {
    const { on, space, place } = file, { projects } = this, renamed = kind === "rename" && to !== file.path, name = under(above(place), baseName(to));
    const old = renamed ? panes().filter((p) => p.mod === EDITOR && p.name && within(keyPath(p.name), place) && p.name === fileKey(keyPath(p.name), on)) : [];
    const found = projects.find(to, on);
    if (found) {
      await projects.open(found.tree, cx);
      await this.list.reveal(found.tree, to.slice(under(found.root, "").length), cx, true);
    }
    if (renamed) renameGlobal(file, name);
    if (kind === "file") await openFile({ path: to, on, space }, cx);
    if (old.length) await this.follow(old, place, name, cx);
  }

  /**
   * Opens the files of a renamed file or folder under the new name. An old tab closes only when the new one
   * is there and the person typed nothing in it since. The new one then takes its place and its pin,
   * and shows only if the old one does: the person can be in another tab, and type there.
   * @param {PaneInfo[]} old @param {string} from @param {string} to @param {AsyncContext} cx
   */
  async follow(old, from, to, cx) {
    for (const { pane, name, tab } of old) {
      const open = () => panes().some((p) => p.pane === pane); // the person can close it at any time
      if (!open()) continue;
      const path = to + keyPath(name).slice(from.length), space = spaces().find((s) => s.tabs.some((t) => t.id === tab));
      await openFile({ path, space: space?.id, quiet: true }, cx);
      const next = panes().find((p) => p.mod === EDITOR && p.name === fileKey(path))?.tab;
      if (!next || !open() || isDirty(name)) continue;
      if (alone(tab, pane)) takePlace(next, tab);
      run("pane.close", { pane });
    }
  }
}

/** The files of all spaces stay so under their new name, also those without a tab. @param {File} file @param {string} to */
function renameGlobal({ place, on }, to) {
  for (const [key, name] of Object.entries(globalFiles())) {
    const old = keyPath(key), path = to + old.slice(place.length);
    if (!within(old, place) || fileKey(old, on) !== key) continue;
    // A name that the person gave the tab stays.
    setGlobal(fileKey(path, on), name === baseName(old) ? baseName(path) : name);
    setGlobal(key, null);
  }
}

/** A new tab gets the place and the pin of an old one, and shows if that does. @param {string} next @param {string} tab */
function takePlace(next, tab) {
  const { [tab]: pin, ...pins } = tableOf(PINNED);
  if (pin) setShared(PINNED, { ...pins, [next]: true });
  replaceTab(tab);
  run("tab.move", { id: next, index: spaces().flatMap((s) => s.tabs).find((t) => t.id === tab).index });
  if (spaces().find((s) => s.active)?.tabs.some((t) => t.active && t.id === tab)) run("tab.select", { id: next });
}
