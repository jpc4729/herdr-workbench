// What the panel asks Git to do. Each function gets `at`, the checkout and the
// way to run a program there, so that the tests use real repositories. A path
// from Git can have any character, and it can be a folder that hides other
// files. So the index commands here take exact paths, and never a pattern.
import { commitError, isMade } from "../../../shared/git/commit-error.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { HERE, STALE, copyIndex } from "./commit-index.js";
import { EDGE } from "../diff/diff.js";
import { bodyOf, changePatch, headOf, withoutChange } from "../diff/patch.js";

/** @typedef {{ exec: typeof import("herdr").exec, root: string, on: string | null }} At */
/** The files of this Mac. `write` replaces only `expected`. @typedef {{ read: (path: string) => Promise<string | null>, write: (path: string, text: string, expected: string) => Promise<unknown> }} Disk */
/** @import { Group } from "../../../shared/ui/lists/changed-files.js" */
/** @import { Conflict } from "../../../shared/git/menu.js" */
/** @typedef {{ group: Group, path: string }} Row */
/** One path in `git status`: the letters of the index and of the folder, "." for no change. @typedef {{ raw: string, index: string, work: string, untracked: boolean, conflict: boolean, submodule: string }} Entry */
/** @typedef {{ id: string, parents: string[], author: string, at: number, subject: string, pushed: boolean }} Commit */

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
// The last one keeps the mark of an empty line, which the reader of a diff counts.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "diff.suppressBlankEmpty=false"];
// The user's settings must not change what the reader of a diff expects.
const DIFF = ["-U3", "--full-index", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
const TIMEOUT = 60_000;
const PATCH_LIMIT = 40_000; // characters: Linux takes 128 KiB in one argument
const CHANGED = "The file changed since you chose this. Nothing was discarded.", MOVED = "The file changed since you chose this, so nothing happened. Look at the diff again.";
const WHOLE = "Use the row of the file in Git.";
const NOT_TEXT = `This file has a part that is not UTF-8 text. ${WHOLE}`;
export const FIRST = "This is the first commit, so there is none to go back to. Amend it instead.";
const NOT_LAST = "The last commit changed. Look at the history again.";
const NESTED = "This folder is a Git repository of its own. Open it in a terminal.";

/** @param {At} at @param {string[]} args @param {number[]} [allowed] exit codes that are an answer too */
async function git({ exec, root, on }, args, allowed = []) {
  const r = await exec("git", [HERE, ...args], { cwd: root, on, timeout: TIMEOUT });
  if (r.code !== 0 && !allowed.includes(r.code)) throw Error(gitError(r, args.find((arg) => /^[a-z][a-z-]+$/.test(arg))));
  return r.stdout;
}

/** The end of what a hook and Git printed. */
export class CommitError extends Error {}

/** The raw staged diff is empty for Commit all, null for inconsistent Git reads.
 * @typedef {{ branch: import("../view/branch.js").Branch | null, staged: string | null, changed(): boolean }} Review */

/** The checkout can disappear and the parent can have the same branch and commit, even no commit. @param {At} at */
async function checkoutHead(at) {
  const out = await git(at, [...READ, "rev-parse", "--show-toplevel", "--verify", "--quiet", "HEAD^{commit}"], [1]);
  const prefix = at.root + "\n";
  if (!out.startsWith(prefix)) throw Error("The checkout changed. Look at the changes again.");
  return out.slice(prefix.length).trim();
}

/** @param {At} at */
const indexTree = async (at) => (await git(at, ["write-tree"])).trim();

/** For Amend, an empty message keeps the old one. @param {At} at @param {Awaited<ReturnType<typeof copyIndex>>} index @param {string} before @param {string} message @param {boolean} amend */
async function runCommit(at, index, before, message, amend) {
  const args = ["commit", ...(amend ? ["--amend"] : []), ...(message ? ["-m", withSubject(message)] : ["--no-edit"])];
  const r = await index.run(args).catch(async (e) => {
    // Too long, also for a hook that runs after the commit. Then the commit is there.
    if (!await objectOf(at, "HEAD").then((now) => isMade((args) => git(at, [...READ, ...args]), now, before, message, amend)).catch(() => false)) throw e;
    return { code: 0, stdout: "", stderr: "" };
  });
  if (r.code === STALE) throw Error("The checkout changed. Look at the changes again.");
  if (r.code !== 0) throw new CommitError(commitError(r));
}

/** The object that a name stands for, or "". @param {At} at @param {string} name */
const objectOf = async (at, name) => (await git(at, [...READ, "rev-parse", "--verify", "--quiet", `${name}^{commit}`], [1, 128])).trim();

/** What Git says about exactly this path now, or null for no change. @param {At} at @param {string} path @returns {Promise<Entry | null>} */
async function entryOf(at, path) {
  const out = await git(at, [...READ, "--literal-pathspecs", "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none", "--", path]);
  /** @type {Entry} */
  const entry = { raw: "", index: ".", work: ".", untracked: false, conflict: false, submodule: "" };
  for (const record of out.split("\0")) {
    const fields = record.split(" "), before = { "1": 8, u: 10, "?": 1 }[fields[0]];
    if (!before || fields.slice(before).join(" ") !== path) continue;
    entry.raw += `${record}\0`;
    if (fields[0] === "?") {
      entry.untracked = true;
      continue;
    }
    [entry.index, entry.work] = fields[1];
    entry.conflict = fields[0] === "u";
    if (fields[2].startsWith("S")) entry.submodule = fields[2];
  }
  return entry.raw ? entry : null;
}

/** Whether the folder has something with this name, also a link to nothing. @param {At} at @param {string} path */
async function onDisk({ exec, root, on }, path) {
  return (await exec("sh", ["-c", `[ -e "$1" ] || [ -L "$1" ]`, "changes", `${root}/${path}`], { on })).code === 0;
}

/** A click on a row of an old list must not mark a conflict as resolved: only a row in Conflicts asks before that. @param {Entry | null} entry @param {Row} row */
function checkRow(entry, { group }) {
  if (entry?.conflict && group !== "conflicts") throw Error("This file has a conflict now, so nothing happened. Look at it in Conflicts.");
}

/** @param {At} at @param {Row} row */
export async function stage(at, row) {
  const { path } = row;
  if (path.endsWith("/")) throw Error(NESTED);
  const entry = await entryOf(at, path);
  if (!entry) return;
  checkRow(entry, row);
  // Git can stage only the commit that a submodule is on.
  if (entry.submodule[1] === "." && entry.work === "M") throw Error("This submodule has changes of its own. Commit them there first.");
  await git(at, ["update-index", "--add", "--remove", "--replace", "--", path]);
}

/** @param {At} at @param {Row} row */
export async function unstage(at, row) {
  const { path } = row;
  checkRow(await entryOf(at, path), row);
  const head = await objectOf(at, "HEAD");
  const tree = head && await git(at, ["--literal-pathspecs", "ls-tree", "-z", "--full-tree", head, "--", path]);
  const old = /^(\d+) (blob|commit) (\w+)\t/.exec(tree);
  if (old) await git(at, ["update-index", "--add", "--replace", "--cacheinfo", `${old[1]},${old[3]},${path}`]);
  else await git(at, ["update-index", "--force-remove", "--", path]);
}

/**
 * What a discard would do, or an error that says why it cannot. `stamp` is
 * what the user saw, so that a later edit is not lost with it.
 * @param {At} at @param {Row} row
 */
export async function planDiscard(at, { group, path }) {
  if (path.endsWith("/")) throw Error(NESTED);
  const entry = await entryOf(at, path), staged = group === "staged";
  if (!entry || (staged ? entry.index === "." : entry.work === "." && !entry.untracked)) throw Error(CHANGED);
  if (entry.conflict) throw Error("Resolve the conflict first.");
  if (entry.submodule) throw Error("Discard the changes of a submodule in the submodule itself.");
  if (staged && entry.untracked) throw Error("A new file has the name of this deleted one. Unstage the deletion first.");
  // Git does not list a file that it ignores, nor one whose name differs only in capitals.
  if (staged && entry.index === "D" && await onDisk(at, path)) throw Error("This file is still in the folder, and a discard would replace it. Unstage the deletion instead.");
  // A file that no commit has goes to the Trash. " A" is from git add --intent-to-add.
  const trash = staged ? entry.index === "A" && entry.work !== "D" : entry.untracked || entry.work === "A";
  if (trash && at.on) throw Error("Herdr can move a new file to the Trash only on this Mac. Delete it in a terminal.");
  // With its filters, Git would hide an edit that it does not store. For a link, this reads the file that it leads to.
  const hash = await git(at, ["hash-object", "--no-filters", "--", path], [1, 128]);
  const link = (await at.exec("readlink", [`${at.root}/${path}`], { on: at.on })).stdout;
  // The index has the only copy, and the folder has none to move.
  const lost = staged && entry.index === "A" && entry.work === "D";
  return { trash, lost, partial: entry.index !== "." && entry.work !== "." && !entry.untracked, entry, stamp: entry.raw + hash + link };
}

/** @param {At} at @param {string} path */
async function moveToTrash(at, path) {
  const r = await at.exec("/usr/bin/trash", ["--stopOnError", `${at.root}/${path}`], { on: at.on });
  if (await onDisk(at, path)) throw Error(r.stderr.trim() || "The file could not go to the Trash.");
}

/** @param {At} at @param {Row} row @param {string} stamp from planDiscard */
export async function discard(at, row, stamp) {
  const { path } = row, plan = await planDiscard(at, row);
  if (plan.stamp !== stamp) throw Error(CHANGED);
  if (plan.trash) {
    await moveToTrash(at, path);
    if (!plan.entry.untracked) await git(at, ["update-index", "--force-remove", "--", path]);
    return;
  }
  if (row.group === "staged") await unstage(at, row);
  const now = row.group === "staged" ? await entryOf(at, path) : plan.entry;
  if (!now || now.work === "." || now.untracked) return;
  // Without -f, Git does not overwrite what took the place of a deleted file or of its folder.
  const replaces = now.work !== "D" && !(row.group === "staged" && plan.entry.index === "D");
  await git(at, ["checkout-index", "-u", ...(replaces ? ["-f"] : []), "--", path]);
}

/** @param {At} at */
async function checkConflicts(at) {
  // `add` would take a file with conflict marks as resolved, and `reset` would drop the other side.
  if (await git(at, [...READ, "ls-files", "--unmerged", "-z"])) throw Error("Resolve the conflicts first.");
}

/** @param {At} at */
export async function stageAll(at) {
  await checkConflicts(at);
  // Git would store only a link to it. Its row says the same.
  const nested = (await git(at, [...READ, "ls-files", "--others", "--exclude-standard", "-z"])).split("\0").find((path) => path.endsWith("/"));
  if (nested) throw Error(`${nested} is a Git repository of its own. Stage the other files one by one.`);
  await git(at, ["-c", "add.ignoreErrors=false", "add", "-A"]).catch((e) => {
    throw /adding files failed/.test(String(e)) ? Error("Git cannot read one of the files. Stage them one by one to see which.") : e;
  });
}

/** @param {At} at */
export async function unstageAll(at) {
  await checkConflicts(at);
  await git(at, ["reset", "-q", "--", "."]);
}

/** The diff of a changed file, if it is still the one that the user saw. @param {At} at @param {Row & { status: string }} row @param {string} seen */
async function seenDiff(at, row, seen) {
  const entry = await entryOf(at, row.path), letter = row.group === "staged" ? entry?.index : entry?.work;
  if (entry?.submodule || letter === "T") throw Error(`A submodule or a file that became a link has only one change. ${WHOLE}`);
  // A file that is new or gone by now has another kind of patch.
  if (letter === "D") throw Error(`This file was deleted. ${WHOLE}`);
  if (letter !== "M" || entry.conflict) throw Error(MOVED);
  const diff = await fileDiff(at, row);
  if (!seen || bodyOf(diff) !== seen || headOf(diff).some((line) => /^(new|deleted) file mode /.test(line))) throw Error(MOVED);
  return diff;
}

/** After the whole match: the objects of both sides, and the mode if it is the same. @param {string} diff */
export const sidesOf = (diff) => /^index (\w+)\.\.(\w+)(?: (\d+))?$/.exec(headOf(diff).find((line) => line.startsWith("index "))) ?? [];

/**
 * Stages or unstages one change of a changed file.
 * @param {At} at @param {Row & { status: string }} row @param {string} seen the diff that the user saw, from its first change on @param {number} number of the change, from 0
 */
export async function toggleChange(at, row, seen, number) {
  const diff = await seenDiff(at, row, seen), back = row.group === "staged", patch = changePatch(diff, number, back), [, old, next] = sidesOf(diff);
  if (/[\0\ufffd]/.test(patch)) throw Error(NOT_TEXT);
  if (patch.length > PATCH_LIMIT) throw Error(`This change is too large to take alone. ${WHOLE}`);
  // Herdr gives a program no input, so a shell does. Git looks for the lines
  // also at other places, so the index must have the file of this diff.
  const script = `patch=$1 object=$2 path=$3; shift 3
[ "$(git ${HERE} --literal-pathspecs ls-files -s -- "$path" | cut -d " " -f 2)" = "$object" ] || exit ${STALE}
printf %s "$patch" | git ${HERE} "$@"`;
  const args = ["-c", "apply.ignoreWhitespace=no", "apply", "--cached", "--whitespace=nowarn", ...(back ? ["-R"] : []), "-"];
  const r = await at.exec("sh", ["-c", script, "changes", patch, back ? next : old, row.path, ...args], { cwd: at.root, on: at.on, timeout: TIMEOUT });
  if (r.code !== 0) throw Error(r.code === STALE ? MOVED : gitError(r, "apply"));
}

/**
 * Takes one change that is not staged out of its file. Git would write the
 * whole file again, so this writes it, and only over the text that it read.
 * @param {At & Disk} at @param {Row & { status: string }} row @param {string} seen as for toggleChange @param {number} number
 */
export async function discardChange(at, row, seen, number) {
  const path = `${at.root}/${row.path}`, text = await at.read(path), diff = await seenDiff(at, row, seen);
  const [, old, , mode] = sidesOf(diff);
  if (mode === "120000") throw Error(`A link has only one change. ${WHOLE}`);
  const [stored, plain] = await Promise.all([[], ["--no-filters"]].map((how) => git(at, ["hash-object", ...how, "--", row.path])));
  // Its old lines can have another form in the folder too, such as a secret that Git must not store.
  const [out, inside] = await Promise.all([["--filters", `--path=${row.path}`], ["blob"]].map((how) => git(at, [...READ, "cat-file", ...how, old])));
  if (stored !== plain || out !== inside) throw Error(`Git changes this file when it stores it, such as its line ends, so one change cannot go alone. ${WHOLE}`);
  if (inside.includes("\ufffd")) throw Error(NOT_TEXT); // its old lines would come back broken
  const next = text === null ? null : withoutChange(text, diff, number);
  if (next === null || await at.read(path) !== text) throw Error(MOVED);
  await at.write(path, next, text);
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
  if (review?.changed()) throw Error("The checkout changed. Look at the changes again.");
  const index = await copyIndex(at, ref, head);
  let keep = false;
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
      await runCommit(at, index, head, message, Boolean(amend));
    } catch (e) {
      failure = e instanceof Error ? e : Error(String(e));
    }
    try {
      // A failed Commit all must return only the hook's changes. In every
      // other case the full index can replace the original if it is unchanged.
      await index.apply(failure ? "failed" : amend ? "amend" : "made", failure ? prepared : base, !failure || !all);
    } catch {
      keep = true;
      const note = `Git could not combine the staged changes. The separate index is in ${index.dir}/index.`;
      if (!failure) return `The commit was made. ${note}`;
      failure.message += "\n" + note;
    }
    if (failure) throw failure;
  } finally {
    if (!keep) await index.close();
  }
}

