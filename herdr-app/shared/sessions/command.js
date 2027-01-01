// The one place that starts a session on this computer. session.py of the Accounts mod says what each action takes, checks
// the account and becomes its tool.
import { exists } from "fs/promises";
import { appHome } from "herdr";
import { PYTHON, scriptArgv, scriptPath } from "../paths.js";

/** @typedef {"start" | "resume" | "continue" | "fork" | "summary" | "combine" | "check-start" | "status"} Action */

/** @param {Action} action @param {string[]} args */
export const sessionCommand = (action, ...args) => scriptArgv(appHome(), "accounts", "session.py", action, ...args);

// Herdr replaces the shell of a terminal after its program. So Claude Code runs under a shell that waits, and Ctrl+Z
// suspends the session and does not end it.
/** A new session in an account, as the program of a terminal. @param {string} id */
export const startCommand = (id) => id.startsWith("claude-") ? ["/bin/zsh", "-dfim", scriptPath(appHome(), "accounts", "foreground.zsh"), PYTHON, "start", id]
  : sessionCommand("start", id);

/** Refuses without the Accounts mod, also if it went away after a list was read. */
export async function needAccounts() {
  if (!await exists(scriptPath(appHome(), "accounts", "session.py"))) throw Error("Install the Workbench Accounts mod.");
}
