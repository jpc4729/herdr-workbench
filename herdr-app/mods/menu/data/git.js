// What the menu asks of Git.
import { exec } from "herdr";

/** @param {string} cwd @param {string | null} on */
export async function inGit(cwd, on) {
  const read = await exec("git", ["rev-parse", "--git-dir"], { cwd, on }).catch(/** @returns {null} */ () => null);
  return read?.code === 0;
}
