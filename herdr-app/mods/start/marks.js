// The two choices that a row keeps: a pinned repo, and the account of a project. Each write starts before the popup can
// close, and workbench does them on disk one after the other.
import { setShared, shared } from "herdr";
import { withPins } from "./model.js";
import { nameOf } from "./profiles.js";
import { outlive, workbench } from "./launch.js";

/** @import { Context } from "gpui-kit" */
/** @import { Repo } from "./model.js" */
/** @import { Profile } from "./profiles.js" */
/** @typedef {import("./main.js").default} RepoStart */

const PINS_CHANGED = "workbench-start.pinsChanged"; // Spaces reads its pins again

/** Pins or unpins a repo here and in Spaces. @param {RepoStart} view @param {Repo} repo @param {Context} cx */
export function togglePin(view, { key, pinned }, cx) {
  if (view.pendingPins.has(key)) return;
  const action = pinned ? "unpin" : "pin", write = workbench([`--${action}`, key]);
  view.pendingPins.add(key);
  view.focus();
  cx.notify();
  outlive(cx, write, `Cannot ${action} ${key}`, () => setShared(PINS_CHANGED, (Number(shared(PINS_CHANGED)) || 0) + 1));
  cx.spawn(async (cx) => {
    const pins = await write.catch(/** @returns {null} */ () => null);
    // A later snapshot may already include this change.
    if (pins !== null && view.lists.repos.find((repo) => repo.key === key)?.pinned === pinned) {
      view.lists.repos = withPins(view.repoOrder, pins);
      if (view.step === "repos" && !view.rows[0]?.folder) view.updateChoices(view.rows[view.at]?.repo?.key);
    }
    view.pendingPins.delete(key);
    cx.notify();
  });
}

/** Makes an account the one of the project for its tool, or clears that. @param {RepoStart} view @param {Profile} profile @param {Context} cx */
export function toggleProject(view, { id, tool, project }, cx) {
  if (view.savingProject || view.readingProject) return;
  const write = workbench(["--project-account", ...project ? [tool, "--clear"] : [id]], view.projectFolder);
  view.savingProject = id;
  view.focus();
  cx.notify();
  outlive(cx, write, project ? "Cannot clear the account of this project" : `Cannot use ${nameOf(id)} for this project`);
  cx.spawn(async (cx) => {
    const saved = await write.then(() => true, () => false);
    view.savingProject = null;
    if (saved && !view.closed) view.readProject(cx, true);
    cx.notify();
  });
}
