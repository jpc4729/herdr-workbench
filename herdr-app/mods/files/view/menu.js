// The menu of a row, and of a project with its checkouts. The Explorer runs its
// commands, because the tasks of a popup stop when it closes.
import { home, run, spaces } from "herdr";
import { ICON } from "../../../shared/ui/icon.js";
import { onMac, revealLabel } from "../../../shared/window/platform.js";
import { formatShortcut } from "../../../shared/ui/shortcut.js";
import { tilde } from "../../../shared/paths.js";
import { folderOf } from "../model/paths.js";

/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @import { File } from "../model/paths.js" */
/** @import { Checkouts } from "../state/projects.js" */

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

/** What a menu opens with. `caption` names the row for one that the keyboard opens. @typedef {{ menu?: File, checkouts?: Checkouts, caption?: string }} MenuProps */

/** It changes only what the Explorer shows, and no branch in Git. @param {Checkouts} checkouts @returns {Group} */
const checkoutItems = ({ project, places }) => [{ heading: "Show checkout" }, ...places.map(({ path, on, text, shown }) => ({
  id: JSON.stringify([on, path]), label: text, icon: ICON.checkout, hint: places.filter((one) => one.text === text).length > 1 ? tilde(path, home()) : "", chosen: shown, run: () => run(`workbench-files.checkout:${JSON.stringify({ project, path, on })}`),
}))];

/** @param {MenuProps} props @returns {Group[]} */
export const menuItems = ({ menu, checkouts }) => [...(checkouts ? [checkoutItems(checkouts)] : []), ...(menu ? fileItems(menu) : [])];
