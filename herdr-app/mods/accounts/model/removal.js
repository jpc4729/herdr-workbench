// The removal of an account: what the user can answer, and the words of the question.
import { toolName } from "../../../shared/tools.js";
import { listed, sentence } from "../../../shared/words.js";
import { LOGS_OUT } from "./rows.js";

/** @import { Status } from "../../../shared/sessions/accounts.js" */
/**
 * @typedef {"keep" | "delete" | "unlink"} RemovalAnswer what accounts.py takes
 * @typedef {{name: string, pid: number, title?: string, pane?: string}} User a program that has the account open, with its session if a pane shows it
 * @typedef {{status: Status | "ready", email: string, seen: string, sessions: number, size: string, answers: RemovalAnswer[], users: User[]}} Facts what `accounts.py removal` says
 * @typedef {{act: RemovalAnswer | "again" | "show" | "cancel", label: string, hint?: string, pane?: string}} Choice `pane` is where "show" goes
 */

/** @param {Facts} facts */
const linked = ({ answers }) => answers.includes("unlink");

/** Whether a removal logs the account out. A folder of the user stays as it is, and Antigravity and Grok have no safe logout. @param {string} tool @param {Facts} facts */
export const logsOut = (tool, facts) => LOGS_OUT.includes(tool) && !linked(facts);

/** @type {Choice} */
const CANCEL = { act: "cancel", label: "Cancel" };

/** What goes to the Trash. A setup that did not finish has no history. @param {string} tool */
const deletes = (tool) => (LOGS_OUT.includes(tool) ? "history" : "folder");

/** What the step offers, nothing while it reads the facts. The first choice is the default, and deletes only to finish a removal that began so. @param {string} tool @param {Facts | null} facts @param {string} error @returns {Choice[]} */
export function choices(tool, facts, error) {
  if (error) return [{ act: "again", label: "Try again" }, CANCEL];
  if (!facts) return [];
  const { answers, users, size, status } = facts, keep = answers.includes("keep");
  if (users.length) {
    const shown = users.filter(({ pane }) => pane).map(({ title, pane }) => ({ act: /** @type {const} */ ("show"), label: `Show “${title}”`, hint: "Closes this window", pane }));
    return [{ act: "again", label: "Check again" }, ...shown, CANCEL];
  }
  if (linked(facts)) return [{ act: "unlink", label: "Stop using it here", hint: "Your folder stays, with its login and history" }, CANCEL];
  if (status === "removing") return [{ act: answers[0], label: "Finish removal", hint: keep ? "The history stays on this computer" : `The ${deletes(tool)} goes to the Trash` }, CANCEL];
  /** @type {Choice[]} */
  const trash = answers.includes("delete") ? [{ act: "delete", label: `Delete ${deletes(tool)}`, hint: "Moves to the Trash" }] : [];
  return keep ? [{ act: "keep", label: "Keep history", hint: `Stays on this computer${size && ` and uses ${size}`}` }, ...trash, CANCEL] : [CANCEL, ...trash];
}

/** What to close. A program that no pane shows has only its process. @param {User[]} users @param {string} account */
function openText(users, account) {
  const programs = users.map(({ name, pid, title }) => title ? `${toolName(name)} in “${title}”` : `${toolName(name)} (process ${pid})`);
  if (programs.length < 2) return `${programs[0]} uses ${account}. Close it, then check again.`;
  return `${programs.length} programs use ${account}: ${listed(programs)}. Close them, then check again.`;
}

/** What the step asks or says over its choices. @param {string} tool @param {Facts} facts @param {string} account its name for the user @param {string} folder of the tool */
export function removalText(tool, facts, account, folder) {
  const { answers, users, status } = facts;
  if (users.length) return openText(users, account);
  if (linked(facts)) return `Remove ${account} from Workbench? ${folder} is your own folder. It stays where it is, and nothing in it changes.`;
  if (status === "removing") return "This removal did not finish. Finish it now?";
  const fixed = answers.includes("delete") ? "" : `Its ${deletes(tool)} cannot be deleted here, because this system has no Trash.`;
  if (answers.includes("keep")) return `Keep the session history, so that you can reconnect this account later? ${fixed}`.trimEnd();
  return fixed || (LOGS_OUT.includes(tool) ? `Delete the session history of ${account}?` : `Remove ${account}? Its setup did not finish. Workbench logs nothing out.`);
}

/** What the note says after a removal. @param {string} tool @param {RemovalAnswer} answer @param {string} [warning] a line for each thing that is still there */
export function removedText(tool, answer, warning = "") {
  const done = answer === "unlink" ? "Your folder stays, with its login and history."
    : LOGS_OUT.includes(tool) ? `Its history is ${answer === "keep" ? "kept" : "in the Trash"}.` : "Its folder is in the Trash. Nothing was logged out.";
  return [done, ...warning.split("\n").map(sentence)].filter(Boolean).join(" ");
}
