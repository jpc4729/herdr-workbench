// The sidebar keeps this review in memory and owns the repo lock. Only the
// selected action can write. The dialog supplies the message and new branch.
import { errorText, exceptionMessage } from "../../../../shared/errors.js";
import { HOOKS_TIMEOUT, commitError, isMade } from "../../../../shared/git/commit-error.js";
import { CONFIG_ARGS, repoConfig } from "../../../../shared/git/config.js";
import { followed, followedArgs, gitError, gitState, publishTarget, trackArgs } from "../../../../shared/git/checkout/state.js";
import { GIT_READS, STASH_ARGS, gitArgv, newestStash } from "../checkout/commands.js";
import { checkNew, follow, headsArgs, publishArgs, remoteHeads } from "./publish.js";
import { projects, srcRepo, worktreeFolder } from "../../../../shared/paths.js";
import { branchError } from "../../../../shared/git/branch-name.js";
import { githubRepo } from "../../../../shared/git/pull/github.js";
import { needsApproval, wtArgv, wtError } from "../worktree/request.js";

/** @import { Letter } from "../../../../shared/git/checkout/letters.js" */
/** @typedef {typeof import("herdr").exec} Exec */
/** @typedef {Awaited<ReturnType<typeof reviewFinish>>} Snapshot */
/** @typedef {(path: string, gitDir: string) => Promise<void>} Guard */
/** @typedef {{action: string, message: string, branch?: string}} FinishRequest */

const READ = { timeout: 10_000, optionalLocks: false };
const LOCAL = { timeout: 60_000, optionalLocks: true };
const NETWORK = { timeout: 120_000, optionalLocks: true };
const HOOKS = { timeout: HOOKS_TIMEOUT, optionalLocks: true };
const CHANGED = "The checkout or its changes no longer match. Review the branch again.";
const HOOK_LINES = 10; // of a failed commit, because a toast has little room
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
/** @param {string} s */
const line = (s) => s.replace(/\n$/, "");

/** Where `runFinish` stopped. `committed`: whether there is a new commit, or null if Git did not say. `path`: the checkout that has the changes. */
export class FinishError extends Error {
  /** @param {string} message @param {{ committed: boolean | null, path: string, recovery: string }} state */
  constructor(message, { committed, path, recovery }) {
    super(message);
    this.committed = committed;
    this.path = path;
    /** What the log can have: the output of a hook can contain credentials. */
    this.recovery = recovery;
  }
}

/** @param {Exec} exec @param {string} cwd @param {string[]} args @param {typeof READ} options */
function runGit(exec, cwd, args, { timeout, optionalLocks }) {
  const env = ["LC_ALL=C", ...(optionalLocks ? [] : ["GIT_OPTIONAL_LOCKS=0"])];
  return exec("env", [...env, ...gitArgv(args)], { cwd, timeout });
}

/** @param {Exec} exec @param {string} cwd @param {string[]} args @param {typeof READ} [options] @param {number[]} [allowed] */
async function git(exec, cwd, args, options = READ, allowed = []) {
  const r = await runGit(exec, cwd, args, options);
  if (r.code !== 0 && !allowed.includes(r.code)) throw new Error(gitError(r, args[0]));
  return line(r.stdout);
}

/** @param {string | null} from @param {string | null} to @returns {Letter | null} */
const letterOf = (from, to) => from === to ? null : !from ? "A" : !to ? "D" : "M";

// Porcelain v2 gives the index blob IDs but omits those of working files.
// Hash the latter as Git would stage them, without writing blobs or following
// symlinks. Keep paths as separate arguments, including whitespace and '-'.
const WORKING = `set -eo pipefail
for marker in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD REBASE_HEAD rebase-merge rebase-apply sequencer BISECT_START index.lock; do
  if [[ -e "$1/$marker" ]]; then
    print -ru2 -- "Finish the current Git operation first ($marker)."
    exit 1
  fi
done
shift
files=()
for f; do
  if [[ -L "$f" ]]; then
    print -n '120000 '
    readlink -n -- "$f" | git hash-object --stdin
  elif [[ -f "$f" ]]; then
    if [[ -x "$f" ]]; then print 100755; else print 100644; fi
    files+=("$f")
  else
    print -ru2 -- "Cannot include a nested repository or special file: $f"
    exit 1
  fi
done
if (( $#files )); then git hash-object -- "$files[@]"; fi`;

