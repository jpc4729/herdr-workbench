// What stands above the rows of a step, which the cursor skips: that it loads, why it failed or has no rows, and what a choice in it does.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { DIALOG_ROW, SMALL, TEXT } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { noMatch, sentence } from "../../../shared/words.js";
import { gitLine, sessionsLine, submoduleText } from "../model/actions.js";
import { mergedCount } from "../model/branches.js";
import { nameOf } from "../../../shared/tools.js";
import { newBranchField } from "./new-branch.js";
import { ROW_PAD } from "./rows.js";
import { actionInput } from "../model/step-rows.js";
import { failedText, listsProfiles, loadingText } from "../model/steps.js";

/** @import { Color, Element } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { ActionInput, PendingLoss } from "../model/actions.js" */
/** @import { Lists } from "../model/rows.js" */
/** @import { Steps } from "../state/steps.js" */

/** @param {(Element | false | null)[]} parts */
const box = (...parts) => v_flex().flex_none().px(ROW_PAD).py(4).gap(4).children(parts.filter(Boolean));
/** @param {State} state @param {Theme} t */
const only = (state, t) => box(stateNote(state, t));
/** @param {string} text @param {Color} color */
const fact = (text, color) => div().flex_none().text_size(SMALL).line_height("18px").text_color(color).child(text);

/** What a row of the step does with an account, in full, or "". @param {Steps} steps */
export function explained({ step, target, reads: { lists }, asked: { session } }) {
  if (step === "providers") return "Workbench sets up the account and opens a terminal. Log in there with your browser.";
  if (step === "continue" && lists.continue?.rows.length) return "Copies the session to the account that you choose and resumes it there. The original stays.";
  if (step === "summary" && lists.summary?.rows.length) return `${nameOf(session.profile)} writes a summary with its quota. The new session can also read the transcript.`;
  if (step === "combine" && lists.combine?.rows.length) return `The account that you choose reads them and writes one summary, with its quota. It starts in ${tilde(target.folder, home())}.`;
  return "";
}

/** The note of the step, or null when its rows need none. @param {Steps} steps @param {Theme} t @returns {Element | null} */
export function noteOf(steps, t) {
  const { step, newBranch, actions: { pending, unsent }, folderError, reads: { lists } } = steps;
  if (step === "branch") return newBranchField(newBranch, steps.typing === newBranch.input, t);
  if (step === "actions") return actionsNote(actionInput(steps), unsent, t);
  if (step === "loss") return lossNote(pending.text, unsent, t);
  if (step === "cleanup") return cleanupNote(steps, t);
  if (step !== "providers") {
    if (steps.rows[0]?.folder) return folderError ? only({ title: "Cannot open this folder", text: sentence(folderError), kind: "failed" }, t) : null;
    const state = nothing(steps, step), why = state && only(state, t), problem = steps.projectProblem(), warning = step === "checkouts" && lists.checkouts?.warning;
    if (problem) return box(fact(`${problem} Repair it, or move to another account and press Enter.`, t.blocked).id("rs-project-problem").role("alert"));
    if (warning) return why ? v_flex().flex_none().child(remoteNote(warning, t)).child(why) : remoteNote(warning, t);
    if (why) return why;
  }
  const text = explained(steps);
  return text ? box(fact(text, t.muted)) : null;
}

/** While the read of a step is not in, or for good once it `failed`. @param {keyof Lists} step @param {string} failed @returns {State} */
const unread = (step, failed) => failed ? { title: failedText(step), text: sentence(failed), kind: "failed" } : { title: loadingText(step), kind: "loading" };

/** Why the step has no repo, branch or account to choose, or null. @param {Steps} steps @param {keyof Lists} step @returns {State | null} */
function nothing({ rows, query, asked: { session }, reads: { lists, failures } }, step) {
  if (!lists[step]) return unread(step, failures[step]);
  if (!listsProfiles(step)) {
    const words = query.trim();
    if (!rows[0]?.action) return null; // without a repo or a branch, the first row is an action
    return words ? { title: noMatch(words) } : step === "repos" ? { title: "No repos yet", text: "Type a folder path to open it." } : null;
  }
  if (lists[step].rows.length) return null;
  if (step === "continue") return { title: "No other Claude account" };
  if (step === "fork" || step === "summary") return { title: `${nameOf(session.profile)} is not connected`, text: "Reconnect it in Accounts." };
  return { title: "No accounts connected" };
}

/** That the remote branches are missing. @param {string} why @param {Theme} t */
const remoteNote = (why, t) => div().id("rs-warning").role("alert").h(DIALOG_ROW).flex_none().px(ROW_PAD).truncate().text_color(t.blocked).line_height(`${DIALOG_ROW}px`).tooltip(why)
  .child(`Cannot read the remote branches: ${why}`);

/** @param {Theme} t */
const notSent = (t) => stateNote({ title: "Nothing was removed", text: "Show the Spaces sidebar, which does the removals, then try again.", kind: "failed" }, t);

// The facts above the actions: the folder, one git
// line, submodule commits on no remote, the sessions there, and why nothing
// remote shows.
/** @param {ActionInput} input @param {boolean} unsent @param {Theme} t */
function actionsNote(input, unsent, t) {
  const { facts, failed, subject, sessions, gh } = input, { path } = facts ?? subject, folder = path ? tilde(path, home()) : "";
  return box(
    folder ? fact(folder, t.muted).id("rs-folder").truncate().tooltip(folder) : fact("A local branch with no worktree", t.muted),
    facts ? fact(gitLine(facts, input), t.foreground) : stateNote(unread("actions", failed), t),
    Boolean(facts?.submodules?.length) && fact(submoduleText(facts.submodules), t.foreground),
    sessions.length > 0 && fact(sessionsLine(sessions), t.muted),
    gh === "missing" && fact("Cannot reach GitHub, so PR actions are hidden.", t.muted),
    unsent && notSent(t),
  );
}

const CLEANUP_DETAIL = "Removes each worktree and deletes its merged branch. Worktrunk checks each one again before it runs. Branches merged less than 1 day ago wait.";

/** What the cleanup does, and why it has no rows. @param {Steps} steps @param {Theme} t */
function cleanupNote({ rows, reads: { lists, failures, hints }, actions: { unsent } }, t) {
  const facts = lists.cleanup, read = facts && hints.done.has("wt"), young = facts ? mergedCount(hints.wt, facts) : 0;
  /** @type {State | null} */
  const state = failures.cleanup || !read ? unread("cleanup", failures.cleanup)
    : { title: !young ? "No merged worktrees or branches" : young === 1 ? "1 merged branch is less than a day old" : `${young} merged branches are less than a day old` };
  return box(fact(CLEANUP_DETAIL, t.muted), (!rows.length || Boolean(failures.cleanup)) && stateNote(state, t), unsent && notSent(t));
}

// The question of the loss step: what is lost, what is saved and where,
// and the changed files.
/** @param {PendingLoss["text"]} text @param {boolean} unsent @param {Theme} t */
const lossNote = ({ title, detail, files }, unsent, t) => box(
  div().text_size(TEXT).font_semibold().text_color(t.foreground).child(title),
  fact(detail, t.muted),
  files.length > 0 && v_flex().flex_none().children(files.map((file, i) => fact(file, t.muted).id(`rs-lost-${i}`).truncate().tooltip(file))),
  unsent && notSent(t),
);
