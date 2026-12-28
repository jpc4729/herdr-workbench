import { exec } from "herdr";

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => exec("env", ["LC_ALL=C", "git", ...args], { cwd });

// Null is only a clear answer that the folder is outside Git.
/** @param {string} cwd */
export async function checkout(cwd) {
  const result = await git(cwd, "rev-parse", "--show-toplevel");
  if (result.code === 128 && /^fatal: not a git repository \(/.test(result.stderr)) return null;
  const path = result.stdout.replace(/\n$/, "");
  if (result.code !== 0 || !path.startsWith("/")) throw Error(result.stderr?.trim() || "No local checkout");
  return path;
}
