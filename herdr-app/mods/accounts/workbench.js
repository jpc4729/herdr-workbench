// The commands of Workbench that the Accounts dialog runs. Workbench isolates login, status and usage probes in each
// managed home.
import { appHome, exec } from "herdr";
import { accounts } from "../../shared/accounts.js";
import { workbenchPath, workbenchRoot } from "../../shared/paths.js";
import { loginStatus, statusArgv } from "./login.js";
import { withStatus } from "./model.js";
import { removalFacts, waitArgv } from "./removal.js";

/** @import { Account } from "../../shared/accounts.js" */
/** @import { Choice } from "./removal.js" */

// Workbench waits up to 22 seconds for its probes, the size of a large folder takes
// a while, and a removal gets the most that exec allows.
const [REFRESH_TIMEOUT, SHOW_TIMEOUT, REMOVE_TIMEOUT] = [60_000, 120_000, 600_000];

/** @param {unknown} error */
export function errorMessage(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

/** @param {unknown} error */
export const lastLine = (error) => errorMessage(error).split("\n").pop();

/** @param {number} timeout @param {string[]} args */
async function workbench(timeout, ...args) {
  const r = await exec(workbenchPath(appHome()), args, { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^workbench: /gm, "") || `Workbench exited with ${r.code}`);
  return r.stdout;
}

/** The accounts, also those that are not ready. `refresh` probes the due ones first. */
export async function listAccounts(refresh = false) {
  const ready = await workbench(REFRESH_TIMEOUT, "--list", "accounts", ...(refresh ? ["--refresh"] : []));
  return withStatus(accounts(ready), await workbench(REFRESH_TIMEOUT, "--list", "not-ready"));
}

/** Asks the tool of the account whether it is logged in, null if it does not say. @param {Account} a */
export async function readLogin(a) {
  const [command, ...args] = statusArgv(a, workbenchPath(appHome()));
  try {
    return loginStatus((await exec(command, args)).code);
  } catch {
    return null;
  }
}

/** What a removal would do. It changes nothing. @param {string} account */
export const readRemoval = async (account) => removalFacts(await workbench(SHOW_TIMEOUT, "--remove-account", account, "--show"));

/** @param {string} account @param {Choice["act"]} act what happens to the history, or "finish" for the first answer */
export const removeAccount = (account, act) => workbench(REMOVE_TIMEOUT, "--remove-account", account, ...(act === "finish" ? [] : ["--history", act]));

/** Ends once no removal of the account runs. @param {string} account */
export function removalEnded(account) {
  const [command, ...args] = waitArgv(account, workbenchRoot(appHome()));
  return exec(command, args, { timeout: REMOVE_TIMEOUT });
}
