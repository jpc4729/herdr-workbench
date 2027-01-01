// The repos of the projects folder, <owner>/<repo>/<checkout>, and the ones that the user pinned.

/** `key` is owner/repo, and `path` the folder to open. @typedef {{ key: string, label: string, path: string, pinned: boolean }} Repo */

// No part starts with a dot, so no key leaves the projects folder.
const KEY = /^(?!\.)[^/\s\p{Cc}]+\/(?!\.)[^/\s\p{Cc}]+$/u;

/** The checkouts, three folders below `$1`, and the `.git` folder of each clone. It follows no link and shows no hidden folder. */
export const CHECKOUTS = `cd "$1" 2>/dev/null || exit 0
exec find . -mindepth 1 -maxdepth 4 \\( -type d -name .git -path './*/*/*/.git' -print0 \\
  -o \\( -name '.*' -o -path './*/*/*/*' \\) -prune -o -type d -path './*/*/*' -print0 \\)`;

/** Such as feat-9 before feat-10, and Beta between alpha and gamma. @param {string} text */
const natural = (text) => text.toLowerCase().replace(/\d+/g, (digits) => digits.padStart(12, "0"));
/** @param {string} a @param {string} b */
const inOrder = (a, b) => natural(a) < natural(b) ? -1 : 1;

/** The keys in the file of the pins, one on each line. @param {string | null} text */
export const pinsOf = (text) => [...new Set((text ?? "").split("\n"))].filter((key) => KEY.test(key));

/** @param {string[]} pins @param {string} key @param {boolean} pinned */
export function withPin(pins, key, pinned) {
  if (!KEY.test(key)) throw Error("Workbench can pin only owner/repo.");
  return pins.includes(key) === pinned ? pins : pinned ? [...pins, key] : pins.filter((pin) => pin !== key);
}

/** What `find` printed as repos, the pinned ones first. A repo opens in its clone, the last one of several, else in its first checkout. @param {string} found @param {string[]} pins @param {string} folder ends in a slash @returns {Repo[]} */
export function reposOf(found, pins, folder) {
  const paths = found.split("\0").filter((path) => path && !/\p{Cc}/u.test(path)).map((path) => path.slice(2));
  const clones = new Set(paths.filter((path) => path.endsWith("/.git")).map((path) => path.slice(0, -"/.git".length)));
  /** @type {Map<string, string>} */
  const repos = new Map();
  for (const path of paths.filter((path) => !path.endsWith("/.git")).sort(inOrder)) {
    const key = path.slice(0, path.lastIndexOf("/"));
    if (!repos.has(key) || clones.has(path)) repos.set(key, path);
  }
  const keys = [...pins.filter((key) => repos.has(key)), ...[...repos.keys()].filter((key) => !pins.includes(key)).sort(inOrder)];
  return keys.map((key) => ({ key, label: key.slice(key.indexOf("/") + 1), path: folder + repos.get(key), pinned: pins.includes(key) }));
}
