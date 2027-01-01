// The choices of the Commit dialog, and the exact request that its button sends.
import { branchError } from "../../shared/git/branch-name.js";
import { total } from "../../shared/words.js";

/** @import { Option } from "../../shared/ui/controls/choice.js" */
/** @import { Letter } from "../../shared/git/checkout/letters.js" */
/** @typedef {"staged" | "push" | "pr"} Action */
/** A changed file with its Git letter in each group, or null where it has no change. @typedef {{ path: string, staged: Letter | null, changes: Letter | null }} Entry */
/** What the dialog starts with: a message that waits, and after “Review again” also the other answers. @typedef {{ message: string, action?: Action, branch?: string }} Draft */
/**
 * `again` goes back to the sidebar as it is, for “Review again”. `into` is the name of the branch as the button has it.
 * @typedef {{
 *   command: { name: string }, overlay: string, expires: number, path: string, branch: string, into: string, draft?: Draft, again?: Record<string, unknown>,
 *   entries: Entry[], files: number, staged: number, untracked: number, partial: boolean, all: boolean, ahead: number,
 *   upstream: string | null, remote: string | null, target: string | null, pushBlock: string | null, prBlock: string | null,
 *   rule?: import("../../shared/git/branch-name.js").BranchRule | null
 * }} ReviewProps
 */
/** @typedef {{ action: Action, message: string, branch?: string }} Request */
/** What the form shows for its answers. Each error is of one field, and `request` is null until all is right.
 * @typedef {{ label: string, detail: string, expired?: boolean, errors: { branch?: string, message?: string }, request: Request | null }} Reply */

/** @param {number} n */
export const files = (n) => total(n, "file");

/** @param {ReviewProps} review @returns {Option<Action>[]} */
export function choices(review) {
  const none = !review.all ? "No changes after staging all files." : null;
  return [
    { value: "staged", text: "Commit staged", about: files(review.staged), off: review.staged ? "" : "No staged changes." },
    { value: "push", text: "Commit all and push", about: `${files(review.files)} → ${review.target}`, off: none ?? review.pushBlock ?? "" },
    { value: "pr", text: "New worktree and PR", about: files(review.files), off: none ?? review.prBlock ?? "" },
  ];
}

/** What happens, in one or two lines. @param {ReviewProps} review @param {Action} action @param {string} branch */
function consequence(review, action, branch) {
  const range = review.ahead ? ` and ${total(review.ahead, "unpushed commit")}` : "";
  if (action === "staged") return "Local only. Changes that are not staged stay in this checkout.";
  if (action === "pr") {
    return `Push to ${review.remote}/${branch || "…"} and open a PR into ${review.branch}.`
      + `\nIncludes untracked files${range}. This checkout stays on ${review.branch} with a stash backup.`;
  }
  return `Push this commit${review.upstream ? range : " and any earlier local commits"} to ${review.target}. Includes untracked files.`
    + (review.partial ? "\nGit saves the previous staged versions in a stash backup." : "");
}

/** The button describes exactly the request it sends. A missing choice never selects another action, even if only one is available. @param {ReviewProps} review @param {Draft} answers @returns {Reply} */
export function replyTo(review, { action, message, branch }) {
  const noRequest = { errors: {}, request: /** @type {null} */ (null) };
  if (Date.now() >= review.expires) return { ...noRequest, label: "Review again", expired: true, detail: "This review has expired. Review the branch again to commit. Your message stays." };
  const selected = choices(review).find((item) => item.value === action);
  if (!selected || selected.off) return { ...noRequest, label: "Commit changes", detail: review.files ? "Choose what to commit." : "No changes to commit." };
  const pr = action === "pr";
  const errors = {
    branch: (pr && branch && (branchError(branch, review.rule) ?? (branch === review.branch ? "Choose a different branch name." : ""))) || "",
    message: message.includes("\0") ? "The commit message has a character that Git does not take." : "",
  };
  const ready = message.trim() && !errors.message && !errors.branch && (!pr || branch);
  return {
    label: pr ? `Move, push and open PR into ${review.into}` : `${selected.text} to ${review.into}`,
    detail: consequence(review, action, errors.branch ? "" : branch), errors,
    request: ready ? { action, message: message.trim(), ...(pr ? { branch } : {}) } : null,
  };
}
