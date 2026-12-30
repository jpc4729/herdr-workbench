// The removal of an account: what Workbench says about it, what the user can answer, and the words of the question. It has
// no UI and no herdr import, so that node can test it.
import { toolName } from "../../shared/tools.js";
import { LOGS_OUT } from "./model.js";

/**
 * @typedef {ReturnType<typeof removalFacts>} RemovalFacts
 * @typedef {{act: "keep" | "delete" | "finish" | "again" | "show" | "cancel", label: string, hint?: string, pane?: string}} Choice `pane` is where "show" goes
 * @typedef {{name: string, pid: number, title?: string, pane?: string}} User a program that has the account open, with its session if a pane shows it
 */

// The facts that `workbench --remove-account <account> --show` prints, with its
// answers as a list, and in `users` the programs that have the account open. `logsOut`
// is false for a folder of the user, and for a setup of Antigravity or Grok that did
// not finish, which has no history and goes away as a whole.
/** @param {string} tsv */
export function removalFacts(tsv) {
  const [account, status, email, sessions, size, answers, users] = tsv.replace(/\n$/, "").split("\t");
  const logsOut = LOGS_OUT.includes(account.split("-", 1)[0]) && answers !== "unlink";
  return { status, email, sessions: Number(sessions), size, answers: answers.split(",").filter(Boolean), users, logsOut };
}

// The programs in the `users` of the facts, such as "claude (pid 812), codex (pid 977)".
/** @param {string} users @returns {User[]} */
export const openPrograms = (users) => [...users.matchAll(/([^,\s][^,]*) \(pid (\d+)\)/g)].map(([, program, pid]) => ({ name: toolName(program), pid: Number(pid) }));

/** @type {Choice} */
const CANCEL = { act: "cancel", label: "Cancel" };

// What a removal can move to the Trash.
/** @param {RemovalFacts} facts */
const deletes = (facts) => (facts.logsOut ? "history" : "folder");

// What the Remove step offers for `facts`, null while it reads them, or after
// an `error`. The first choice is the default, and it never deletes.
/** @param {RemovalFacts | null} facts @param {string | null} error @param {User[]} [users] @returns {Choice[]} */
export function choices(facts, error, users = []) {
  if (error) return [{ act: "again", label: "Try again" }, CANCEL];
  if (!facts) return [];
  if (facts.users) {
    const shown = users.filter(({ pane }) => pane).map(({ title, pane }) => ({ act: /** @type {const} */ ("show"), label: `Show “${title}”`, hint: "Closes this window", pane }));
    return [{ act: "again", label: "Check again" }, ...shown, CANCEL];
  }
  if (facts.answers.includes("unlink")) return [{ act: "keep", label: "Stop using it here", hint: "Its login and history do not change" }, CANCEL];
  const keep = facts.answers.includes("keep"), size = facts.size && ` and uses ${facts.size}`;
  if (facts.status === "removing") return [{ act: "finish", label: "Finish removal", hint: keep ? "The history stays on this computer" : `The ${deletes(facts)} goes to the Trash` }, CANCEL];
  /** @type {Choice[]} */
  const list = facts.answers.includes("delete") ? [{ act: "delete", label: `Delete ${deletes(facts)}`, hint: "Moves to the Trash" }] : [];
  return keep ? [{ act: "keep", label: "Keep history", hint: `Stays on this computer${size}` }, ...list, CANCEL] : [CANCEL, ...list];
}

// What to close. A program that no pane shows has only its process.
/** @param {RemovalFacts} facts @param {string} account @param {User[]} users */
function openText(facts, account, users) {
  const programs = users.map(({ name, pid, title }) => title ? `${name} in “${title}”` : `${name} (process ${pid})`);
  if (programs.length < 2) return `${programs[0] ?? facts.users} uses ${account}. Close it, then check again.`;
  return `${programs.length} programs use ${account}: ${programs.slice(0, -1).join(", ")} and ${programs.at(-1)}. Close them, then check again.`;
}

// What the step asks or says over its choices. `account` is the name that the user knows.
/** @param {RemovalFacts} facts @param {string} account @param {User[]} [users] */
export function removalText(facts, account, users = openPrograms(facts.users)) {
  if (facts.users) return openText(facts, account, users);
  if (facts.status === "removing") return "This removal did not finish. Finish it now?";
  if (facts.answers.includes("unlink")) return `Remove ${account} from Workbench? It is your own folder, so nothing in it changes.`;
  const fixed = facts.answers.includes("delete") ? "" : `Its ${deletes(facts)} cannot be deleted here, because this system has no Trash.`;
  if (facts.answers.includes("keep")) return `Keep the session history, so that you can reconnect this account later? ${fixed}`.trimEnd();
  return fixed || (facts.logsOut ? `Delete the session history of ${account}?` : `Remove ${account}? Its setup did not finish. Workbench logs nothing out.`);
}

// The command that ends once no removal of `account` runs, also one that an
// earlier window started: each locks this file until its end. A program with a
// file open in the account folder would stop the removal.
/** @param {string} account @param {string} root */
export const waitArgv = (account, root) => [
  "python3", "-IS", "-c", "import fcntl, os, sys; fcntl.flock(os.open(sys.argv[1], os.O_RDONLY), fcntl.LOCK_SH)", `${root}/state/workbench/removals/${account}.lock`,
];