/** @param {Exec} exec @param {string} path @param {string} gitDir */
async function changes(exec, path, gitDir) {
  const status = await git(exec, path, ["status", "--porcelain=v2", "--no-renames", "-z", "--untracked-files=all", "--ignore-submodules=none"]);
  if (status && !status.endsWith("\0")) throw new Error("Git returned an incomplete status.");
  /** @type {Map<string, {path: string, base: string, index: string, working?: string, untracked?: boolean}>} */
  const byPath = new Map();
  for (const row of status.split("\0").filter(Boolean)) {
    if (row.startsWith("u ")) throw new Error("Resolve the conflicts first.");
    if (row.startsWith("? ")) {
      const name = row.slice(2);
      // A file removed from the index can also be untracked.
      const item = byPath.get(name) ?? { path: name, base: null, index: null };
      byPath.set(name, { ...item, untracked: true, working: undefined });
      continue;
    }
    const match = row.match(/^1 (..) (....) (\d+) (\d+) (\d+) (\w+) (\w+) ([\s\S]+)$/);
    if (!match) throw new Error("Git returned an incomplete status.");
    const [, xy, sub, oldMode, mode, , oldHash, hash, name] = match;
    if (sub !== "N...") throw new Error("Finish changes in submodules separately.");
    const base = oldMode === "000000" ? null : oldMode + " " + oldHash;
    const index = mode === "000000" ? null : mode + " " + hash;
    const working = xy[1] === "." ? index : xy[1] === "D" ? null : undefined;
    byPath.set(name, { path: name, base, index, working });
  }
  const items = [...byPath.values()];
  const files = items.filter((item) => item.working === undefined);
  const ignoreMode = files.length && await git(exec, path, ["config", "--bool", "--get", "core.filemode"], READ, [1]) === "false";
  const result = await exec("zsh", ["-fc", WORKING, "zsh", gitDir, ...files.map((f) => f.path)], { cwd: path, timeout: LOCAL.timeout });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot check the working files.");
  const lines = line(result.stdout).split("\n");
  let next = files.length;
  files.forEach((file, i) => {
    let mode = lines[i];
    // With core.filemode off, Git keeps the indexed execute bit and defaults new files to 100644.
    if (ignoreMode && (mode === "100644" || mode === "100755")) mode = file.index?.startsWith("100755 ") ? "100755" : "100644";
    file.working = mode?.includes(" ") ? mode : mode + " " + lines[next++];
    if (!/^(100644|100755|120000) /.test(file.working) || !OID.test(file.working.slice(7))) throw new Error(CHANGED);
  });
  const entries = items.map(({ path, base, index, working, untracked }) => {
    const staged = letterOf(base, index), change = untracked ? "U" : letterOf(index, working);
    return { path, staged, changes: change ?? (staged ? null : "M") }; // Git listed it, so it is in one group
  });
  /** @param {"index" | "working"} key */
  const signature = (key) => items.filter((i) => i[key] !== i.base).map((i) => JSON.stringify([i.path, i[key]])).sort().join("\n");
  return {
    entries, files: entries.length, staged: entries.filter((e) => e.staged).length, untracked: entries.filter((e) => e.changes === "U").length,
    index: signature("index"), all: signature("working"), partial: items.some((i) => i.index !== i.base && i.index !== i.working),
  };
}

