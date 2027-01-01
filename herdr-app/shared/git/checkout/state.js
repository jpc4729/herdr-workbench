// A checkout's branch, upstream and counts from Git's output, and in words why Git failed.
/** @import { ExecResult } from "herdr" */

/** A read that writes nothing under .git: no index refresh, no lock and no cookie of fsmonitor. The folder watch would see it, and every refresh would start the next one. */
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

// Read the upstream, counts, and exact source and destination for Push in
// one pass. A short upstream name need not split into remote and branch.
/** @param {string} ref */
export const trackArgs = (ref) =>
  ["for-each-ref", "--format=%(upstream:short)%09%(upstream:track,nobracket)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(objectname)", ref];

// A checkout's git state from the output of `git symbolic-ref -q HEAD` (`head`) and of
// trackArgs (`track`): `upstream` null for none, `gone` when its remote branch
// was deleted, `behind` and `ahead` its commit counts, `commit` the last one or null.
/** @param {string} head @param {string} track */
export function gitState(head, track) {
  const branch = head.trim().replace(/^refs\/heads\//, "") || null;
  const [upstream = "", state = "", remote, remoteRef, commit] = branch ? track.split("\n")[0].split("\t") : [];
  const pushTarget = remote && remote !== "." && remoteRef?.startsWith("refs/heads/") && commit ? { remote, remoteRef, commit } : null;
  /** @param {string} word */
  const count = (word) => Number(state.match(new RegExp(`\\b${word} (\\d+)`))?.[1] ?? 0);
  return { branch, detached: !branch, upstream: upstream || null, gone: state === "gone", behind: count("behind"), ahead: count("ahead"), pushTarget, commit: commit || null };
}

/** Git reads what a branch follows. @param {string} branch */
export const followedArgs = (branch) => ["config", "-z", "--get-regexp", `^branch\\.${branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(remote|merge)$`];

/** The remote and the ref that a branch follows, from the output of followedArgs, or null. @param {string} out @returns {{ remote: string, ref: string } | null} */
export function followed(out) {
  const [remote, ref] = ["remote", "merge"].map((key) => out.split("\0").findLast((item) => item.split("\n")[0].endsWith(`.${key}`))?.split("\n")[1]);
  return remote && ref ? { remote, ref } : null;
}

/**
 * Where a branch without an upstream goes, or `block`, why nowhere. `commit` is its last one, and `follows` what `followed` gave: a clone that does not fetch the
 * branch has no upstream for it, but still those settings. `known`: that is the same branch at the remote, so a push goes on with it, and is not the first one.
 * @param {{ branch: string, commit: string | null, remotes: string[], follows: ReturnType<typeof followed> }} from @returns {{ remote: string | null, known: boolean, block: string }}
 */
export function publishTarget({ branch, commit, remotes, follows }) {
  /** @param {string} block */
  const nowhere = (block) => ({ remote: /** @type {null} */ (null), known: false, block });
  if (!commit) return nowhere("The branch has no commit yet.");
  if (follows) {
    // Such as the branch of a fork, which can be a URL here. The same name at another remote would be a new branch.
    const known = remotes.includes(follows.remote) && follows.ref === `refs/heads/${branch}`;
    return known ? { remote: follows.remote, known, block: "" } : nowhere("The branch follows one that this checkout does not fetch. Push it in a terminal.");
  }
  const remote = remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : null;
  return remote ? { remote, known: false, block: "" } : nowhere(remotes.length ? "The repository has several remotes, and none is “origin”. Push the branch once in a terminal." : "The repository has no remote.");
}

// The lines that say why git failed, best first: a conflict, a fatal error, a
// rejected push, any error. "Rebasing (1/1)error: …" keeps only its error.
const WHY = [/CONFLICT \(/, /fatal: /, /! \[rejected\]/, /error: /];
// Lines that say what git did or what to try, not what went wrong.
const CHATTER = /^(hint:|From |To |\s)/;

// What a failed git run `r` (exec's result) of the operation `op` shows in one
// line: the best of WHY in its output, else its first line that is not
// CHATTER, else its exit code.
/** @param {ExecResult} r @param {string} op */
export function gitError(r, op) {
  const lines = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.split("\n");
  for (const why of WHY) {
    const line = lines.find((l) => why.test(l));
    if (line) return line.slice(line.search(why)).replace(/^! /, "").trim();
  }
  return lines.find((l) => l.trim() && !CHATTER.test(l))?.trim() ?? `git ${op} exited with ${r.code}`;
}
