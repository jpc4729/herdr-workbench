// What sharpen.py of the Sharpen mod, the session search and Git say. Nothing here types into a session, resumes it or forks it.
import { appHome, exec, writeTextFile } from "herdr";
import { repoLabel, workbenchRoot } from "../paths.js";
import { runScript } from "../scripts.js";
import { identify } from "../sessions/request.js";
import { shortLabel } from "./model.js";

/** @import { Target } from "../sessions/live/target.js" */
/** @import { Repo } from "./model.js" */
/** What the helper says of a session. `new`: it has no reply yet. @typedef {(profile: string, id: string) => Promise<{ readable: boolean, new: boolean, reason: string, last: string }>} Check */

/** What sharpen.py answers, or null if it only does something. It owns the history and starts each run, so a run goes on when a panel or the app closes. `wait` answers when the run ends. @param {string[]} args */
export const helper = async (...args) => JSON.parse(await runScript("sharpen", "sharpen.py", args, args[0] === "wait" ? 600_000 : 60_000) || "null");

/** Save an entry for sharpen.py, whose `list` and `folder` make the folder. A text goes there in a file, never in an argument, and never replaces one. @param {string} id @param {Record<string, unknown>} entry */
export const saveEntry = (id, entry) => writeTextFile(`${workbenchRoot(appHome())}/state/workbench/sharpen/${id}.json`, JSON.stringify(entry), null);

/** @type {Check} */
export const checkSession = (profile, id) => helper("session", profile, id);

/** Which session each terminal has at this moment. @param {Target[]} targets */
export async function sessionsOf(targets) {
  const found = await identify("", targets.map(({ terminal, live }) => ({ terminal, ...live })));
  return targets.map((target, i) => found[i] && { target, ...found[i] });
}

/** The repo of a folder on this computer, or null. @param {string} cwd @returns {Promise<Repo | null>} */
export async function repoOf(cwd) {
  try {
    const r = await exec("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { timeout: 10_000 });
    const [root, path] = r.stdout.trim().split("\n");
    return r.code === 0 && root && path ? { path, root, name: shortLabel(repoLabel(root, path, appHome())) } : null;
  } catch {
    return null;
  }
}
