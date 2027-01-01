// The rows of the step now, from its list and the hints that are in.
import { rowsIn } from "./actions.js";
import { actionHints, cleanupCount, mergedWithChanges } from "./branches.js";
import { choices } from "./rows.js";

/** @import { PendingLoss } from "./actions.js" */
/** @import { Hints, Subject } from "./branches.js" */
/** @import { Lists, Row, StartProps, Step, Target } from "./rows.js" */
/**
 * What the rows need of the popup.
 * @typedef {{
 *   step: Step, query: string, target: Target, subject: Subject, asked: Pick<StartProps, "sessions" | "busy">,
 *   reads: { lists: Lists, failures: Partial<Record<keyof Lists, string>>, hints: Hints }, actions: { unchecked: Set<string>, pending: PendingLoss | null },
 * }} Popup
 */

// The input of actionRows for the actions step, as the reads are now.
/** @param {Popup} popup */
export function actionInput({ subject, asked: { sessions, busy }, reads: { lists, failures, hints } }) {
  const facts = lists.actions, { path, branch } = facts ?? subject;
  return {
    subject, facts, failed: failures.actions, sessions: path ? rowsIn(sessions, path) : [], busy: path ? rowsIn(busy, path) : [],
    ...actionHints(hints, branch, facts?.gone, facts),
  };
}

// The input of cleanupRows for the cleanup step, as the reads are now.
/** @param {Popup} popup */
export function cleanupInput({ asked: { sessions, busy }, reads: { lists, hints }, actions: { unchecked } }) {
  const preview = lists.cleanup;
  const facts = preview && { ...preview, changed: mergedWithChanges(preview.local, hints.wt, preview.candidates) };
  return { facts, sessions, busy, prs: hints.prs, unchecked };
}

/** @param {Popup} popup @returns {Row[]} */
function listed(popup) {
  const { step, query, target, reads: { lists, hints } } = popup;
  switch (step) {
    case "repos": return choices(step, lists.repos, query);
    case "checkouts": return choices(step, lists.checkouts, query, target, cleanupCount(lists.checkouts, hints));
    case "actions": return choices(step, actionInput(popup));
    case "cleanup": return choices(step, cleanupInput(popup));
    case "loss": return choices(step, popup.actions.pending.text);
    case "fork": case "summary": return choices(step, lists[step]);
    case "branch": case "providers": return choices(step);
    default: return choices(step, lists[step], query, target);
  }
}

/** After a failed load the first row loads again. A typed folder does not need the list. @param {Popup} popup @returns {Row[]} */
export function stepRows(popup) {
  const rows = listed(popup), failed = popup.reads.failures[/** @type {keyof Lists} */ (popup.step)];
  return failed && !rows[0]?.folder ? [{ action: "retry" }, ...rows] : rows;
}
