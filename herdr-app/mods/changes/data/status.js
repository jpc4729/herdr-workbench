// What the panel knows of a checkout after `git status`: its changed files in their groups, with the lines that each one
// adds and removes, what exactly is staged, and the merge that waits.
import { HERE, READ } from "../model/git.js";
import { readCounts, readStaged, readStatus } from "../model/status.js";
import { TIMEOUT, git, stagedNow } from "./git.js";

/** @import { Conflict } from "../../../shared/git/menu.js" */
/** @import { File, Totals } from "../model/status.js" */
/** @import { At } from "./git.js" */
/** `shown`, `add` and `del` are of the list. @typedef {Totals & { files: File[], shown: number, add: number, del: number }} Changed */

/** @param {At} at @param {File[]} files */
async function count(at, files) {
  for (const staged of [true, false]) {
    const counted = files.filter((file) => !file.fresh && (file.group === "staged") === staged);
    if (!counted.length) continue;
    const lines = readCounts(await git(at, [...READ, "diff", ...(staged ? ["--cached"] : []), "--numstat", "-z", "--no-renames"]));
    for (const file of counted) Object.assign(file, lines.get(file.path));
  }
  const fresh = files.filter((file) => file.fresh && !file.path.endsWith("/")), lines = await newLines(at, fresh.map(({ path }) => path));
  for (const file of fresh) file.add = lines.get(file.path) ?? 0;
}

const SMALL = 512; // blocks of 512 bytes: the panel counts at each refresh, so a large file has no count
// grep counts a last line without an end too, and nothing in a file that is not text.
const COUNT = `export LC_ALL=C; find "$@" -prune -type f -size -${SMALL} -exec grep -IHc "" {} + 2>/dev/null; :`;
/** How many lines each new file has. One that is large, a link, not text or with a line break in its name is not in it. @param {At} at @param {string[]} paths @returns {Promise<Map<string, number>>} */
async function newLines({ exec, root, on }, paths) {
  if (!paths.length) return new Map();
  // Without it, such as with too many long paths for one command, the list has no counts, but it still shows.
  const { stdout } = await exec("sh", ["-c", COUNT, "changes", ...paths.map((path) => `./${path}`)], { cwd: root, on, timeout: TIMEOUT }).catch(() => ({ stdout: "" }));
  return new Map([...stdout.matchAll(/^\.\/(.+):(\d+)$/gm)].map(([, path, lines]) => [path, Number(lines)]));
}

/** The files, and what exactly is staged: "" for nothing, or null if it is not what the status said. @param {At} at @param {string} status */
export async function readChanges(at, status) {
  const { stagedPaths, ...read } = readStatus(status), { files } = read;
  await count(at, files);
  /** @param {"add" | "del"} key */
  const sum = (key) => files.reduce((n, file) => n + file[key], 0);
  const changed = { ...read, shown: new Set(files.map(({ path }) => path)).size, add: sum("add"), del: sum("del") };
  if (!stagedPaths.length) return { ...changed, staged: "" };
  // Status and the raw staged diff are separate reads. A change between them
  // must never make a commit accept a different selection than the one on screen.
  const staged = await stagedNow(at), raw = readStaged(staged);
  for (const file of files) if (file.group === "staged") file.raw = raw.get(file.path);
  return { ...changed, staged: raw.size === stagedPaths.length && stagedPaths.every((path) => raw.has(path)) ? staged : null };
}

const STOPPED = `cd -- "$(git ${HERE} rev-parse --git-dir)" || exit
if [ -e MERGE_HEAD ]; then printf merge; elif [ -e rebase-merge/head-name ] || [ -e rebase-apply/rebasing ]; then printf rebase; fi`;
/** The merge or the rebase that waits here, or null. @param {At} at @returns {Promise<Conflict["op"] | null>} */
export async function stoppedIn({ exec, root, on }) {
  const op = (await exec("sh", ["-c", STOPPED, "changes"], { cwd: root, on })).stdout;
  return op === "merge" || op === "rebase" ? op : null;
}