/** @param {At} at @param {string} message @param {Group} what @param {Review} [review] */
export const commit = (at, message, what, review) => commitIndex(at, message, { all: what !== "staged", review });

const STOPPED = `cd -- "$(git ${HERE} rev-parse --git-dir)" || exit
if [ -e MERGE_HEAD ]; then printf merge; elif [ -e rebase-merge/head-name ] || [ -e rebase-apply/rebasing ]; then printf rebase; fi`;
/** The merge or the rebase that waits here, or null. @param {At} at @returns {Promise<Conflict["op"] | null>} */
export async function stoppedIn({ exec, root, on }) {
  const op = (await exec("sh", ["-c", STOPPED, "changes"], { cwd: root, on })).stdout;
  return op === "merge" || op === "rebase" ? op : null;
}

const SMALL = 512; // blocks of 512 bytes: the panel counts at each refresh, so a large file has no count
// grep counts a last line without an end too, and nothing in a file that is not text.
const COUNT = `export LC_ALL=C; find "$@" -prune -type f -size -${SMALL} -exec grep -IHc "" {} + 2>/dev/null; :`;
/** How many lines each new file has. One that is large, a link, not text or with a line break in its name is not in it. @param {At} at @param {string[]} paths @returns {Promise<Map<string, number>>} */
export async function newLines({ exec, root, on }, paths) {
  if (!paths.length) return new Map();
  // Without it, such as with too many long paths for one command, the list has no counts, but it still shows.
  const { stdout } = await exec("sh", ["-c", COUNT, "changes", ...paths.map((path) => `./${path}`)], { cwd: root, on, timeout: TIMEOUT }).catch(() => ({ stdout: "" }));
  return new Map([...stdout.matchAll(/^\.\/(.+):(\d+)$/gm)].map(([, path, lines]) => [path, Number(lines)]));
}

