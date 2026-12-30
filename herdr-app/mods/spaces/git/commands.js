// The Git arguments of the sidebar, its commit flow and its worktree commands, and what their output says.
// It runs nothing: io.js does.
/** @import { Target } from "../../../shared/git/prs.js" */
/** For a branch without an upstream: the remote that Push publishes its commit to, or `block`, why it cannot. @typedef {{remote: string | null, block: string, commit?: string}} Publish */
/** @typedef {ReturnType<typeof import("../../../shared/git/state.js").gitState> & {common: string, gitDir: string, conflict: {op: string, files: number}, publish?: Publish | null, dirty?: boolean, prTarget?: Target}} Git */
/** @typedef {ReturnType<typeof repoConfig>} Config */
/** @typedef {{dirty: boolean, stash: string, stashSha: string}} Facts */
/** @typedef {{op: string, path: string, gitDir?: string, progress?: string}} Operation */
/** @typedef {{op: string, error: string, at: number, stamp?: string}} Failure */
/** @typedef {{at: string, repo: string, path: string, argv: string[], code: number, ms: number, stdout?: string, stderr?: string}} LogEntry */

// The arguments of `env` for a git run that cannot wait on a password prompt.
/** @param {string[]} args */
export const gitArgv = (args) => ["GIT_TERMINAL_PROMPT=0", "git", ...args];

// A checkout's counts come from these local ref reads, with no network: its
// repo's common git folder (which the sidebar watches), its branch (empty when
// detached), and then trackArgs on that branch.
export const GIT_READS = {
  common: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  head: ["symbolic-ref", "-q", "HEAD"],
};

// The arguments of git that fetch every remote of a repo. Unless the user set
// core.sshCommand (`sshSet`), ssh fails rather than asking for a passphrase.
/** @param {boolean} sshSet */
export const fetchArgs = (sshSet) => [...sshArgs(sshSet), "fetch", "--all"];

// The ssh prefix of a network run, as in fetchArgs.
/** @param {boolean} sshSet */
export const sshArgs = (sshSet) => (sshSet ? [] : ["-c", "core.sshCommand=ssh -o BatchMode=yes"]);

/** Git asks the remote for the branches `refs`. @param {boolean} sshSet @param {string} remote @param {string[]} refs with refs/heads/ */
export const headsArgs = (sshSet, remote, ...refs) => [...sshArgs(sshSet), "ls-remote", "--heads", "--", remote, ...refs];
/** The commit of each branch in the output of headsArgs. @param {string} out @returns {Map<string, string>} */
export const remoteHeads = (out) => new Map(out.split("\n").filter(Boolean).map((row) => {
  const [id, ref] = row.split("\t");
  return [ref, id];
}));

/**
 * Git publishes exactly this commit as `branch`, with no tags. `isNew`: the remote refuses if it has a branch of this name, also one that came a moment ago.
 * @param {boolean} sshSet @param {{ remote: string, branch: string, commit: string, isNew: boolean }} target
 */
export function publishArgs(sshSet, { remote, branch, commit, isNew }) {
  const ref = `refs/heads/${branch}`;
  // An empty lease needs the branch to be absent at the server.
  return [...sshArgs(sshSet), "-c", `remote.${remote}.mirror=false`, "push", ...(isNew ? [`--force-with-lease=${ref}:`] : []),
    "--no-follow-tags", "--recurse-submodules=check", "--", remote, `${commit}:${ref}`];
}
/** The branch follows what was published. @param {{ remote: string, branch: string }} target */
export const followArgs = ({ remote, branch }) => ["branch", `--set-upstream-to=refs/remotes/${remote}/${branch}`, "--", branch];

/** After a push whose followArgs failed, such as in a clone that fetches only one branch. @param {string} target such as origin/main */
export const notFollowing = (target) => `Pushed, but Git could not set the upstream to ${target}.`;

