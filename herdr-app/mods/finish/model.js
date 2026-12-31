// The choices of the Commit dialog, and the exact request that its button sends.
import { shortName } from "../../shared/window/ask.js";
import { branchError } from "../../shared/git/branch-name.js";
import { total } from "../../shared/words.js";

/** @import { Option } from "../../shared/ui/controls/choice.js" */
/** @import { Letter } from "../../shared/git/checkout/letters.js" */
/** @typedef {"staged" | "push" | "pr"} Action */
/** A changed file with its Git letter in each group, or null where it has no change. @typedef {{ path: string, staged: Letter | null, changes: Letter | null }} Entry */
/** What the dialog starts with: a message that waits, and after “Review again” also the other answers. @typedef {{ message: string, action?: Action, branch?: string }} Draft */
/**
 * `again` goes back to the sidebar as it is, for “Review again”.
 * @typedef {{
 *   command: { name: string }, overlay: string, expires: number, path: string, branch: string, draft?: Draft, again?: Record<string, unknown>,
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

/** @param {ReviewProps} p @returns {Option<Action>[]} */
export function choices(p) {
  const none = !p.all ? "No changes after staging all files." : null;
  return [
    { value: "staged", text: "Commit staged", about: files(p.staged), off: p.staged ? "" : "No staged changes." },
    { value: "push", text: "Commit all and push", about: `${files(p.files)} → ${p.target}`, off: none ?? p.pushBlock ?? "" },
    { value: "pr", text: "New worktree and PR", about: files(p.files), off: none ?? p.prBlock ?? "" },
  ];
}

/** What happens, in one or two lines. @param {ReviewProps} p @param {Action} action @param {string} branch */
function consequence(p, action, branch) {
  const range = p.ahead ? ` and ${total(p.ahead, "unpushed commit")}` : "";
  if (action === "staged") return "Local only. Changes that are not staged stay in this checkout.";
  if (action === "pr") {
    return `Push to ${p.remote}/${branch || "…"} and open a PR into ${p.branch}.`
      + `\nIncludes untracked files${range}. This checkout stays on ${p.branch} with a stash backup.`;
  }
  return `Push this commit${p.upstream ? range : " and any earlier local commits"} to ${p.target}. Includes untracked files.`
    + (p.partial ? "\nGit saves the previous staged versions in a stash backup." : "");
}

// The button describes exactly the request it sends. A missing choice
// never selects another action, even if only one is available.
/** @param {ReviewProps} p @param {Action | undefined} action @param {string} message @param {string} branch @returns {Reply} */
export function review(p, action, message, branch) {
  const nothing = { errors: {}, request: /** @type {null} */ (null) };
  if (Date.now() >= p.expires) return { ...nothing, label: "Review again", expired: true, detail: "This review has expired. Review the branch again to commit. Your message stays." };
  const selected = choices(p).find((item) => item.value === action);
  if (!selected || selected.off) return { ...nothing, label: "Commit changes", detail: p.files ? "Choose what to commit." : "No changes to commit." };
  const pr = action === "pr", into = shortName(p.branch);
  const errors = {
    branch: (pr && branch && (branchError(branch, p.rule) ?? (branch === p.branch ? "Choose a different branch name." : ""))) || "",
    message: message.includes("\0") ? "The commit message has a character that Git does not take." : "",
  };
  const ready = message.trim() && !errors.message && !errors.branch && (!pr || branch);
  return {
    label: pr ? `Move, push and open PR into ${into}` : `${selected.text} to ${into}`,
    detail: consequence(p, action, errors.branch ? "" : branch), errors,
    request: ready ? { action, message: message.trim(), ...(pr ? { branch } : {}) } : null,
  };
}