/** Where a file still has the marks of a conflict: the first line and the last one, or null. Only these count, because a line of “=” can also be below a title. @param {string} text */
export function markedLines(text) {
  const lines = text.split("\n"), first = lines.findIndex((line) => EDGE.test(line));
  return first < 0 ? null : { first: first + 1, last: lines.findLastIndex((line) => EDGE.test(line)) + 1 };
}

/** Earlier messages of this repository, the newest first. @param {At} at @returns {Promise<string[]>} */
export async function messages(at) {
  if (!await objectOf(at, "HEAD")) return [];
  const out = await git(at, [...READ, "log", "--no-show-signature", "-z", "-n", "100", "--format=tformat:%B", "HEAD"]);
  return [...new Set(out.split("\0").map((text) => text.trim()).filter(Boolean))];
}

/** The commits that no remote has, as far as the last fetch shows. @param {At} at @param {string} from @param {number} count */
async function unpushed(at, from, count) {
  const upstream = await objectOf(at, "@{upstream}"); // it can be a local branch
  const out = await git(at, [...READ, "rev-list", "-n", String(count), from, "--not", "--remotes", ...(upstream ? [upstream] : [])]);
  return new Set(out.split("\n").filter(Boolean));
}

/** The last commits. @param {At} at @param {number} count @returns {Promise<{ commits: Commit[], more: boolean }>} */
export async function history(at, count) {
  const head = await objectOf(at, "HEAD");
  if (!head) return { commits: [], more: false };
  const [out, local] = await Promise.all([
    git(at, [...READ, "log", "--no-show-signature", "-z", "-n", String(count + 1), "--format=tformat:%H%x00%P%x00%an%x00%at%x00%s", head]),
    unpushed(at, head, count + 1),
  ]);
  const fields = out.split("\0"), commits = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [id, parents, author, seconds, subject] = fields.slice(i, i + 5);
    commits.push({ id, parents: parents.split(" ").filter(Boolean), author, at: Number(seconds) * 1000, subject, pushed: !local.has(id) });
  }
  return { commits: commits.slice(0, count), more: commits.length > count };
}

