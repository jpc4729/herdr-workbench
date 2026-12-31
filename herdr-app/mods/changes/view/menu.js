// The menu of a file. The panel runs its commands, because the tasks of a
// popup stop when it closes.
import { run } from "herdr";
import { ICON, chromeIcon } from "../../../shared/ui/icon.js";
import { formatShortcut } from "../../../shared/window/shortcut.js";
import { onMac } from "../../../shared/window/files/reveal.js";

/** @import { Item } from "../../../shared/ui/layout/menu.js" */
/** @import { Letter } from "../../../shared/git/checkout/letters.js" */
/** @import { Group } from "../../../shared/ui/lists/changed-files.js" */
/**
 * What the menu and its commands know of a row. `path` is full, and `checkout` and `key` say which row
 * of which list it was.
 * @typedef {{ path: string, on: string | null, space?: string, checkout: string, key: string, group: Group, status: Letter }} File
 */

/** @param {File} file @returns {Item[][]} */
export function fileItems(file) {
  const { path, on, space, checkout, key, group, status } = file, conflict = status === "!";
  /** `keys` do the same in the list. @param {string} label @param {string} icon @param {string} act @param {string} [keys] @returns {Item} */
  const item = (label, icon, act, keys = "") => ({ label, icon, hint: formatShortcut(keys, onMac()), run: () => run(`workbench-changes.row:${JSON.stringify({ act, checkout, key, path })}`) });
  return [
    [
      // A path that ends in a slash is a repository of its own.
      ...(status === "D" || path.endsWith("/") ? [] : [{ label: "Open file", icon: "file-text", run: () => run(`workbench-tabs.open:${JSON.stringify({ path, on, ...(space ? { space } : {}) })}`) }]),
      item("Open the diff in a tab", ICON.diff, "diff", "enter"),
    ],
    [conflict ? item("Mark as resolved…", chromeIcon("check"), "stage", "space") : item(group === "staged" ? "Unstage" : "Stage", chromeIcon(group === "staged" ? "minus" : "plus"), "stage", "space")],
    [item("Copy path", ICON.copy, "copy")],
    // Git refuses it for a conflict.
    conflict ? [] : [item("Discard changes…", ICON.discard, "discard", "backspace")],
  ].filter((group) => group.length);
}
