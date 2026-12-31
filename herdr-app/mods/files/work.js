// What the row menu does to files on this Mac.
import { exec, shared } from "herdr";
import { shortName } from "../../shared/window/ask.js";
import { DIRTY, editorOf, fileKey, globalFiles, keyPath, setGlobal } from "../../shared/window/files/open.js";
import { folderOf } from "./view/menu.js";

/** @import { File } from "./view/menu.js" */
/** @typedef {"file" | "folder" | "rename"} Kind */

/** @param {string} root @param {string} path */
export const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
/** @param {string} root @param {string} path */
export const within = (root, path) => path === root || path.startsWith(under(root, ""));

const EXISTS = 9, GONE = 8;
// $1 is the kind, $2 the new path, $3 the old one and $5 the folder. It never replaces a file, and makes no folder again that is gone.
// macOS sees "a" and "A" as one file, so `same` lets a rename change only the case.
const MAKE = String.raw`
to=$2
[ -d "$5" ] || exit 8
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
  if (/[\x00-\x1f\x7f]/.test(name)) return "Leave out line breaks and tabs.";
  if (kind === "rename" && name.includes("/")) return "Leave out the slash. Rename keeps it in its folder.";
  if (!name.split("/").some((part) => !part.trim() || part === "." || part === "..")) return "";
  return kind === "rename" ? "The system uses this name. Type another one." : "Leave out “.”, “..” and empty parts, as in api/users.ts.";
}

/** The folder of a new name. @param {Kind} kind @param {File} file */
export const targetOf = (kind, file) => folderOf(kind === "rename" ? { ...file, dir: false } : file);

/** Makes or renames a file and returns its full path. A new name can start with folders, as in VS Code. @param {Kind} kind @param {File} file the row that the menu was for @param {string} name */
export async function make(kind, file, name) {
  const old = file.path, folder = targetOf(kind, file), to = under(folder, name);
  if (to === old) return to;
  /** @param {string} path */
  const plain = (path) => path.normalize("NFC").toLowerCase();
  const { code, stderr } = await exec("sh", ["-c", MAKE, "files", kind, to, old, kind === "rename" && plain(to) === plain(old) ? "same" : "", folder]);
  if (code === EXISTS) throw Error(`“${shortName(name)}” already exists here.`);
  if (code === GONE) throw Error("The folder is no longer there.");
  if (code !== 0) throw Error(stderr.trim().replace(/^.*?: /, "") || (kind === "rename" ? "Cannot rename it." : "Cannot create it."));
  return to;
}

/** Whether the file, or one in the folder, has unsaved edits. @param {File} file */
export function hasEdits({ place, on }) {
  return Object.entries(/** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {})
    .some(([key, dirty]) => dirty && within(place, keyPath(key)) && fileKey(keyPath(key), on) === key);
}

/** A link goes alone: its target stays. @param {File} file */
export async function trash({ path, place }) {
  const { code, stderr } = await exec("/usr/bin/trash", [path]);
  if (code !== 0) throw Error(stderr.trim() || "macOS did not move it.");
  // An open tab keeps the text. A file of all spaces without a tab has nothing left to show.
  for (const key of Object.keys(globalFiles())) if (within(place, keyPath(key)) && fileKey(keyPath(key)) === key && !editorOf(key)) setGlobal(key, null);
}
