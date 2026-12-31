// What the Explorer does with the file or project of a row: its menu, the dialogs that this opens, and the work after them.
import { notify, openOverlay, panes, run, setShared, shared, spaces } from "herdr";
import { askFirst, shortName } from "../../shared/window/ask.js";
import { PINNED } from "../../shared/sessions/close.js";
import { menuSize } from "../../shared/ui/layout/menu.js";
import { DIRTY, EDITOR, baseName, fileKey, globalFiles, keyPath, openFile, replaceTab, setGlobal } from "../../shared/window/files/open.js";
import { menuItems } from "./view/menu.js";
import { openName } from "./view/name.js";
import { branchOf } from "./tree/projects.js";
import { hasEdits, targetOf, under, within } from "./work.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Checkouts, File, MenuProps } from "./view/menu.js" */
/** @import { Made } from "./view/name.js" */
/** @import { Row } from "./tree/project.js" */
/** @import { Projects } from "./tree/projects.js" */
/** @import { Kind } from "./work.js" */
/**
 * What the actions need of the panel. `overlayOpens` comes before each popup, and `keys` says whether the keyboard asks for it. `below` is the place in
 * the window for a popup of this size at the row of the keyboard, or null if nobody knows where the panel is.
 * @typedef {{ projects: Projects, overlayOpens(keys: boolean): void, hasKeyboard(): boolean, below(size: { width: number, height: number }): { x: number, y: number } | null,
 *   reveal(tree: Row["tree"], path: string, cx: AsyncContext, fresh?: boolean): Promise<boolean> }} Panel
 */

/** Whether the tab has no other pane. @param {string} tab @param {string} pane */
const alone = (tab, pane) => panes().every((p) => p.tab !== tab || p.pane === pane);

export class FileActions {
  /** @param {Panel} panel */
  constructor(panel) {
    this.panel = panel;
  }

  /** A menu that the keyboard opens is at its row, and names it. @param {MenuProps} what @param {string} title @param {boolean} keys */
  openPopup(what, title, keys) {
    const props = keys ? { ...what, caption: title } : what, size = menuSize(menuItems(props), props.caption), at = keys ? this.panel.below(size) : null;
    this.panel.overlayOpens(keys);
    openOverlay({ mod: "workbench-files", kind: "popup", ...size, ...(at ? { at } : {}), props });
  }

  /** The menu of a row, or of its project if it is no file. @param {Row} row @param {boolean} keys */
  openMenu(row, keys) {
    const { tree, kind } = row, checkouts = kind ? this.checkouts(row) : undefined;
    this.openPopup({ menu: kind ? tree.rootFile() : tree.fileOf(row), ...(checkouts ? { checkouts } : {}) }, kind ? this.panel.projects.get(tree.project).name : baseName(row.path), keys);
  }

  /** Only the checkouts of a project. @param {Row} row @param {boolean} keys */
  openCheckouts(row, keys) {
    this.openPopup({ checkouts: this.checkouts(row) }, row.label, keys);
  }

  /** The checkouts to choose from, if there are several. @param {Row} row @returns {Checkouts | undefined} */
  checkouts({ tree }) {
    const { key, places, place } = this.panel.projects.get(tree.project);
    if (places.length < 2) return undefined;
    return { project: key, places: places.map((one) => ({ path: one.path, on: one.on, text: [branchOf(one) || baseName(one.path), one.on].filter(Boolean).join(" · "), shown: one === place })) };
  }

  /** @param {Kind} kind @param {File} file @param {boolean} [keys] as for openMenu */
  askName(kind, file, keys = this.panel.hasKeyboard()) {
    // Unsaved edits belong to the path of their file.
    if (kind === "rename" && hasEdits(file)) {
      notify({ level: "warning", title: `“${shortName(baseName(file.path))}” has unsaved edits`, body: "Save them, then rename it.", timeout: 5000 });
      return;
    }
    this.panel.overlayOpens(keys);
    openName({ ask: kind, file, place: this.panel.projects.placeName(targetOf(kind, file), file.on) });
  }

  /** @param {File} file */
  askTrash(file) {
    const edits = hasEdits(file);
    this.panel.overlayOpens(this.panel.hasKeyboard());
    askFirst({
      title: `Move “${shortName(baseName(file.path))}” to the Trash?`, verb: "Move to Trash", destructive: edits,
      detail: file.dir ? "This takes the folder and all that is in it. You can put it back from the Trash." : "You can put it back from the Trash.",
      lines: edits ? [file.dir ? "A file in it has unsaved edits" : "It has unsaved edits"] : [],
      command: { name: `workbench-files.trash-now:${JSON.stringify(file)}` },
    });
  }

  /** The dialog made or renamed a file: show it, and open it if it is new. @param {Made} made @param {AsyncContext} cx */
  async made({ kind, file, to }, cx) {
    const { on, space, place } = file, { projects } = this.panel;
    const old = kind === "rename" && to !== file.path ? panes().filter((p) => p.mod === EDITOR && p.name && within(place, keyPath(p.name)) && p.name === fileKey(keyPath(p.name), on)) : [];
    const found = projects.find(to, on);
    if (found) {
      await projects.open(found.tree, cx);
      await this.panel.reveal(found.tree, to.slice(under(found.root, "").length), cx, true);
    }
    if (kind === "rename" && to !== file.path) renameGlobal(file, under(place.slice(0, place.lastIndexOf("/")), baseName(to)));
    if (kind === "file") await openFile({ path: to, on, space }, cx);
    if (old.length) await this.follow(old, place, under(place.slice(0, place.lastIndexOf("/")), baseName(to)), cx);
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
      if (!next || !open() || /** @type {Record<string, boolean>} */ (shared(DIRTY))?.[name]) continue;
      if (alone(tab, pane)) takePlace(next, tab);
      run("pane.close", { pane });
    }
  }
}

/** The files of all spaces stay so under their new name, also those without a tab. @param {File} file @param {string} to */
function renameGlobal({ place, on }, to) {
  for (const [key, name] of Object.entries(globalFiles())) {
    const old = keyPath(key), path = to + old.slice(place.length);
    if (!within(place, old) || fileKey(old, on) !== key) continue;
    // A name that the person gave the tab stays.
    setGlobal(fileKey(path, on), name === baseName(old) ? baseName(path) : name);
    setGlobal(key, null);
  }
}

/** A new tab gets the place and the pin of an old one, and shows if that does. @param {string} next @param {string} tab */
function takePlace(next, tab) {
  const { [tab]: pin, ...pins } = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
  if (pin) setShared(PINNED, { ...pins, [next]: true });
  replaceTab(tab);
  run("tab.move", { id: next, index: spaces().flatMap((s) => s.tabs).find((t) => t.id === tab).index });
  if (spaces().find((s) => s.active)?.tabs.some((t) => t.active && t.id === tab)) run("tab.select", { id: next });
}
