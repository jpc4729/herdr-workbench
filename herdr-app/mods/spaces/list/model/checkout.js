// The row of a checkout as values: its Git counts, its tooltip, what a screen reader says, the caption of its menu and what
// Start opens with.
import { total } from "../../../../shared/words.js";

/** @import { Git } from "../../git/model/commands.js" */
/** @import { Place } from "../../model/sidebar.js" */
/** @import { Choices } from "../../../../shared/sessions/accounts.js" */

/** The counts, first what to push and then what to pull, such as ["↑1", "↓3"]. None without an upstream, for a detached HEAD or outside of a repo. @param {Git} git */
export function countParts(git) {
  if (!git?.upstream || git.gone) return [];
  return [...(git.ahead ? [`↑${git.ahead}`] : []), ...(git.behind ? [`↓${git.behind}`] : [])];
}

/** A `local` row also names its branch, if its label does not, and says that a held press copies its path. @param {Place} x @param {boolean} local @param {{ number: number } | null} [pr] */
export function placeTip(x, local, pr) {
  const where = x.path ?? x.label;
  if (!local) return x.machine ? [`${x.machine} · ${x.label}`, x.path].filter(Boolean).join("\n") : where;
  return [...(x.branch && x.branch !== x.label ? [x.branch] : []), where, ...(pr ? [`PR #${pr.number}`] : []), "Hold to copy path"].join("\n");
}

/** Such as "main, 1 to push, 3 to pull, uncommitted changes". @param {string} label @param {string} branch @param {Git} git @param {{ number: number } | null} [pr] */
export function placeLabel(label, branch, git, pr) {
  const parts = [label];
  if (branch && branch !== label) parts.push(branch);
  if (git?.detached) parts.push("detached HEAD");
  else if (git && !git.upstream) parts.push("no upstream branch");
  else if (git?.gone) parts.push("upstream branch deleted");
  else if (git) {
    if (git.ahead) parts.push(`${git.ahead} to push`);
    if (git.behind) parts.push(`${git.behind} to pull`);
  }
  if (pr) parts.push(`PR #${pr.number}`);
  if (git?.conflict) parts.push(`${git.conflict.op} stopped with ${total(git.conflict.files, "conflict")}`);
  if (git?.dirty) parts.push("uncommitted changes");
  return parts.join(", ");
}

/** Such as "main → origin/main · ↑1 ↓3 · fetched 12 min ago". @param {Git} git @param {string | null} fetchedAgo */
export function menuCaption(git, fetchedAgo) {
  if (git.detached) return "Detached HEAD";
  const parts = [git.upstream && !git.gone ? `${git.branch} → ${git.upstream}` : `${git.branch} · ${git.upstream ? "upstream deleted" : "no upstream"}`];
  const chip = countParts(git).join(" ");
  if (chip) parts.push(chip);
  if (fetchedAgo) parts.push(`fetched ${fetchedAgo}`);
  return parts.join(" · ");
}

// A session opens in a new space, so the tab bar shows only the new one; it shows under the row that its folder gives,
// whatever its space.
/** @param {Place} x @param {string | null} repo the key of its repo group @param {Choices | null} profiles */
export const startIn = (x, repo, profiles) => ({ repo, folder: x.path, label: x.branch || x.label, profiles });
