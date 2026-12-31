// What the actions, loss and cleanup steps run: a pull request in the browser, or a request to the Git engine of the
// sidebar, which checks each removal again and reports it.
import { run, setShared } from "herdr";
import { cleanupRequest, lossOf, lossText, worktreeRequest } from "./actions.js";
import { browsePr } from "../launch.js";
import { cleanupInput } from "../view/step-rows.js";

/** @import { Context } from "gpui-kit" */
/** @import { ActionRow } from "./actions.js" */
/** @typedef {import("../main.js").default} RepoStart */

// Runs the actions row `row`: a PR in the browser, else a removal, which
// first asks in the loss step when it would lose work. Each needs git's
// read, as its row's `off` says.
/** @param {RepoStart} view @param {ActionRow} row @param {Context} cx */
export function runAction(view, row, cx) {
  const facts = view.lists.actions;
  if (!facts) return;
  if (row.act === "pr" || row.act === "create-pr") {
    if (!facts.repo) return;
    const repo = `github.com/${facts.repo}`;
    if (row.act === "pr") return browsePr(view, ["pr", "view", String(row.pr.number), "--web", "--repo", repo], `Cannot open PR #${row.pr.number}`, facts.primary, cx);
    return browsePr(view, ["pr", "create", "--web", "--head", facts.branch, "--repo", repo], "Cannot create a PR", facts.primary, cx);
  }
  const loss = lossOf(row, facts);
  if (!loss) return send(view, worktreeRequest(row, facts, null, Date.now()));
  view.pendingLoss = { row, loss, text: lossText(row, loss, facts) };
  view.go("loss", cx);
}

/** Runs the removal that the loss step asked about. @param {RepoStart} view */
export const confirmLoss = (view) => send(view, worktreeRequest(view.pendingLoss.row, view.lists.actions, view.pendingLoss.loss, Date.now()));

/** The run row of the cleanup, while it has something to remove. @param {ActionRow[]} rows */
export const runRow = (rows) => rows.find((r) => r.act === "cleanup" && !r.off);

/** @param {RepoStart} view */
export function runCleanup(view) {
  if (runRow(view.rows)) send(view, cleanupRequest(cleanupInput(view).facts, view.rows, Date.now()));
}

// Hands `request` to the engine of the sidebar copy that opened the popup
// and closes it; the engine's toast reports.
/** @param {RepoStart} view @param {ReturnType<typeof worktreeRequest> | ReturnType<typeof cleanupRequest>} request */
function send(view, request) {
  if (!view.engine) {
    view.unsent = true;
    return;
  }
  if (!view.firstAct()) return;
  const command = `workbench-spaces.worktree-${view.engine}`;
  setShared(command, request);
  run(command);
  view.dismiss();
}
