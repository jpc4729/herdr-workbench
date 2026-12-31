// The menu of a row, and of a project with its checkouts. The Explorer runs its
// commands, because the tasks of a popup stop when it closes.
import { run, spaces } from "herdr";
import { ICON } from "../../../shared/ui/icon.js";
import { onMac, revealLabel } from "../../../shared/window/files/reveal.js";
import { formatShortcut } from "../../../shared/window/shortcut.js";

/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/**
 * What the menu and its commands know of a row. `path` is full, as the panel shows it, and `place` is the
 * same with a real folder. `relative` starts at the repository, or at the project's folder without one.
 * `root`: it is the project's folder itself, which the Explorer must not move or delete.
 * @typedef {{ path: string, place: string, relative: string, dir: boolean, gone: boolean, root?: boolean, on: string | null, space?: string }} File
 */

/** The folder that a new file or a terminal goes to. @param {File} file */
export const folderOf = ({ path, dir }) => dir ? path : path.slice(0, path.lastIndexOf("/")) || "/";

/** @param {File} file @returns {Group[]} */
function fileItems(file) {
  const { path, dir, gone, root, on, space } = file, local = !on && !gone;
  /** @param {string} label @param {string} icon @param {string} command @returns {Item} */
  const item = (label, icon, command) => ({ label, icon, run: () => run(`workbench-files.${command}:${JSON.stringify(file)}`) });
  /** @param {{ beside?: boolean }} look */
  const open = (look) => () => run(`workbench-tabs.open:${JSON.stringify({ path, on, ...(space ? { space } : {}), ...look })}`);
  // A terminal starts on the machine of its space.
  const terminal = !gone && (spaces().find((s) => s.id === space)?.machine ?? null) === on;
  return [
    [
      ...(dir || gone ? [] : [
        { label: "Open", icon: ICON.file, run: open({}) },
        { label: "Open beside", icon: ICON.beside, hint: formatShortcut("secondary-enter", onMac()), run: open({ beside: true }) },
      ]),
      ...(terminal ? [{ label: "New terminal here", icon: ICON.terminal, run: () => run("tab.new", { space, folder: folderOf(file) }) }] : []),
    ],
    local ? [
      item("New file…", ICON.add, "new-file"),
      item("New folder…", "folder-plus", "new-folder"),
      ...(root ? [] : [item("Rename…", ICON.rename, "rename")]),
    ] : [],
    [
      item("Copy path", ICON.copy, "copy-path"),
      ...(root ? [] : [item("Copy relative path", ICON.copy, "copy-relative-path")]),
      ...(local ? [item(revealLabel(), ICON.reveal, "reveal-in-finder")] : []),
    ],
    // Only macOS has a command for the Trash that is always there.
    local && onMac() && !root ? [item("Move to Trash…", ICON.remove, "trash")] : [],
  ].filter((group) => group.length);
}

/** The checkouts of a project, to choose the one that shows. @typedef {{ project: string, places: { path: string, on: string | null, text: string, shown: boolean }[] }} Checkouts */
/** What a menu opens with. `caption` names the row for one that the keyboard opens. @typedef {{ menu?: File, checkouts?: Checkouts, caption?: string }} MenuProps */

/** It changes only what the Explorer shows, and no branch in Git. @param {Checkouts} checkouts @returns {Group} */
const checkoutItems = ({ project, places }) => [{ heading: "Show checkout" }, ...places.map(({ path, on, text, shown }) => ({
  label: text, icon: ICON.checkout, chosen: shown, run: () => run(`workbench-files.checkout:${JSON.stringify({ project, path, on })}`),
}))];

/** @param {MenuProps} props @returns {Group[]} */
export const menuItems = ({ menu, checkouts }) => [...(checkouts ? [checkoutItems(checkouts)] : []), ...(menu ? fileItems(menu) : [])];
