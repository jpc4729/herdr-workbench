// Which repos there are on this computer.
import { exec } from "herdr";
import * as projects from "../../../shared/projects/repos.js";
import { baseName } from "../../../shared/paths.js";
import { namesOf, rootAndPrefix } from "../model/projects.js";

/** @import { Project } from "../../../shared/window/layout/views.js" */

/** All repos of the user as projects, or null after a failure. @returns {Promise<Project[] | null>} */
export async function readRepos() {
  const here = { on: /** @type {null} */ (null), branch: /** @type {null} */ (null) };
  const repos = await projects.readRepos().catch(/** @returns {null} */ () => null);
  return repos && namesOf(repos).map(({ key, name, path }) => ({ key, name, places: [{ ...here, path, label: baseName(path) }] }));
}

/** The repo of a folder, without a root if it has none. Null if the folder is gone, because Git cannot start there. @param {string} path @returns {Promise<{ root?: string, prefix?: string } | null>} */
export async function repoAbove(path) {
  const r = await exec("git", ["rev-parse", "--show-toplevel", "--show-prefix"], { cwd: path }).catch(/** @returns {null} */ () => null);
  return r && (r.code === 0 ? rootAndPrefix(r.stdout) : {});
}