/** `remembered` is the remote of an earlier review, for a branch without an upstream. @param {Exec} exec @param {string} path @param {ReturnType<typeof gitState>} state @param {string | null} remembered */
async function destination(exec, path, state, remembered) {
  const { branch, commit, upstream, pushTarget, gone, behind } = state;
  const follows = upstream ? null : followed(await git(exec, path, followedArgs(branch), READ, [1]));
  const { remote, known, block } = upstream ? { remote: pushTarget?.remote, known: true, block: "" } : remembered && !follows ? { remote: remembered, known: false, block: "" }
    : publishTarget({ branch, commit, remotes: (await git(exec, path, ["remote"])).split("\n").filter(Boolean), follows });
  const target = remote ? remote + "/" + branch : null;
  const config = repoConfig(await git(exec, path, CONFIG_ARGS, READ, [1]));
  let pushBlock = null;
  let address = null;
  if (!remote || remote.startsWith("-")) pushBlock = block || "No remote is configured for this branch.";
  else if (upstream && pushTarget.remoteRef !== "refs/heads/" + branch) pushBlock = "The upstream has a different branch name.";
  else if (gone) pushBlock = "The upstream branch was deleted.";
  else if (behind) pushBlock = "The branch is behind its upstream. Update it first.";
  else {
    address = await git(exec, path, ["remote", "get-url", "--all", remote], READ, [2]);
    if (!address) pushBlock = "No remote is configured for this branch.";
    else if (address.includes("\n") || address !== await git(exec, path, ["remote", "get-url", "--push", "--all", remote])) {
      pushBlock = "Check the remote URL. Push and fetch need one matching destination.";
    }
  }
  const repo = githubRepo(address);
  const prBlock = pushBlock ?? (!repo ? "A pull request needs a GitHub remote." : !upstream ? "Publish the base branch first." : null);
  return { remote, known, target, repo, ssh: config.ssh, address, pushBlock, prBlock };
}

// Read only local state. Keep the private snapshot (including the effective
// remote URL) out of dialog props, notifications and shared state.
/** @param {Exec} exec @param {string} folder @param {string | null} [remembered] */
export async function reviewFinish(exec, folder, remembered = null) {
  const root = await git(exec, folder, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]);
  const [path, gitDir, common, extra] = root.split("\n");
  if (!common || extra != null) throw new Error("Cannot identify this checkout.");
  const ref = await git(exec, path, GIT_READS.head, READ, [1]);
  if (!ref.startsWith("refs/heads/")) throw new Error("Select a branch. HEAD is detached.");
  const track = await git(exec, path, trackArgs(ref));
  const head = track.split("\t")[4];
  if (!OID.test(head)) throw new Error("This branch needs its first commit.");
  const state = gitState(ref, track);
  const { branch, upstream, ahead, behind } = state;
  const tip = upstream && !state.gone ? await git(exec, path, ["rev-parse", "--verify", "@{upstream}"]) : null;
  const dest = await destination(exec, path, state, remembered);
  return { path, gitDir, common, head, branch, upstream, tip, ahead, behind, ...dest, ...await changes(exec, path, gitDir) };
}

/** @param {Snapshot} seen @param {Snapshot} now */
function sameCheckout(seen, now) {
  const fields = /** @type {const} */ (["path", "gitDir", "common", "branch", "upstream", "tip", "remote", "known", "address", "repo", "pushBlock"]);
  return fields.every((key) => seen[key] === now[key]);
}

// Stash can replace a directory with a tracked file, losing ignored files
// inside. Check both ends before moving, including a worktree hook's copies.
/** @param {Exec} exec @param {string} path @param {Snapshot["entries"]} entries */
async function checkIgnored(exec, path, entries) {
  const paths = await git(exec, path, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);
  if (paths && !paths.endsWith("\0")) throw new Error("Git returned an incomplete list of ignored files.");
  if (!paths) return;
  const fold = await git(exec, path, ["config", "--bool", "--get", "core.ignorecase"], READ, [1]) === "true";
  /** @param {string} p */
  const key = (p) => fold ? p.normalize("NFD").toLowerCase() : p;
  const changed = entries.map((e) => key(e.path));
  for (const item of paths.split("\0").filter(Boolean)) {
    const name = key(item.replace(/\/$/, ""));
    if (changed.some((file) => file === name || name.startsWith(file + "/") || file.startsWith(name + "/"))) {
      throw new Error("Moving changes could overwrite an ignored file in " + path + ".");
    }
  }
}

