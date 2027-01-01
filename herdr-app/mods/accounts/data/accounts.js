// The questions to accounts.py and session.py, the only programs that read or change an account.
import { exec } from "herdr";
import { sessionCommand } from "../../../shared/sessions/command.js";
import { askAccounts } from "../../../shared/sessions/profiles.js";

/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { Source } from "../model/folders.js" */
/** @import { Facts, RemovalAnswer } from "../model/removal.js" */
/** @import { LoginStatus } from "../model/rows.js" */

// In ms. A refresh waits 22 seconds for the tools, the size of a large folder takes a while, and a change gets the most that Herdr allows.
const [LIST, SIZE, CHANGE] = [60_000, 120_000, 600_000];

/** @param {number} timeout @param {string[]} args */
const ask = async (timeout, ...args) => (await askAccounts(args, { timeout })).value;

/** All accounts, also those that are not ready. `refresh` first asks the tools whose usage is old. @returns {Promise<Account[]>} */
export const listAccounts = (refresh = false) => ask(LIST, "list", ...(refresh ? ["--refresh"] : []));

/** Asks the tool if the account is logged in. Only 3 is a clear no. @param {string} id @returns {Promise<LoginStatus>} */
export async function readLogin(id) {
  const [python, ...args] = sessionCommand("status", id);
  try {
    const { code } = await exec(python, args);
    return code === 0 ? "ok" : code === 3 ? "expired" : null;
  } catch {
    return null;
  }
}

/** What a removal would do. It changes nothing. @param {string} id @returns {Promise<Facts>} */
export const readRemoval = (id) => ask(SIZE, "removal", id);

/** Gives what it could not take away, or "". `seen` is from the facts that the user saw, and another account of that name is refused. @param {string} id @param {RemovalAnswer} answer @param {string} seen */
export const removeAccount = async (id, answer, seen) => (await askAccounts(["remove", id, answer, seen], { timeout: CHANGE })).warning;

/** Ends once no removal of the account runs, also one that an earlier window started. @param {string} id */
export const removalEnded = (id) => ask(CHANGE, "wait", id);

/** The folders of the tools that no account has yet. @returns {Promise<Source[]>} */
export const readFolders = () => ask(LIST, "folders");

/** Makes an account that uses the folder where it is. @param {string} source */
export const useFolder = (source) => ask(SIZE, "use", source);
