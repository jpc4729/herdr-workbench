// What Start asks before a session starts: of the account and of the folder.
import { exec } from "herdr";
import { errorText, failureOf } from "../../../shared/errors.js";
import { sessionCommand } from "../../../shared/sessions/command.js";

/** Refuses if a session of the account cannot start in the folder. @param {string} id @param {string} folder */
export async function checkStart(id, folder) {
  const [python, ...args] = sessionCommand("check-start", id), r = await exec(python, args, { cwd: folder });
  if (r.code !== 0) throw new Error(failureOf(r, `The program of the accounts ended with ${r.code}`));
}

/** Why a session cannot start in a folder that the user typed, or null. @param {string} path */
export async function folderProblem(path) {
  const problem = "Enter an existing folder that you can access.";
  try {
    return (await exec("/bin/test", ["-d", path, "-a", "-r", path, "-a", "-x", path])).code === 0 ? null : problem;
  } catch (e) { return errorText(e) || problem; }
}
