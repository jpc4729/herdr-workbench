// What the rows of repos and folders start and copy, for a held press and their menus.
import { appHome, run } from "herdr";
import { copyWorktree } from "../../git/state/open.js";
import { baseName } from "../../../../shared/paths.js";
import { copyText } from "../../../../shared/window/copy.js";
import { folderFilter } from "../../../../shared/sessions/search/model.js";
import { startPopup } from "../../../../shared/window/start.js";

/** @import { Context } from "gpui-kit" */
/** @import { Place } from "../../model/sidebar.js" */
/** @import { GitEngine } from "../../git/state/engine.js" */

/** On another computer, whose accounts are those of its own Workbench, which this one cannot list. So the command of the agent starts. @param {Place} x @param {string[]} argv */
export const agentIn = ({ path, machine }, argv) => run("space.new", { folder: path, machine, argv });

/** @param {Place} x */
export const terminalIn = ({ path, machine }) => run("space.new", { folder: path, machine: machine ?? "" });

/** The popup with the sessions of all tools that can resume, with a filter that the user can change in the search field. @param {string} folder a path or the key of a repo */
export const resumePopup = (folder) => startPopup({ step: "search", recent: true, query: folderFilter(folder, appHome()) });

/** A checkout copies the root of its worktree, and a folder outside Git its own path. @param {GitEngine} engine @param {Place} x @param {Context} cx @param {boolean} [asName] only the name of the folder */
export function copyPath(engine, { path }, cx, asName = false) {
  if (engine.git.get(path)) cx.spawn((cx) => copyWorktree(path, asName, cx));
  else copyText(cx, asName ? "name" : "path", asName ? baseName(path) || path : path);
}