// Undo and Amend replace the last commit, so it must still be the one that the
// user saw, and nobody else can have it.
/** @param {At} at @param {string} id */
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

/** The staged changes as text, to see if they changed. @param {At} at */
export const stagedNow = (at) => git(at, [...READ, "diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none"]);

/** Puts the staged changes, and a new message if there is one, in the last commit.
 * @param {At} at @param {string} id @param {string} message @param {string} staged from stagedNow @param {Omit<Review, "staged">} [review] */
export async function amend(at, id, message, staged, review) {
  await checkLast(at, id);
  return commitIndex(at, message, { amend: id, staged, review: review && { ...review, staged } });
}

/** The arguments for the added and removed lines of a group. @param {Group} group */
export const countArgs = (group) => [...READ, "diff", ...(group === "staged" ? ["--cached"] : []), "--numstat", "-z", "--no-renames"];

/** Whether the index has this path. @param {At} at @param {string} path */
export const isTracked = async (at, path) => (await git(at, [...READ, "--literal-pathspecs", "ls-files", "-z", "--", path])).split("\0").includes(path);

/** The diff of one row that is not a new file. @param {At} at @param {Row & { status: string }} row @param {boolean} [raw] */
export function fileDiff(at, { group, path, status }, raw = false) {
  // For a conflict, a plain diff has two columns of marks. Compare with the last commit.
  const from = group === "staged" ? ["--cached"] : status === "!" ? ["HEAD"] : [];
  const identity = raw ? ["--raw", "-z", "--no-abbrev", "--ignore-submodules=none", "--patch"] : [];
  return git(at, [...READ, "--literal-pathspecs", "diff", ...from, "--no-renames", ...identity, ...DIFF, "--", path]);
}

/** The diff of a commit, for a merge with its first parent. @param {At} at @param {string} id */
export const commitDiff = (at, id) => git(at, [...READ, "-c", "log.showRoot=true", "show", "--no-show-signature", "--format=", "-m", "--first-parent", "-M", "-p", ...DIFF, id]);
