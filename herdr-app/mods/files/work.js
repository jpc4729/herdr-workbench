// What the row menu does to files on this Mac.
import { exec, shared } from "herdr";
import { DIRTY, fileKey, keyPath } from "../../shared/open.js";
import { folderOf } from "./menu.js";

/** @import { File } from "./menu.js" */
/** @typedef {"file" | "folder" | "rename"} Kind */

/** @param {string} root @param {string} path */
export const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
/** @param {string} root @param {string} path */
export const within = (root, path) => path === root || path.startsWith(under(root, ""));

const EXISTS = 9;
// $1 is the kind, $2 the new path and $3 the old one. It never replaces a file.
// macOS sees "a" and "A" as one file, so `same` lets a rename change only the case.
const MAKE = String.raw`
to=$2
if [ -e "$to" ] || [ -L "$to" ]; then
  [ "$4" = same ] && [ ! -L "$3" ] && [ ! -L "$to" ] && [ "$3" -ef "$to" ] || exit 9
  mv "$3" "$to"
  exit
fi
case $1 in
  file) mkdir -p "${"${to%/*}"}" && set -C && : > "$to" ;;
  folder) mkdir -p "$to" ;;
  rename) mv -n "$3" "$to" && [ ! -e "$3" ] && [ ! -L "$3" ] ;;
esac`;

/** Why a file cannot have this name, or "". @param {string} name @param {Kind} kind */
export function badName(name, kind) {
  if (/[\x00-\x1f\x7f]/.test(name)) return "A name cannot have a line break or a tab.";
  if (kind === "rename" && name.includes("/")) return "A name cannot have a slash.";
  return name.split("/").some((part) => !part.trim() || part === "." || part === "..") ? "This is not a name." : "";
}

/** Makes or renames a file and returns its full path. A new name can start with folders, as in VS Code. @param {Kind} kind @param {File} file the row that the menu was for @param {string} name */
export async function make(kind, file, name) {
  const old = file.path, folder = kind === "rename" ? folderOf({ ...file, dir: false }) : folderOf(file), to = under(folder, name);
  if (to === old) return to;
  /** @param {string} path */
  const plain = (path) => path.normalize("NFC").toLowerCase();
  const { code, stderr } = await exec("sh", ["-c", MAKE, "files", kind, to, old, kind === "rename" && plain(to) === plain(old) ? "same" : ""]);
  if (code === EXISTS) throw Error(`“${name}” already exists here.`);
  if (code !== 0) throw Error(stderr.trim().replace(/^.*?: /, "") || "That did not work.");
  return to;
}

/** Whether the file, or one in the folder, has unsaved edits. @param {File} file */
export function hasEdits({ place, on }) {
  return Object.entries(/** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {})
    .some(([key, dirty]) => dirty && within(place, keyPath(key)) && fileKey(keyPath(key), on) === key);
}

/** @param {string} command @param {string[]} args */
async function must(command, args) {
  const { code, stderr } = await exec(command, args);
  if (code !== 0) throw Error(stderr.trim() || "That did not work.");
}

/** A link goes alone: its target stays. @param {File} file */
export const trash = ({ path }) => must("/usr/bin/trash", [path]);
