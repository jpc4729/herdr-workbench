// The menu of a row. The Files panel runs its commands, because the tasks of a
// popup stop when it closes.
import { run, spaces } from "herdr";
import { onMac, revealLabel } from "../../shared/reveal.js";

/** @import { Item } from "../../shared/popup-menu.js" */
/**
 * What the menu and its commands know of a row. `path` is full, as the panel shows it, and `place` is the
 * same with a real folder. `relative` starts at the repository, or at the panel's folder without one.
 * @typedef {{ path: string, place: string, relative: string, dir: boolean, gone: boolean, on: string | null, space?: string }} File
 */

/** The folder that a new file or a terminal goes to. @param {File} file */
export const folderOf = ({ path, dir }) => dir ? path : path.slice(0, path.lastIndexOf("/")) || "/";

/** @param {File} file @returns {Item[][]} */
export function fileItems(file) {
  const { path, dir, gone, on, space } = file, local = !on && !gone;
  /** @param {string} label @param {string} icon @param {string} command @returns {Item} */
  const item = (label, icon, command) => ({ label, icon, run: () => run(`workbench-files.${command}:${JSON.stringify(file)}`) });
  /** @param {string} label @param {string} icon @param {{ beside?: boolean }} look @returns {Item} */
  const open = (label, icon, look) => ({ label, icon, run: () => run(`workbench-tabs.open:${JSON.stringify({ path, on, ...(space ? { space } : {}), ...look })}`) });
  // A terminal starts on the machine of its space.
  const terminal = !gone && (spaces().find((s) => s.id === space)?.machine ?? null) === on;
  return [
    [
      ...(dir || gone ? [] : [open("Open", "file-text", {}), open("Open to the side", "panel-right", { beside: true })]),
      ...(terminal ? [{ label: "New terminal here", icon: "terminal", run: () => run("tab.new", { space, folder: folderOf(file) }) }] : []),
    ],
    local ? [
      item("New file…", "plus", "new-file"),
      item("New folder…", "folder-plus", "new-folder"),
      item("Rename…", "square-pen", "rename"),
    ] : [],
    [
      item("Copy path", "files", "copy-path"),
      item("Copy relative path", "files", "copy-relative-path"),
      ...(local ? [item(revealLabel(), "folder", "reveal-in-finder")] : []),
    ],
    // Only macOS has a command for the Trash that is always there.
    local && onMac() ? [item("Move to Trash…", "x", "trash")] : [],
  ].filter((group) => group.length);
}
