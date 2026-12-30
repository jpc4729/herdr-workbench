// A checkout's branch, upstream and counts from Git's output, and in words why Git failed.
/** @import { ExecResult } from "herdr" */

// Read the upstream, counts, and exact source and destination for Push in
// one pass. A short upstream name need not split into remote and branch.
/** @param {string} ref */
export const trackArgs = (ref) =>
  ["for-each-ref", "--format=%(upstream:short)%09%(upstream:track,nobracket)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(objectname)", ref];

// A checkout's git state from the output of `git symbolic-ref -q HEAD` (`head`) and of
// trackArgs (`track`): `upstream` null for none, `gone` when its remote branch
// was deleted, `behind` and `ahead` its commit counts.
/** @param {string} head @param {string} track */
export function gitState(head, track) {
  const branch = head.trim().replace(/^refs\/heads\//, "") || null;
  const [upstream = "", state = "", remote, remoteRef, commit] = branch ? track.split("\n")[0].split("\t") : [];
  const pushTarget = remote && remote !== "." && remoteRef?.startsWith("refs/heads/") && commit ? { remote, remoteRef, commit } : null;
  /** @param {string} word */
  const count = (word) => Number(state.match(new RegExp(`\\b${word} (\\d+)`))?.[1] ?? 0);
  return { branch, detached: !branch, upstream: upstream || null, gone: state === "gone", behind: count("behind"), ahead: count("ahead"), pushTarget };
}

/** The remote that a branch without an upstream goes to, or `block`, why there is none. @param {string[]} remotes @returns {{ remote: string | null, block: string }} */
export function publishTarget(remotes) {
  const remote = remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : null;
  return { remote, block: remote ? "" : remotes.length ? "The repository has several remotes, and none is “origin”. Push the branch once in a terminal." : "The repository has no remote." };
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
