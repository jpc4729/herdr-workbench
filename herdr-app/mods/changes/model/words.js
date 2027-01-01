// What the panel says about its actions.
import { errorMessage } from "../../../shared/errors.js";

const LINES = 10, LETTERS = 160; // the last lines of an output, and the characters of each

/** Another checkout, branch or state is there than the one that the user saw. */
export const CHECKOUT_CHANGED = "The checkout changed. Look at the changes again.";

/** @param {number} n */
export const agentCount = (n) => n === 1 ? "1 agent works" : `${n} agents work`;

/** The end of what a hook and Git printed. */
export class CommitError extends Error {}

/** The first line says what failed. The output of a command is on lines of its own. @param {string} what follows “Cannot” @param {unknown} error */
export function failureNote(what, error) {
  const text = error instanceof CommitError ? error.message : errorMessage(error);
  return `Cannot ${what}${error instanceof CommitError || text.includes("\n") ? "\n" : ": "}${text}`;
}

/** The first line, and the end of the output, which says what went wrong. @param {string} note */
export function shortNote(note) {
  const [title, ...lines] = note.split("\n");
  return { title, output: [...(lines.length > LINES ? ["…"] : []), ...lines.slice(-LINES).map((line) => line.length > LETTERS ? `${line.slice(0, LETTERS)}…` : line)] };
}
