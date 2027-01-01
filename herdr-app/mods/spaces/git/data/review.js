// What a checkout has to commit and where it can push, for the Commit dialog. It reads only local state.
import { failureOf } from "../../../../shared/errors.js";
import { publishTarget, followed, followedArgs, gitError, gitState, trackArgs } from "../../../../shared/git/checkout/state.js";
import { CONFIG_ARGS, repoConfig } from "../../../../shared/git/config.js";
import { githubRepo } from "../../../../shared/git/pull/github.js";
import { GIT_READS, gitArgv } from "../model/commands.js";

/** @import { Letter } from "../../../../shared/git/checkout/letters.js" */
/** @typedef {typeof import("herdr").exec} Exec */
/** @typedef {Awaited<ReturnType<typeof reviewFinish>>} Snapshot */

export const READ = { timeout: 10_000, optionalLocks: false };
export const LOCAL = { timeout: 60_000, optionalLocks: true };
export const CHANGED = "The checkout or its changes no longer match. Review the branch again.";
export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
/** @param {string} s */
const line = (s) => s.replace(/\n$/, "");

/** @param {Exec} exec @param {string} cwd @param {string[]} args @param {typeof READ} options */
export function runGit(exec, cwd, args, { timeout, optionalLocks }) {
  const env = ["LC_ALL=C", ...(optionalLocks ? [] : ["GIT_OPTIONAL_LOCKS=0"])];
  return exec("env", [...env, ...gitArgv(args)], { cwd, timeout });
}

/** @param {Exec} exec @param {string} cwd @param {string[]} args @param {typeof READ} [options] @param {number[]} [allowed] */
export async function git(exec, cwd, args, options = READ, allowed = []) {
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
  if (result.code !== 0) throw new Error(failureOf(result, "Cannot check the working files."));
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
