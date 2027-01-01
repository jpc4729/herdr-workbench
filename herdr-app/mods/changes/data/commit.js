// Makes, replaces and takes back the last commit. Each checks that the checkout is still the one that the user saw.
import { commitError, isMade } from "../../../shared/git/commit-error.js";
import { FIRST } from "../model/history.js";
import { APART, HERE, KILLED, READ, STALE } from "../model/git.js";
import { CHECKOUT_CHANGED, CommitError } from "../model/words.js";
import { copyIndex } from "./commit-index.js";
import { checkConflicts, git, objectOf, stagedNow } from "./git.js";
import { unpushed } from "./history.js";
import { stageAll } from "./stage.js";

/** @import { Group } from "../../../shared/git/checkout/groups.js" */
/** @import { Branch } from "../model/branch.js" */
/** @import { At } from "./git.js" */
/** The raw staged diff is empty for Commit all, null for inconsistent Git reads.
 * @typedef {{ branch: Branch | null, staged: string | null, changed(): boolean }} Review */

const NOT_LAST = "The last commit changed. Look at the history again.";

/** The checkout can disappear and the parent can have the same branch and commit, even no commit. @param {At} at */
async function checkoutHead(at) {
  const out = await git(at, [...READ, "rev-parse", "--show-toplevel", "--verify", "--quiet", "HEAD^{commit}"], [1]);
  const prefix = at.root + "\n";
  if (!out.startsWith(prefix)) throw Error(CHECKOUT_CHANGED);
  return out.slice(prefix.length).trim();
}

/** @param {At} at */
const indexTree = async (at) => (await git(at, ["write-tree"])).trim();

/** Whether the checkout has the new index too. For Amend, an empty message keeps the old one.
 * @param {At} at @param {Awaited<ReturnType<typeof copyIndex>>} index @param {string} base @param {string} before @param {string} message @param {boolean} amend */
async function runCommit(at, index, base, before, message, amend) {
  const args = ["commit", ...(amend ? ["--amend"] : []), ...(message ? ["-m", withSubject(message)] : ["--no-edit"])];
  const r = await index.run(amend ? "amend" : "made", base, args).then((r) => {
    if (r.code === KILLED) throw Error("Git was stopped. A commit can take ten minutes.");
    return r;
  }).catch(async (e) => {
    // Too long, also for a hook that runs after the commit. Then the commit is there.
    if (!await objectOf(at, "HEAD").then((now) => isMade((args) => git(at, [...READ, ...args]), now, before, message, amend)).catch(() => false)) throw e;
    return { code: APART, stdout: "", stderr: "" };
  });
  if (r.code === STALE) throw Error(CHECKOUT_CHANGED);
  if (r.code !== 0 && r.code !== APART) throw new CommitError(commitError(r));
  return r.code === 0;
}

/** The message for Git, which ends a subject only at an empty line. @param {string} message */
const withSubject = (message) => message.replace(/^([^\n]*)\n(?=[^\n]*\S)/, "$1\n\n");

/** Recheck the snapshot shown before the question, even when no watch fired.
 * @param {At} at @param {Review | undefined} review @param {string} head */
async function checkBranch(at, review, head) {
  const branch = review?.branch;
  if (review && !branch) throw Error("Git cannot check the branch. Look at the changes again.");
  const ref = (await git(at, [...READ, "symbolic-ref", "-q", "HEAD"], [1])).trim();
  if (branch && (ref !== (branch.branch ? "refs/heads/" + branch.branch : "") || head !== (branch.commit ?? ""))) {
    throw Error("The branch changed. Look at the changes again.");
  }
  return ref;
}

/** @param {At} at @param {string} message @param {{all?: boolean, review?: Review, amend?: string, staged?: string}} options */
async function commitIndex(at, message, { all, review, amend, staged = review?.staged }) {
  const head = await checkoutHead(at), ref = await checkBranch(at, review, head);
  if (amend && amend !== head) throw Error(NOT_LAST);
  if (review?.changed()) throw Error(CHECKOUT_CHANGED);
  const index = await copyIndex(at, ref, head);
  let leave = false; // its folder is gone already, or stays for the user
  try {
    const selected = await stagedNow(index.at);
    if (all && selected) {
      await checkConflicts(index.at);
      throw Error("Some files are staged by now. Look at the list again.");
    }
    if (!all && (review && !amend && !staged || staged !== undefined && selected !== staged)) throw Error("The staged changes are not the same any more. Look at them again.");
    const base = await indexTree(index.at);
    if (all) await stageAll(index.at);
    const prepared = all ? await indexTree(index.at) : base;
    let failure;
    try {
      if (await runCommit(at, index, base, head, message, Boolean(amend))) {
        leave = true;
        return;
      }
    } catch (e) {
      failure = e instanceof Error ? e : Error(String(e));
    }
    try {
      // A failed Commit all must return only the hook's changes. In every
      // other case the full index can replace the original if it is unchanged.
      await index.apply(failure ? "failed" : amend ? "amend" : "made", failure ? prepared : base, !failure || !all);
    } catch {
      leave = true;
      const note = `Git could not combine the staged changes. The separate index is in ${index.dir}/index.`;
      if (!failure) return `The commit was made. ${note}`;
      failure.message += "\n" + note;
    }
    if (failure) throw failure;
  } finally {
    if (!leave) await index.close();
  }
}

/** @param {At} at @param {string} message @param {Group} what @param {Review} [review] */
export const commit = (at, message, what, review) => commitIndex(at, message, { all: what !== "staged", review });

/** Undo and Amend replace the last commit, so it must still be the one that the user saw, and nobody else can have it. @param {At} at @param {string} id */
async function checkLast(at, id) {
  const { exec, root, on } = at;
  const marks = `for mark in rebase-merge rebase-apply sequencer MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do
  if [ -e "$(git ${HERE} rev-parse --git-path "$mark")" ]; then printf %s "$mark"; exit 0; fi
done`;
  const mark = (await exec("sh", ["-c", marks], { cwd: root, on })).stdout;
  if (mark) throw Error(`Finish the current Git operation first (${mark}).`);
  if (await objectOf(at, "HEAD") !== id) throw Error(NOT_LAST);
  if (!(await unpushed(at, id, 1)).has(id)) throw Error("This commit is already on a remote. Make a new commit instead.");
}

/** Takes the last commit back and leaves its changes staged. @param {At} at @param {string} id @returns {Promise<string>} its message */
export async function undo(at, id) {
  await checkLast(at, id);
  await checkConflicts(at); // as from a stash
  const before = await objectOf(at, `${id}~1`);
  if (!before) throw Error(FIRST);
  const message = await git(at, [...READ, "log", "--no-show-signature", "-n", "1", "--format=%B", id]);
  // An agent can commit at any moment. Git moves HEAD only if it is still at this commit.
  await git(at, ["update-ref", "-m", "undo: back to the commit before", "HEAD", before, id]).catch(async (e) => {
    throw await objectOf(at, "HEAD") === id ? e : Error(NOT_LAST);
  });
  return message.trim();
}

/** Puts the staged changes, and a new message if there is one, in the last commit.
 * @param {At} at @param {string} id @param {string} message @param {string} staged from stagedNow @param {Omit<Review, "staged">} [review] */
export async function amend(at, id, message, staged, review) {
  await checkLast(at, id);
  return commitIndex(at, message, { amend: id, staged, review: review && { ...review, staged } });
}
