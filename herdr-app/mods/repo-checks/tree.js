// What Git says about a checkout: each file that changed since the session
// started, also in a commit, with its changed lines and the time of its last change.
import { exec } from "herdr";
import { checkoutOf, inside } from "./checks.js";
import { repoStatus } from "../repo-files/refresh.js";

/** @import { Context } from "gpui-kit" */
/** @import { Changed, Tree, Work } from "./checks.js" */
/** @typedef {{ cwd: string, on: string | null }} Place */

// As workbench-changes: a read writes nothing under .git, or the folder watch of Files would see it.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
// The options of macOS and of Linux differ. Both print the seconds with a fraction, then the path.
const STAT = 'if stat -c %n / >/dev/null 2>&1; then stat -c "%.3Y %n" -- "$@"; else stat -f "%Fm %N" -- "$@"; fi 2>/dev/null; :';
const PATHS = 500; // in one command

// Each of these folders that is the top of a checkout. A linked worktree has a `.git` file.
const TOPS = 'for folder; do if [ -e "$folder/.git" ]; then printf "%s\\0" "$folder"; fi; done';

/** @param {string} path */
const parent = (path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";

/** When each path last changed, in ms. A path that is gone has no time. @param {string[]} paths @param {Place} root */
async function times(paths, { cwd, on }) {
  /** @type {Map<string, number>} */
  const found = new Map();
  for (let i = 0; i < paths.length; i += PATHS) {
    const { stdout } = await exec("sh", ["-c", STAT, "sh", ...paths.slice(i, i + PATHS)], { cwd, on });
    for (const line of stdout.split("\n")) {
      const [, seconds, path] = /^(\d+\.\d+) (.+)$/.exec(line) ?? [];
      if (path) found.set(path, Math.floor(Number(seconds) * 1000));
    }
  }
  return found;
}

/** The checkouts inside this one where a test ran. The session can have edited nothing there, so the reader does not name them. @param {Work} work @param {Place} root */
async function nestedOf({ tests }, { cwd, on }) {
  /** @type {Set<string>} */
  const folders = new Set();
  for (const { folder } of tests) for (let at = folder; at && at !== cwd && inside(at, cwd); at = parent(at)) folders.add(at);
  if (!folders.size) return [];
  const { code, stdout } = await exec("sh", ["-c", TOPS, "sh", ...folders], { cwd, on });
  if (code !== 0) throw Error("cannot look for checkouts");
  return stdout.split("\0").filter(Boolean);
}

/**
 * The changes in the checkout of the session, or null with no checkout there.
 * Files and Changes share the scan for new files. `after`: a scan that started before this is too old.
 * @param {Work} work @param {Place} place @param {number} after @param {Context} cx @param {() => boolean} current
 * @returns {Promise<Tree | null>}
 */
export async function readTree(work, { cwd, on }, after, cx, current) {
  /** @param {string} cwd @param {string[]} args */
  const git = (cwd, ...args) => exec("git", [...READ, ...args], { cwd, on });
  /** @param {string} cwd @param {string[]} args */
  const line = async (cwd, ...args) => {
    const { code, stdout } = await git(cwd, ...args);
    return code === 0 && stdout.trim() || null;
  };
  const root = checkoutOf(work, await line(cwd, "rev-parse", "--show-toplevel"));
  if (!root) return null;
  const [common = null, head = null, ref = ""] = (await line(root, "rev-parse", "--path-format=absolute", "--git-common-dir", "HEAD", "--symbolic-full-name", "HEAD"))?.split("\n") ?? [];
  // With no commit, the line above gives nothing at all.
  const repo = common ?? await line(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
  // The last commit before the session, or no files at all.
  const base = head && await line(root, "rev-list", "-1", `--min-age=${Math.floor((work.session.start ?? Date.now()) / 1000)}`, head)
    || await line(root, "hash-object", "-t", "tree", "/dev/null");
  const scan = await repoStatus(root, on, { after, visiting: false, urgent: false, allowInactive: true }, cx, current);
  if (scan?.status?.code !== 0) return null;
  const diff = await git(root, "diff", base, "--numstat", "-z", "--no-renames", "--no-ext-diff");
  if (diff.code !== 0) return null;

  /** @type {Omit<Changed, "changed">[]} */
  const files = [];
  for (const entry of diff.stdout.split("\0").filter(Boolean)) {
    const [added, removed, ...path] = entry.split("\t");
    files.push(added === "-" ? { path: path.join("\t"), added: null, removed: null } : { path: path.join("\t"), added: Number(added), removed: Number(removed) });
  }
  // A path that ends with a slash is another checkout.
  for (const entry of scan.status.stdout.split("\0")) if (/^\?\? .*[^/]$/s.test(entry)) files.push({ path: entry.slice(3), added: null, removed: null });

  const at = { cwd: root, on }, changed = await times(files.map(({ path }) => path), at);
  // The folder of a deleted file changed with it.
  const gone = new Set(files.flatMap(({ path }) => {
    const folders = [];
    if (!changed.has(path)) for (let folder = parent(path); ; folder = parent(folder)) {
      folders.push(folder);
      if (folder === ".") break;
    }
    return folders;
  }));
  const folders = await times([...gone], at);
  if (gone.size && !folders.has(".")) return null;
  /** @param {string} path @returns {number} */
  const time = (path) => changed.get(path) ?? folders.get(path) ?? time(parent(path));
  return { root, repo, head, ref: ref.startsWith("refs/heads/") ? ref : null, files: files.map((file) => ({ ...file, changed: time(file.path) })), nested: await nestedOf(work, at) };
}