/** @param {Exec} exec @param {Snapshot} seen @param {Guard} [guard] @param {Snapshot["entries"]} [moving] */
async function fresh(exec, seen, guard, moving) {
  await guard?.(seen.path, seen.gitDir);
  if (moving) await checkIgnored(exec, seen.path, moving);
  const now = await reviewFinish(exec, seen.path, seen.remote);
  if (!sameCheckout(seen, now) || now.head !== seen.head || now.ahead !== seen.ahead || now.behind !== seen.behind
    || now.all !== seen.all || now.index !== seen.index || JSON.stringify(now.entries) !== JSON.stringify(seen.entries)) throw new Error(CHANGED);
}

/** @param {Exec} exec @param {Snapshot} source @param {string[]} refs */
const headsAt = (exec, { path, ssh, remote }, ...refs) => git(exec, path, headsArgs(ssh, remote, ...refs), NETWORK);

/** @param {Exec} exec @param {Snapshot} source @param {string} branch */
async function checkRemote(exec, source, branch) {
  const base = "refs/heads/" + source.branch;
  const name = "refs/heads/" + branch;
  const heads = remoteHeads(await headsAt(exec, source, base, name));
  if (heads.has(name)) throw new Error("The new branch already exists on the remote.");
  if (!heads.has(base)) throw new Error("Publish the base branch first.");
  if (source.tip !== heads.get(base)) throw new Error("The remote branch changed. Fetch it and review again.");
}

/** @param {Exec} exec @param {Snapshot} source @param {string} branch @param {string} [appDir] */
async function newWorktree(exec, source, branch, appDir) {
  const repo = appDir && srcRepo(source.path, appDir);
  const path = repo ? ["--path", worktreeFolder(projects(appDir) + repo, branch)] : [];
  const r = await exec("env", wtArgv(["switch", "-c", branch, "--base", "@", ...path, "--no-cd", "--format", "json"]), { cwd: source.path, timeout: NETWORK.timeout });
  if (r.code !== 0) throw new Error(needsApproval(r) ? "Approve the Worktrunk hooks in a terminal first." : wtError(r));
  const created = JSON.parse(r.stdout);
  if (!created.created_branch || created.branch !== branch || !created.path?.startsWith("/") || created.path === source.path) throw new Error("Worktrunk did not create a new checkout.");
  const target = await reviewFinish(exec, created.path, source.remote);
  if (target.branch !== branch || target.gitDir === source.gitDir || target.common !== source.common || target.head !== source.head
    || target.address !== source.address || target.upstream || target.files) throw new Error("The new checkout is not clean or no longer matches the base.");
  return target;
}

// Stashes are shared by worktrees. Verify our unique label, then always
// apply the immutable ID. Never pop or drop a backup, even after success.
/** @param {Exec} exec @param {Snapshot} source @param {Snapshot} target @param {Guard} [guard] */
async function move(exec, source, target, guard) {
  const label = "Herdr " + target.branch + " " + Date.now();
  await fresh(exec, target, guard, source.entries);
  await fresh(exec, source, guard, source.entries);
  await git(exec, source.path, ["stash", "push", "--include-untracked", "-m", label], LOCAL);
  const stash = newestStash(await git(exec, source.path, STASH_ARGS));
  if (!OID.test(stash.sha) || !stash.subject.endsWith(": " + label)) throw new Error("Find the backup named " + label + " in git stash list.");
  return stash.sha;
}

/** @param {Exec} exec @param {Snapshot} target @param {Guard} [guard] */
async function stageAll(exec, target, guard) {
  await git(exec, target.path, ["add", "--all"], LOCAL);
  await guard?.(target.path, target.gitDir);
  const added = await reviewFinish(exec, target.path, target.remote);
  if (!sameCheckout(target, added) || added.head !== target.head || added.index !== target.all || added.all !== target.all) throw new Error(CHANGED);
  return added;
}

