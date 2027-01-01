// The file of a recipe, which is outside the repository.
import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { errorMessage, failureOf } from "../../../shared/errors.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { repoLabel } from "../../../shared/paths.js";
import { dataFolder } from "../../../shared/storage/folder.js";

const CHANGED = "The recipe changed on disk after you opened it. Save again to replace it, or discard your edits to see it.";

const folderOfAll = () => dataFolder("verify-recipes");

/** The common Git folder of a folder, the same in each worktree, or "" outside a repository. @param {string} folder */
async function repoOf(folder) {
  const found = await exec("env", ["LC_ALL=C", "git", "-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir"], { timeout: 10_000 }), { stderr } = found;
  if (found.code === 0) return found.stdout.replace(/\n$/, "");
  if (stderr.includes("not a git repository")) return "";
  if (stderr.includes("No such file or directory")) throw Error("The folder of this terminal is gone.");
  throw Error(gitError(found, "rev-parse"));
}

/** The recipe of a folder. `path` is "" if it can have none, and `text` null with no file. @param {string} folder */
export async function readRecipe(folder) {
  let path = "", name = "";
  try {
    const repo = await repoOf(folder);
    if (!repo) return { path, name, text: null, error: "" };
    path = `${folderOfAll()}/${encodeURIComponent(repo)}.md`; // as in recipe.py
    name = repoLabel(folder, repo, appHome());
    return { path, name, text: await readTextFile(path), error: "" };
  } catch (e) { return { path, name, text: undefined, error: errorMessage(e) }; }
}

/** Replace `base`, and no other text. `now` is what the file has after it. @param {string} path @param {string} text @param {string | null} base */
export async function writeRecipe(path, text, base) {
  try {
    const made = await exec("mkdir", ["-p", "-m", "700", folderOfAll()]);
    if (made.code !== 0) throw Error(failureOf(made, "Cannot create the folder of the recipes."));
    await writeTextFile(path, text, base);
    return { now: text, error: "" };
  } catch (e) {
    const now = await readTextFile(path).catch(() => base);
    return { now, error: now === base ? `Cannot save the recipe. ${errorMessage(e)}` : CHANGED };
  }
}
