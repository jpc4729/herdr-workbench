// The menu of a file. The panel runs its commands, because the tasks of a
// popup stop when it closes.
import { run } from "herdr";
import { spacesIcon } from "../../shared/paths.js";

/** @import { Item } from "../../shared/popup-menu.js" */
/** @import { Letter } from "../../shared/git-letters.js" */
/**
 * What the menu and its commands know of a row. `path` is full, and `checkout` and `key` say which row
 * of which list it was.
 * @typedef {{ path: string, on: string | null, space?: string, checkout: string, key: string, group: "staged" | "changes", status: Letter }} File
 */

/** @param {File} file @returns {Item[][]} */
export function fileItems(file) {
  const { path, on, space, checkout, key, group, status } = file, conflict = status === "!";
  /** @param {string} label @param {string} icon @param {string} act @returns {Item} */
  const item = (label, icon, act) => ({ label, icon, run: () => run(`workbench-changes.row:${JSON.stringify({ act, checkout, key, path })}`) });
  return [
    [
      // A path that ends in a slash is a repository of its own.
      ...(status === "D" || path.endsWith("/") ? [] : [{ label: "Open file", icon: "file-text", run: () => run(`workbench-tabs.open:${JSON.stringify({ path, on, ...(space ? { space } : {}) })}`) }]),
      item("Open the diff in a tab", "git-compare", "diff"),
    ],
    [conflict ? item("Mark as resolved…", "check", "stage") : group === "staged" ? item("Unstage", "minus", "stage") : item("Stage", "plus", "stage")],
    [item("Copy path", spacesIcon("copy"), "copy")],
    // Git refuses it for a conflict.
    conflict ? [] : [item("Discard changes…", spacesIcon("undo-2"), "discard")],
  ].filter((group) => group.length);
}
