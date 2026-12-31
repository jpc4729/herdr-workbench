// The rows of the step now, from its list and the hints that are in.
import { busyIn, sessionsIn } from "../worktree/actions.js";
import { actionHints, cleanupCount, mergedWithChanges } from "../worktree/branches.js";
import { choices } from "../model.js";

/** @import { Lists, Row } from "../model.js" */
/** @typedef {import("../main.js").default} RepoStart */

// The input of actionRows for the actions step, as the reads are now.
/** @param {RepoStart} view */
export function actionInput({ lists, subject, failures, sessions, busy, hints }) {
  const facts = lists.actions, { path, branch } = facts ?? subject;
  return {
    subject, facts, failed: failures.actions, sessions: path ? sessionsIn(sessions, path) : [], busy: path ? busyIn(busy, path) : [],
    ...actionHints(hints, branch, facts?.gone, facts),
  };
}

// The input of cleanupRows for the cleanup step, as the reads are now.
/** @param {RepoStart} view */
export function cleanupInput({ lists, hints, sessions, busy, unchecked }) {
  const preview = lists.cleanup;
  const facts = preview && { ...preview, changed: mergedWithChanges(preview.local, hints.wt, preview.candidates) };
  return { facts, sessions, busy, prs: hints.prs, unchecked };
}

/** @param {RepoStart} view @returns {Row[]} */
function listed(view) {
  const { step, lists, query, target } = view;
  switch (step) {
    case "repos": return choices(step, lists.repos, query);
    case "checkouts": return choices(step, lists.checkouts, query, target, cleanupCount(lists.checkouts, view.hints));
    case "actions": return choices(step, actionInput(view));
    case "cleanup": return choices(step, cleanupInput(view));
    case "loss": return choices(step, view.pendingLoss.text);
    case "fork": case "summary": return choices(step, lists[step]);
    case "branch": case "providers": return choices(step);
    default: return choices(step, lists[step], query, target);
  }
}

/** After a failed load the first row loads again. A typed folder does not need the list. @param {RepoStart} view @returns {Row[]} */
export function stepRows(view) {
  const rows = listed(view), failed = view.failures[/** @type {keyof Lists} */ (view.step)];
  return failed && !rows[0]?.folder ? [{ action: "retry" }, ...rows] : rows;
}
