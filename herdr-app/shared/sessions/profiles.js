// The one reader of accounts.py, and what it says of the accounts to each mod that is not Accounts.
import { appHome, exec } from "herdr";
import { errorText, failureOf } from "../errors.js";
import { scriptArgv } from "../paths.js";
import { projectAccounts } from "./accounts.js";
import { needAccounts } from "./command.js";

/** @import { Account, Choices, ProjectAccounts } from "./accounts.js" */

/** @param {string[]} args */
export const accountsArgv = (...args) => scriptArgv(appHome(), "accounts", "accounts.py", ...args);

/** What it answers, and what it warns of although it did its work. @param {string[]} args @param {{timeout: number}[]} options of exec */
export async function askAccounts(args, ...options) {
  const [python, ...rest] = accountsArgv(...args), result = await exec(python, rest, ...options), { code, stdout, stderr } = result;
  if (code !== 0) throw Error(failureOf(result, `The program of the accounts ended with ${code}`));
  return { value: stdout ? JSON.parse(stdout) : null, warning: stderr.trim().replace(/^workbench: /gm, "") };
}

/** @param {string[]} args */
async function ask(...args) {
  try { return (await askAccounts(args)).value; }
  catch (error) {
    await needAccounts();
    throw error;
  }
}

/** All accounts with their saved usage. This asks no tool. @returns {Promise<Account[]>} */
export const listAccounts = () => ask("list");

/** The accounts that can start, and which one comes first in this folder. @param {string} folder @returns {Promise<Choices>} */
export const listChoices = (folder) => ask("profiles", folder);

/** The accounts of the project of a folder. A failure is a problem too, because then nobody can tell. @param {string} folder @returns {Promise<ProjectAccounts>} */
export const projectOf = (folder) => ask("project", folder).then(projectAccounts, (error) => projectAccounts([], errorText(error)));

/** Makes an account the one of the project for its tool. @param {string} folder @param {string} id */
export const useForProject = async (folder, id) => projectAccounts(await ask("project", folder, "use", id));

/** @param {string} folder @param {string} tool */
export const clearForProject = async (folder, tool) => projectAccounts(await ask("project", folder, "clear", tool));