// A different process can stage files between status and write-tree. Compare
// the immutable tree to the reviewed changes, including deletions and modes.
/** @param {Exec} exec @param {Snapshot} target @param {Guard} [guard] */
async function reviewedTree(exec, target, guard) {
  const tree = await git(exec, target.path, ["write-tree"], LOCAL);
  const raw = await git(exec, target.path, ["diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none", target.head, tree]);
  const rows = raw.split("\0");
  if (rows.pop() !== "" || rows.length % 2) throw new Error(CHANGED);
  const files = [];
  for (let i = 0; i < rows.length; i += 2) {
    const [, mode, , hash] = rows[i].split(" ");
    const value = mode === "000000" ? null : mode + " " + hash;
    files.push(JSON.stringify([rows[i + 1], value]));
  }
  if (files.sort().join("\n") !== target.index) throw new Error(CHANGED);
  if (await git(exec, target.path, ["write-tree"], LOCAL) !== tree) throw new Error(CHANGED);
  // The agent lookup can yield to another editor. Check Git again after it returns.
  await guard?.(target.path, target.gitDir);
  const current = await git(exec, target.path, ["rev-parse", "--symbolic-full-name", "HEAD"]);
  if (current !== "refs/heads/" + target.branch || await git(exec, target.path, ["rev-parse", "HEAD"]) !== target.head) throw new Error(CHANGED);
  if (guard && await git(exec, target.path, ["write-tree"], LOCAL) !== tree) throw new Error(CHANGED);
  return tree;
}

/**
 * Whether there is a commit after `git commit` failed, or null if nobody can say. Herdr rejects a command that takes too long, and the hook after the commit
 * can be the slow one. An agent can also commit meanwhile.
 * @param {Exec} exec @param {Snapshot} target @param {string} message
 */
async function committedAnyway(exec, target, message) {
  /** @param {string[]} args */
  const read = (args) => git(exec, target.path, args);
  try {
    const now = await read(["rev-parse", "HEAD"]);
    return now !== target.head && (await isMade(read, now, target.head, message) || null);
  } catch { return null; }
}

// Hooks can change the index or the branch. Only publish a commit whose
// tree, parent and checkout still match the review.
/** @param {Exec} exec @param {Snapshot} target @param {string} tree */
async function committedHead(exec, target, tree) {
  const [commit, actual, parent] = (await git(exec, target.path, ["show", "-s", "--format=%H%x09%T%x09%P", "HEAD"])).split("\t");
  const current = await git(exec, target.path, GIT_READS.head, READ, [1]);
  if (current !== "refs/heads/" + target.branch || !OID.test(commit) || actual !== tree || parent !== target.head) throw new Error(CHANGED);
  return commit;
}

/** @param {Exec} exec @param {Snapshot} target @param {string} commit @param {Guard} [guard] */
async function publish(exec, target, commit, guard) {
  await guard?.(target.path, target.gitDir);
  const now = await reviewFinish(exec, target.path, target.remote);
  if (!sameCheckout(target, now) || now.head !== commit || now.files) throw new Error(CHANGED);
  await git(exec, now.path, publishArgs(now.ssh, { remote: now.remote, branch: now.branch, commit, isNew: !now.known }), NETWORK);
  return now.known ? null : follow((args) => runGit(exec, now.path, args, LOCAL), now);
}

// The first line is the commit subject and the PR title. The rest is the body
// of both. Git ends a subject at an empty line, so there is one between them.
/** @param {string} text */
function messageParts(text) {
  const [title, ...rest] = text.replace(/\r\n?/g, "\n").trim().split("\n");
  const subject = title.trimEnd(), body = rest.join("\n").replace(/^(?:[ \t]*\n)+/, "");
  return { subject, body, message: body ? subject + "\n\n" + body : subject };
}