// The arguments of git for each operation on a checkout: the network ones
// take sshArgs as fetchArgs does.
/** @param {string} op @param {boolean} sshSet @param {Git["pushTarget"]} [pushTarget] */
export function opArgs(op, sshSet, pushTarget) {
  if (op === "pull") return [...sshArgs(sshSet), op];
  if (op === "push") {
    if (!pushTarget) throw new Error("The upstream is not a remote branch.");
    const { remote, remoteRef, commit } = pushTarget;
    return [...sshArgs(sshSet), "push", "--no-follow-tags", "--", remote, `${commit}:${remoteRef}`];
  }
  if (op === "stash") return ["stash", "push"];
  if (op === "pop") return ["stash", "pop"];
  if (op === "abort-merge") return ["merge", "--abort"];
  if (op === "abort-rebase") return ["rebase", "--abort"];
  throw new Error(`no git operation ${op}`);
}

// The arguments of git that print a repo's ssh command and pull
// keys, each "name\nvalue\0" (git lowers the names), or "name\0" for a bare
// boolean. It exits 1 when none is set.
export const CONFIG_ARGS = ["config", "-z", "--get-regexp", "^(core\\.sshcommand|pull\\.rebase|pull\\.ff)$"];

const AUTOFETCH_MINUTES = 10;

/** @param {string} value */
const gitFalse = (value) => value != null && ["false", "no", "off", "0", ""].includes(value.trim().toLowerCase());

// The output of CONFIG_ARGS: `ssh` whether core.sshCommand is set, `rebase`
// whether pull rebases (pull.rebase set to anything but false), and `ffOnly`
// whether pull only fast-forwards (pull.ff=only without rebase). The last value
// of a key wins, as in git.
/** @param {string} out */
export function repoConfig(out) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const item of (out ?? "").split("\0")) {
    if (!item) continue;
    const nl = item.indexOf("\n");
    values[nl < 0 ? item : item.slice(0, nl)] = nl < 0 ? null : item.slice(nl + 1);
  }
  const rebase = "pull.rebase" in values && !gitFalse(values["pull.rebase"]);
  return {
    ssh: "core.sshcommand" in values,
    rebase,
    ffOnly: !rebase && values["pull.ff"]?.trim().toLowerCase() === "only",
  };
}

// Whether a git read that started at `since` reads its checkout's config again:
// `entry` is the checkout's last config read, { at } when it started, or null.
/** @param {{at:number}} entry @param {number} since */
export const configDue = (entry, since) => !entry || entry.at < since;

// Only an explicit opt-in in Workbench can start a background fetch.
/** @param {{autofetch?: boolean, minutes?: number}} preferences @param {number} last @param {number} now */
export function autoFetchDue(preferences, last, now) {
  if (preferences?.autofetch !== true) return false;
  const { minutes } = preferences;
  const interval = Number.isInteger(minutes) && minutes > 0 ? minutes : AUTOFETCH_MINUTES;
  return now - last >= interval * 60_000;
}

const LOG_OUTPUT = 8192;
const LOG_LINES = 500;
// readTextFile reads at most 1 MiB, and a character is at most 4 bytes.
const LOG_CHARS = 250_000;

// One operation's log line, the JSON object the Output tab reads: `at`, when it
// started (ISO), `repo`, `path`, the checkout it ran in, `argv`, `code`, `ms`,
// and `stdout` and `stderr` cut to their first 8 KB.
/** @param {LogEntry} entry */
export function logLine({ at, repo, path, argv, code, ms, stdout, stderr }) {
  /** @param {string} s */
  const cut = (s) => (s ?? "").slice(0, LOG_OUTPUT);
  return JSON.stringify({ at, repo, path, argv, code, ms, stdout: cut(stdout), stderr: cut(stderr) });
}

// The log's text, `text` (null for none), with `line` after it, keeping the
// newest LOG_LINES lines within LOG_CHARS.
/** @param {string} text @param {string} line */
export function appendLog(text, line) {
  const lines = [...(text ?? "").split("\n").filter(Boolean), line].slice(-LOG_LINES);
  let size = lines.reduce((n, l) => n + l.length + 1, 0);
  while (lines.length > 1 && size > LOG_CHARS) size -= lines.shift().length + 1;
  return `${lines.join("\n")}\n`;
}

