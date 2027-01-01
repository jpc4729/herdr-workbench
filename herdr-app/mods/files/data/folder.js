// What a folder has on disk, and what Git says of its names.
// Most of it is from Herdr 0.1.21's files mod, under the Apache License 2.0 in LICENSE.
import { exec } from "herdr";
import { LIST, listing, windowsList, windowsListing } from "../model/folder.js";

/** @import { Listing } from "../model/folder.js" */

export const NO_LIST = "Cannot list this folder";

/** `missing` says why the folder has no listing. `windows`: this computer has no `sh`. @param {string} path @param {string | null} on @param {boolean} windows @returns {Promise<Listing & { missing?: string }>} */
export async function listFolder(path, on, windows) {
  /** @returns {ReturnType<typeof listFolder>} */
  const onWindows = async () => {
    const { code, stdout, stderr } = await exec("powershell", windowsList(path), { on });
    return code === 0 ? windowsListing(stdout) : { entries: [], missing: stderr || NO_LIST };
  };
  if (windows) return onWindows();
  try {
    const { code, stdout, stderr } = await exec("sh", ["-c", LIST, "files", path], { on });
    return code === 0 ? listing(stdout) : { entries: [], missing: stderr || NO_LIST };
  } catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return onWindows();
    throw e;
  }
}

/** The names that Git ignores, of these below a repository. @param {string} root @param {string[]} names each starts with “./” @param {string | null} on */
export async function ignoredIn(root, names, on) {
  const r = await exec("sh", ["-c", `printf '%s\\0' "$@" | git -c core.fsmonitor=false check-ignore -z --stdin`, "files", ...names], { cwd: root, on }).catch(/** @returns {null} */ () => null);
  return r?.stdout.split("\0").filter(Boolean) ?? [];
}