/** @param {Exec} exec @param {Snapshot} source @param {Snapshot} target @param {ReturnType<typeof messageParts>} message */
async function openPr(exec, source, target, { subject, body }) {
  const args = ["GH_PROMPT_DISABLED=1", "gh", "pr", "create", "--repo", "github.com/" + source.repo, "--base", source.branch,
    "--head", target.branch, "--title", subject, "--body", body];
  const r = await exec("env", args, { cwd: target.path, timeout: NETWORK.timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "GitHub could not create the pull request.");
  const url = r.stdout.trim();
  if (!url.toLowerCase().startsWith("https://github.com/" + source.repo + "/pull/") || !/\/pull\/\d+$/.test(url)) throw new Error("Check GitHub for the pull request.");
  return url;
}

/** @param {Exec} exec @param {Snapshot} source @param {FinishRequest} request @param {{appDir?: string, rule?: import("../../../../shared/git/branch-name.js").BranchRule | null, guard?: Guard, progress?: (title: string) => void}} [options] */
export async function runFinish(exec, source, request, { appDir, rule, guard, progress } = {}) {
  const { action, branch } = request;
  const parts = messageParts(request.message ?? ""), { message } = parts;
  if (!["staged", "push", "pr"].includes(action)) throw new Error("Unknown finish action.");
  if (!message || message.includes("\0")) throw new Error("Enter a commit message.");
  if (action === "staged" && !source.staged) throw new Error("No staged changes to commit.");
  if (action !== "staged" && !source.all) throw new Error("No changes to commit.");
  const block = action === "push" ? source.pushBlock : action === "pr" ? branchError(branch, rule) ?? source.prBlock : null;
  if (block) throw new Error(block);

  let target = source;
  let backup = null;
  let recovery = "";
  /** @type {boolean | null} */
  let committed = false;
  try {
    if (action === "pr") {
      progress?.("Checking the new branch…");
      await fresh(exec, source, guard, source.entries);
      await checkRemote(exec, source, branch);
      await fresh(exec, source, guard);
      progress?.("Creating the worktree…");
      target = await newWorktree(exec, source, branch, appDir);
      progress?.("Moving changes…");
      recovery = "Check git stash list for the Herdr backup of " + branch + ".";
      backup = await move(exec, source, target, guard);
      recovery = "To recover in a clean checkout, run git stash apply --index " + backup;
      await fresh(exec, target, guard, source.entries);
      await git(exec, target.path, ["stash", "apply", "--index", backup], LOCAL);
      target = { ...target, entries: source.entries, index: source.index, all: source.all };
    }
    await fresh(exec, target, guard);
    if (action === "push" && !source.known) {
      progress?.("Checking " + source.remote + "…");
      checkNew(await headsAt(exec, source, "refs/heads/" + source.branch), source);
      await fresh(exec, target, guard); // the remote can take long
    }
    if (action !== "staged") {
      // Adding all can replace a separately staged version. Keep its index.
      if (action === "push" && source.partial) {
        backup = await git(exec, target.path, ["stash", "create"], LOCAL);
        if (!OID.test(backup)) throw new Error("Cannot back up the staged changes.");
        await git(exec, target.path, ["stash", "store", "-m", "Herdr " + target.branch, backup], LOCAL);
        recovery = "The original index is in " + backup + "^2.";
        await fresh(exec, target, guard);
      }
      progress?.("Staging all changes…");
      target = await stageAll(exec, target, guard);
    }
    progress?.("Committing on " + target.branch + "…");
    const tree = await reviewedTree(exec, target, guard);
    const made = await runGit(exec, target.path, ["commit", "-m", message], HOOKS).catch((e) => ({ code: -1, stdout: "", stderr: errorText(e) }));
    committed = made.code === 0 || await committedAnyway(exec, target, message);
    if (committed !== false) recovery = "Check the local commit in " + target.path + ".";
    if (made.code !== 0) throw new Error(commitError(made, HOOK_LINES));
    const commit = await committedHead(exec, target, tree);
    let url = null, warning = null;
    if (action !== "staged") {
      progress?.("Pushing to " + target.target + "…");
      if (action === "pr") await checkRemote(exec, source, branch);
      recovery = "Check the push of " + target.branch + ". The commit is in " + target.path + ".";
      if (action === "push" && !target.upstream) {
        recovery += "\nAfter resolving the error, retry on " + target.branch + " with git push -u " + target.remote + " HEAD.";
      }
      warning = await publish(exec, target, commit, guard);
      if (action === "pr") {
        progress?.("Creating the pull request…");
        recovery = target.branch + " was pushed. Check GitHub before trying the pull request again.";
        url = await openPr(exec, source, target, parts);
      }
    }
    return { path: target.path, branch: target.branch, url, backup, warning };
  } catch (error) {
    // Let the sidebar retain the recovery steps without logging the command's output.
    if (recovery && target.path !== source.path) recovery += "\nWorktree " + target.path;
    if (recovery && backup) recovery += "\nStash backup " + backup;
    throw new FinishError([exceptionMessage(error), recovery].filter(Boolean).join("\n"), { committed, path: backup ? target.path : source.path, recovery });
  }
}
