// The Git checks before a worktree is removed: files, submodules and a stale record.
import { exec } from "herdr";

/** @import { ExecResult } from "herdr" */

// The review and final check must both list files inside new directories.
export const REMOVAL_STATUS = ["status", "--porcelain", "--untracked-files=all"];

// A missing checkout can still own submodule repositories. Its administrative
// directory can have a different name, so match the recorded .git path.
/** @param {string} primary @param {string} path */
export async function checkStaleWorktree(primary, path) {
  const root = await exec("git", ["-C", primary, "rev-parse", "--path-format=absolute", "--git-path", "worktrees"]);
  if (root.code !== 0) throw new Error("Cannot locate the worktree records");
  const result = await exec("python3", ["-IS", "-c", `import os, sys
from pathlib import Path
root, checkout = map(Path, sys.argv[1:])
for entry in root.iterdir():
    target = (entry / "gitdir").read_text().removesuffix("\\n")
    if os.path.abspath(entry / target) == str(checkout / ".git"):
        if "modules" in os.listdir(entry):
            sys.exit(2)
        sys.exit(0)
sys.exit(1)`, root.stdout.replace(/\n$/, ""), path]);
  if (result.code === 2) throw new Error("The missing worktree retains submodule history. Recover it before removing the worktree.");
  if (result.code !== 0) throw new Error("Cannot check the missing worktree for submodules");
}

// Git config -z gives "key\nvalue" records. A module's name can contain
// spaces and dots and can differ from the path where it is checked out.
/** @param {string} stdout */
const submoduleNames = (stdout) => stdout.split("\0").filter(Boolean)
  .map((record) => record.slice("submodule.".length, record.indexOf("\n") - ".path".length));

// git rm removes the declaration, but keeps the repo under modules/. A
// module name can span several path components. Stop at the repo itself.
const MODULES = `import os, stat, sys
root = sys.argv[1]
def visit(path):
    with os.scandir(path) as entries:
        for entry in entries:
            if not entry.is_dir(follow_symlinks=False):
                sys.exit("Unexpected file in " + path)
            if "HEAD" in os.listdir(entry.path):
                print(os.path.relpath(entry.path, root), end="\\0")
            else:
                visit(entry.path)
try:
    mode = os.lstat(root).st_mode
except FileNotFoundError:
    sys.exit(0)
if not stat.S_ISDIR(mode):
    sys.exit("Expected a directory at " + root)
visit(root)`;

// Removal deletes the submodule repos even in a clean worktree. Include
// commits pinned by a parent when no remote has them. Each call reads all
// repos again so the engine can detect changes since the popup's review.
/**
 * @param {string} path
 * @param {string} gitDir
 * @param {(cwd: string, args: string[]) => Promise<ExecResult>} runGit
 * @param {(result: ExecResult, op: string, name?: string) => Error} error
 */
export async function unpushedSubmodules(path, gitDir, runGit, error) {
  /** @type {{name: string, dir: string}[]} */
  const repos = [];

  // A retained repo's core.worktree can refer to a folder that no longer exists.
  /** @param {string} dir */
  const options = (dir) => ["--git-dir", dir, "--work-tree", path];

  /** @param {string} parentDir @param {string[]} config @param {string} prefix */
  async function discover(parentDir, config, prefix) {
    /** @type {string[]} */
    let declared = [];
    if (config) {
      const keys = await runGit(parentDir, [...options(parentDir), "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"]);
      if (keys.code !== 0 && !(keys.code === 1 && !keys.stderr.trim())) throw error(keys, "config");
      declared = submoduleNames(keys.stdout);
    }
    const dirs = await exec("python3", ["-IS", "-c", MODULES, `${parentDir}/modules`]);
    if (dirs.code !== 0) throw error(dirs, "list modules", declared.length === 1 ? prefix + declared[0] : undefined);
    for (const name of dirs.stdout.split("\0").filter(Boolean).sort()) {
      const dir = `${parentDir}/modules/${name}`;
      const probe = await runGit(parentDir, [...options(dir), "rev-parse", "--git-dir"]);
      if (probe.code !== 0) throw error(probe, "rev-parse", name);
      repos.push({ name: prefix + name, dir });
      const nested = await runGit(parentDir, [...options(dir), "ls-tree", "--full-tree", "HEAD", "--", ".gitmodules"]);
      if (nested.code !== 0) throw error(nested, "ls-tree", name);
      await discover(dir, nested.stdout ? ["--blob", "HEAD:.gitmodules"] : null, `${prefix + name}/`);
    }
  }

  await discover(gitDir, ["--file", `${path}/.gitmodules`], "");
  const submodules = [];
  for (const { name, dir } of repos) {
    const local = await runGit(gitDir, [...options(dir), "rev-list", "--all", "--not", "--remotes"]);
    if (local.code !== 0) throw error(local, "rev-list", name);
    const ids = local.stdout.split("\n").filter(Boolean).sort();
    if (ids.length) submodules.push({ name, ids });
  }
  return submodules;
}
