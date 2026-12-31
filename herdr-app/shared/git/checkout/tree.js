// What Git says about a checkout: each file that changed since the session
// started, also in a commit, with the time of its last change.
import { exec } from "herdr";
import { checkoutOf } from "../../sessions/record.js";
import { repoStatus } from "./refresh.js";

/** @import { Context } from "gpui-kit" */
/** @import { Tree, Work } from "../../sessions/record.js" */
/** @typedef {{ cwd: string, on: string | null }} Place */

// As workbench-changes: a read writes nothing under .git, or the folder watch of Files would see it.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
// The options of macOS and of Linux differ. Both print the seconds with a fraction, then the path.
const STAT = 'if stat -c %n / >/dev/null 2>&1; then stat -c "%.3Y %n" -- "$@"; else stat -f "%Fm %N" -- "$@"; fi 2>/dev/null; :';
const PATHS = 500; // in one command

/** @param {string} path */
const parent = (path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";

/** When each path last changed, in ms. A path that is gone has no time. @param {string[]} paths @param {Place} root @param {() => boolean} current */
async function times(paths, { cwd, on }, current) {
  /** @type {Map<string, number>} */
  const found = new Map();
  for (let i = 0; i < paths.length; i += PATHS) {
    if (!current()) return null;
    const { stdout } = await exec("sh", ["-c", STAT, "sh", ...paths.slice(i, i + PATHS)], { cwd, on });
    for (const line of stdout.split("\n")) {
      const [, seconds, path] = /^(\d+\.\d+) (.+)$/.exec(line) ?? [];
      if (path) found.set(path, Math.floor(Number(seconds) * 1000));
    }
  }
  return found;
}

/**
 * The changes in the checkout of the session, or null with no checkout there.
 * The Explorer and Git share the scan for new files. `after`: a scan that started before this is too old.
 * @param {Work} work @param {Place} place @param {number} after @param {Context} cx @param {(waiting?: boolean) => boolean} current
 * @returns {Promise<Tree | null>}
 */
export async function readTree(work, { cwd, on }, after, cx, current) {
  /** @param {string} cwd @param {string[]} args */
  const git = (cwd, ...args) => exec("git", [...READ, ...args], { cwd, on });
  /** @param {string} cwd @param {string[]} args */
  const line = async (cwd, ...args) => {
    if (!current()) return null;
    const { code, stdout } = await git(cwd, ...args);
    return code === 0 && stdout.trim() || null;
  };
  const root = checkoutOf(work, await line(cwd, "rev-parse", "--show-toplevel"));
  if (!root) return null;
  const head = await line(root, "rev-parse", "--quiet", "--verify", "HEAD");
  // The last commit before the session, or no files at all.
  const base = head && await line(root, "rev-list", "-1", `--min-age=${Math.floor((work.session.start ?? Date.now()) / 1000)}`, head)
    || await line(root, "hash-object", "-t", "tree", "/dev/null");
  const scan = await repoStatus(root, on, { after, visiting: false, urgent: false, allowInactive: true }, cx, current);
  if (scan?.status?.code !== 0 || !current()) return null;
  // Without a refresh of the index, --name-only also names a file that only has a new time.
  const diff = await git(root, "diff", base, "--numstat", "-z", "--no-renames", "--no-ext-diff");
  if (diff.code !== 0) return null;

  const paths = diff.stdout.split("\0").filter(Boolean).map((entry) => entry.split("\t").slice(2).join("\t"));
  // A path that ends with a slash is another checkout.
  for (const entry of scan.status.stdout.split("\0")) if (/^\?\? .*[^/]$/s.test(entry)) paths.push(entry.slice(3));

  const at = { cwd: root, on }, changed = await times(paths, at, current);
  if (!changed) return null;
  // The folder of a deleted file changed with it.
  const gone = new Set(paths.flatMap((path) => {
    const folders = [];
    if (!changed.has(path)) for (let folder = parent(path); ; folder = parent(folder)) {
      folders.push(folder);
      if (folder === ".") break;
    }
    return folders;
  }));
  const folders = await times([...gone], at, current);
  if (!folders || gone.size && !folders.has(".")) return null;
  /** @param {string} path @returns {number} */
  const time = (path) => changed.get(path) ?? folders.get(path) ?? time(parent(path));
  return { root, files: paths.map((path) => ({ path, changed: time(path) })) };
}
