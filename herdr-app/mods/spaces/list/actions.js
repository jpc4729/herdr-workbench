// What the rows of repos and folders start and copy, for their buttons, a held press and their menus.
import { notify, run, setShared, shared } from "herdr";
import { errorText } from "../toasts.js";
import { freshProfiles } from "./model.js";
import { pinData } from "./start-data.js";
import { copyText } from "../../../shared/copy.js";
import { folderFilter } from "../../../shared/sessions/search.js";
import { START_SIZE } from "../../../shared/ui/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { Place } from "./model.js" */
/** @import { View } from "./rows.js" */

// A session opens in a new space, so the tab bar shows only the new one; it shows under the row that its folder gives,
// whatever its space. The popup comes from this computer, so on another one `workbench --here` asks for the account or the
// tool, or for a saved session of that folder.
/** @param {View} view @param {Place} x @param {string | null} [repo] the key of its repo group */
export function startIn(view, x, repo = null) {
  if (x.machine) return run("space.new", { folder: x.path, machine: x.machine, argv: ["workbench", "--here"] });
  view.openStart({ repo, folder: x.path, label: x.branch || x.label, agents: view.agents, profileTsv: freshProfiles(view.startData.profileCache, Date.now()) });
}

/** @param {Place} x */
export const terminalIn = ({ path, machine }) => run("space.new", { folder: path, machine: machine ?? "" });

/** Opens the sessions of all tools that can resume, with a filter that the user can change in the search field. @param {View} view @param {string} folder a path or the key of a repo */
export const openResume = (view, folder) =>
  view.showOverlay({ mod: "workbench-start", kind: "popup", ...START_SIZE, props: { step: "search", recent: true, query: folderFilter(folder), agents: view.agents } });

/** A checkout copies the root of its worktree, and a folder outside Git its own path. @param {View} view @param {Place} x @param {Context} cx @param {boolean} [asName] only the name of the folder */
export function copyPath({ engine }, { path }, cx, asName = false) {
  if (engine.git.get(path)) cx.spawn((cx) => engine.copyWorktree(path, asName, cx));
  else copyText(cx, asName ? "name" : "path", asName ? path.split("/").pop() || path : path);
}

/** Keeps a repo in the list as the workbench-start popup does. The sidebar reads the pins again once the write lands. @param {View} view @param {string} key @param {boolean} kept as it is now @param {Context} cx */
export function toggleKept({ startData }, key, kept, cx) {
  cx.spawn(async (cx) => {
    try {
      const r = await pinData(kept ? "unpin" : "pin", key);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
      const stamp = "workbench-start.pinsChanged";
      setShared(stamp, (/** @type {number | undefined} */ (shared(stamp)) ?? 0) + 1);
      startData.refreshPins(cx);
    } catch (e) {
      notify({ title: `Cannot ${kept ? "take" : "keep"} ${key} ${kept ? "out of" : "in"} the list`, body: errorText(e), level: "error" });
    }
  });
}
