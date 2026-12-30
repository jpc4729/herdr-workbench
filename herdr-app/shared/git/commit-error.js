// How long a commit can take and why one failed, for the Git panel and for the Commit dialog.

/** @import { ExecResult } from "herdr" */

export const HOOKS_TIMEOUT = 600_000; // ms, the longest that Herdr allows, because a hook can run the tests

// The codes for colors and links, which only a terminal needs.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;
const PRINTED = 40, LONG = 400; // lines, and characters of one line

/** The end of what a failed `git commit` printed. Its hooks print first, and why it failed comes last. @param {ExecResult} r @param {number} [most] lines */
export function commitError({ code, stdout, stderr }, most = PRINTED) {
  // Git gives the output of a hook to stderr, and says on stdout that there is nothing to commit.
  const lines = `${stderr}\n${stdout}`.replace(CODES, "").split(/\r?\n/)
    // A progress bar writes over its line, so only the last state counts.
    .map((line) => line.slice(line.lastIndexOf("\r") + 1).replaceAll("\t", "    ").trimEnd()).filter(Boolean);
  const end = lines.slice(-most).map((line) => line.length > LONG ? `${line.slice(0, LONG)}…` : line);
  return [...(lines.length > most ? ["…"] : []), ...end].join("\n") || `git commit exited with ${code}`;
}
