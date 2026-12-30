// The words that a click sends to the session, and why a click cannot send.
// The ship-check skill holds the rules, so a prompt only names what to start.
// `hc send` takes a prompt only as an argument, which other programs of this
// user can read. So a prompt has fixed words, numbers, commits and IDs of saved
// sets, and never a title, a claim or other text of the user. The one exception is
// the folder of a checkout, which each Git command of the panel shows too.

/** @import { Status } from "herdr" */
/** @import { Open } from "../../shared/pr.js" */

const TESTS = "without a pipe that hides the result";
const QUIET = "Post nothing on GitHub.";

/** @param {boolean} again whether a reviewer has finished in this session */
export const reviewPrompt = (again) => `${again ? "Review again" : "Review this"} with the ship-check skill. Start one fresh reviewer for the work of this session. Report findings without edits. Run any test ${TESTS}. ${QUIET}`;

/** @param {Open | null} pr */
export function everythingPrompt(pr) {
  const work = pr ? `, which is pull request #${pr.number} with head commit ${pr.commit}` : "";
  return `Check everything with the ship-check skill for this session${work}. Reuse valid tests and reviews. Run only missing or stale checks based on risk. Report findings without edits. Run any test ${TESTS}. ${QUIET}`;
}

/** Only the test that failed. `failure` is the text of its row, from which this takes the exit code and the time. The command itself is text of the user, so the session must find it. @param {string} failure */
export function retestPrompt(failure) {
  const [, code, time] = /exit code (\d+) at (\d{1,2}:\d{2}(?: on \d{1,2} [A-Z][a-z]{2})?)$/.exec(failure) ?? [];
  return `Run again only the test that failed in this session${code ? ` with exit code ${code} at ${time}` : ""}. Use the same command in the same folder, ${TESTS}. Run no other test and no review. Report the result without edits. ${QUIET}`;
}

/** The session can be in another checkout than the one that the panel shows. @param {string} root */
export const recipePrompt = (root) => `Write a verify recipe: use the verify-recipe skill, in the folder ${JSON.stringify(root)}, to write and save the recipe of that repository. Change no file in the repository. ${QUIET}`;

export const PROOF_PROMPT = `Save proof: use the ship-check skill to save what you claim about the work of this session, each claim with its evidence. Reuse valid evidence. Run any test ${TESTS}. Make no edits. ${QUIET}`;

/** `list` gives the sets of the session, and the claims of each in this order. A newer save removes the set that it replaces. @param {string} set its ID, the name of its folder @param {number} place of the claim, from 1 */
export const claimPrompt = (set, place) => `Ask to check: use the ship-check skill for claim ${place} of the saved set ${set}. \`claims.py list\` gives the set with that folder name: count its claims from 1. If the set is not there, a newer save replaced it, so save nothing and say so. Else check if the claim is true, and run any test ${TESTS}. Then save all claims again, with the new evidence for this claim. If it is false, say so and correct its text. ${QUIET}`;

/** Why the session takes no prompt, or "". `undefined` is a session that is gone. @param {Status | "error" | undefined} status */
export function refusal(status) {
  switch (status) {
    case "idle": case "done": return "";
    case "working": return "The session is at work.";
    case "blocked": return "The session waits for your answer.";
    case "error": return "The session stopped on an error.";
    case undefined: return "The session has ended or does not report its state.";
    default: return "The state of the session is unknown.";
  }
}

export const SENDING = "Sending to the session.";
// `hc` waits for a draft only until a minute after the last key, and cannot tell if there is one.
export const DRAFT = "Clear your unsent text in the terminal first, or it goes out with the prompt.";
export const WAITING = "Waiting, probably for unsent text in the terminal. Delete it now, or it goes out with the prompt.";
export const SENT = "Sent to the session.";
export const NOT_SENT = "Not sent. The session changed.";
export const UNSURE = "The prompt may not have arrived. Look at the session first.";
