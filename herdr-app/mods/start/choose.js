// What Enter or a click does with a row: it goes on to the next step, checks a row of the cleanup, or starts something.
import { exec, home } from "herdr";
import { errorText } from "../../shared/errors.js";
import { sessionsAt } from "./worktree/actions.js";
import { connect, goToSession, resume, start, startEmpty, startIn } from "./launch.js";
import { loadStep } from "./loading.js";
import { expandHome } from "./model.js";
import { confirmLoss, runAction, runCleanup } from "./worktree/removals.js";

/** @import { Context } from "gpui-kit" */
/** @import { ActionRow } from "./worktree/actions.js" */
/** @import { Repo, Row } from "./model.js" */
/** @typedef {import("./main.js").default} RepoStart */

/** @param {RepoStart} view @param {Row} row @param {Context} cx */
export function chooseRow(view, row, cx, implicit = false) {
  if (row.act === "back") view.back(cx);
  else if (row.off) return;
  else if (row.act === "loss") confirmLoss(view);
  else if (row.act === "cleanup") runCleanup(view);
  else if (row.prune) toggle(view, row);
  else if (row.act) runAction(view, row, cx);
  else if (row.repo) pickRepo(view, row.repo, cx);
  else if (row.folder) pickFolder(view, row.folder, cx);
  else if (row.checkout) pickCheckout(view, row.checkout, cx);
  else if (row.branch || row.remote) view.newWorktree(row.branch ?? row.remote, cx);
  else if (row.session) goToSession(view, row.session);
  else if (row.profile) startIn(view, row.profile, cx, implicit);
  else if (row.provider) connect(view, row.provider);
  else runCommand(view, row, cx);
}

/** @param {RepoStart} view @param {Row} row @param {Context} cx */
function runCommand(view, { action, name }, cx) {
  if (action === "retry") {
    view.moved = false;
    loadStep(view, cx);
  } else if (action === "connect") view.go("providers", cx);
  else if (action === "empty") startEmpty(view);
  else if (action === "branch") view.go("branch", cx);
  else if (action === "create") {
    view.go("branch", cx);
    view.newBranch.fill(name, cx);
  } else if (action === "cleanup") {
    view.unchecked = new Set();
    view.go("cleanup", cx);
  } else if (action === "terminal") start(view, view.target.folder);
  else if (action === "resume") resume(view);
}

// Checks or unchecks the cleanup's row; the cursor stays on it.
/** @param {RepoStart} view @param {ActionRow} row */
export function toggle(view, { prune: { branch } }) {
  if (!view.unchecked.delete(branch)) view.unchecked.add(branch);
  view.updateChoices();
}

/** @param {RepoStart} view @param {Pick<Repo, "key" | "path">} repo @param {Context} cx */
function pickRepo(view, { key, path }, cx) {
  view.repo = { key, path: expandHome(path, home()) };
  view.filters.checkouts.set_value("");
  view.go("checkouts", cx);
}

/** @param {RepoStart} view @param {{path: string, branch?: string, folder: string}} checkout @param {Context} cx */
function pickCheckout(view, { path, branch, folder }, cx) {
  view.target = { folder: path, label: branch ?? folder, sessions: sessionsAt(view.sessions, path) };
  view.go("profiles", cx);
}

/** A folder that the user typed, if it is there. @param {RepoStart} view @param {string} folder @param {Context} cx */
function pickFolder(view, folder, cx) {
  if (view.checkingFolder) return;
  const path = expandHome(folder, home()), target = { path, folder };
  view.checkingFolder = target;
  view.folderError = null;
  cx.spawn(async (cx) => {
    let failed = "Enter an existing folder that you can access.";
    try {
      const r = await exec("/bin/test", ["-d", path, "-a", "-r", path, "-a", "-x", path]);
      if (r.code === 0) failed = null;
    } catch (e) { failed = errorText(e) || failed; }
    if (view.checkingFolder !== target) return;
    view.checkingFolder = null;
    if (view.query !== folder) view.syncFilter();
    else if (failed) view.folderError = failed;
    else {
      view.repo = null;
      pickCheckout(view, target, cx);
    }
    cx.notify();
  });
}
