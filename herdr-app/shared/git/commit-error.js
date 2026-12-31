// How long a commit can take, why one failed and whether it was made, for the Git panel and for the Commit dialog.
import { lastState, withoutCodes } from "../sessions/terminal-text.js";

/** @import { ExecResult } from "herdr" */

export const HOOKS_TIMEOUT = 600_000; // ms, the longest that Herdr allows, because a hook can run the tests

const PRINTED = 40, LONG = 400; // lines, and characters of one line

/** The end of what a failed `git commit` printed. Its hooks print first, and why it failed comes last. @param {ExecResult} r @param {number} [most] lines */
export function commitError({ code, stdout, stderr }, most = PRINTED) {
  // Git gives the output of a hook to stderr, and says on stdout that there is nothing to commit.
  const lines = withoutCodes(`${stderr}\n${stdout}`).split(/\r?\n/)
    .map((line) => lastState(line).trimEnd()).filter(Boolean);
  const end = lines.slice(-most).map((line) => line.length > LONG ? `${line.slice(0, LONG)}…` : line);
  return [...(lines.length > most ? ["…"] : []), ...end].join("\n") || `git commit exited with ${code}`;
}

/** Git changes the white space of a message. @param {string} message */
const words = (message) => message.replace(/\s+/g, " ").trim();

/** The parents and the message of a commit, on one line each. @param {(args: string[]) => Promise<string>} git @param {string} id */
async function partsOf(git, id) {
  const [parents, ...message] = (await git(["log", "--no-show-signature", "-n", "1", "--format=%P%n%B", id])).split("\n");
  return { parents, message: words(message.join(" ")) };
}

/**
 * Whether the commit `now` is the one that was asked for, and not one that an agent made meanwhile. `git` gives the output of a command.
 * @param {(args: string[]) => Promise<string>} git @param {string} now @param {string} before the last commit before it, or "" @param {string} message @param {boolean} [amend]
 */
export async function isMade(git, now, before, message, amend = false) {
  if (now === before) return false;
  const { parents, message: given } = await partsOf(git, now), old = amend ? await partsOf(git, before) : null;
  return (old ? parents === old.parents : parents.split(" ")[0] === before) && given === (words(message) || old?.message);
}