// A checkout's git folder, which holds what a pull that stopped left behind.
// GIT_READS.common is its repo's.
export const GIT_DIR_ARGS = ["rev-parse", "--absolute-git-dir"];
// Both folders in one read: the repo's, then the checkout's.
export const GIT_DIRS_ARGS = [...GIT_READS.common, "--absolute-git-dir"];

// The two folders in the output of GIT_DIRS_ARGS, null when it does not split.
// A path can hold a line break, so split where the second folder repeats the
// first: a checkout uses its repo's folder, or worktrees/<id> in it when linked.
/** @param {string} stdout */
export function gitDirs(stdout) {
  const [, common, gitDir] = stdout.match(/^([^]+)\n(\1(?:\/worktrees\/[^/]+)?)\n$/) ?? [];
  return common ? { common, gitDir } : null;
}

// The repo's worktrees, the main one first, each line followed by "\0".
export const MAIN_WORKTREE_ARGS = ["worktree", "list", "--porcelain", "-z"];
// The main worktree's path in the output of MAIN_WORKTREE_ARGS, "" for none.
/** @param {string} stdout */
export function mainWorktree(stdout) {
  const first = stdout.split("\0")[0];
  return first.startsWith("worktree ") ? first.slice("worktree ".length) : "";
}

// Whether the changed paths of a git folder watch are only the cookies that
// git status writes with core.fsmonitor, which change no ref.
/** @param {string[]} paths */
export const fsmonitorOnly = (paths) => paths.length > 0 && paths.every((p) => p.includes("/fsmonitor--daemon/"));

// The files with conflicts, each followed by "\0".
export const CONFLICT_ARGS = ["diff", "--name-only", "--diff-filter=U", "-z"];
// A checkout's changes to tracked files, which Stash takes; run with
// GIT_OPTIONAL_LOCKS=0 so that it writes nothing.
export const STATUS_ARGS = ["status", "--porcelain", "--untracked-files=no"];
// The repo's newest stash: its commit and subject, such as "WIP on main:
// 413ad5d 1", split by a tab.
export const STASH_ARGS = ["stash", "list", "-1", "--format=%H%x09%gs"];

// The newest stash from the output of STASH_ARGS: { sha, subject }, both ""
// for none.
/** @param {string} out */
export function newestStash(out) {
  const line = (out ?? "").split("\n")[0];
  const tab = line.indexOf("\t");
  return tab < 0 ? { sha: "", subject: "" } : { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
}

// `git stash pop` takes only stash@{n}, not a commit. Another checkout
// can replace the newest stash while the menu or confirmation is open.
/** @param {string} selected @param {string} newest */
export const stashMoved = (selected, newest) =>
  selected === newest ? null : "The newest stash changed since it was checked. Open the menu again.";

// The commits that a pull brought in, counted after it: those of the
// upstream that HEAD before the pull, `before` (null on an unborn branch),
// lacked. A merge commit or rebased local commits do not count.
/** @param {string} before */
export const incomingArgs = (before) => ["rev-list", "--count", before ? `${before}..@{upstream}` : "@{upstream}"];

// What a read of a checkout's git must change for an action's failure there
// to go: its branch, upstream, counts and stopped pull.
/** @param {Git} git */
const gitStamp = (git) => JSON.stringify(git && [git.branch, git.upstream, git.gone, git.behind, git.ahead, git.conflict]);

// A checkout's failed action { op, error, at, stamp } after a read of its git
// `git` that started at `readAt`: the first read after the failure takes its
// gitStamp, and a later read with another one drops it (null), as when the
// user fixed it in a terminal. A read from before the failure changes nothing.
/** @param {Failure} failed @param {Git} git @param {number} readAt */
export function failureAfterRead(failed, git, readAt) {
  if (!failed || readAt < failed.at) return failed;
  const stamp = gitStamp(git);
  if (failed.stamp === undefined) return { ...failed, stamp };
  return failed.stamp === stamp ? failed : null;
}

// The branch a stash subject names, from "WIP on <branch>: …" (git stash) or
// "On <branch>: …" (git stash -m); null for none.
/** @param {string} subject */
export const stashBranch = (subject) => /^(?:WIP on|On) (.+?): /.exec(subject ?? "")?.[1] ?? null;
