// What changes files on this Mac.
import { exec } from "herdr";
import { failureOf } from "../../../shared/errors.js";
import { shortName } from "../../../shared/words.js";
import { targetOf, under } from "../model/paths.js";

/** @import { File, Kind } from "../model/paths.js" */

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

/** Makes or renames a file and returns its full path. A new name can start with folders, as in VS Code. @param {Kind} kind @param {File} file the row that the menu was for @param {string} name */
export async function make(kind, file, name) {
  const old = file.path, folder = targetOf(kind, file), to = under(folder, name);
  if (kind === "rename" && to === old) return to;
  /** @param {string} path */
  const plain = (path) => path.normalize("NFC").toLowerCase();
  const made = await exec("sh", ["-c", MAKE, "files", kind, to, old, kind === "rename" && plain(to) === plain(old) ? "same" : "", folder]);
  if (made.code === EXISTS) throw Error(`“${shortName(name)}” already exists here.`);
  if (made.code === GONE) throw Error("The folder is no longer there.");
  if (made.code !== 0) throw Error(failureOf(made, kind === "rename" ? "Cannot rename it." : "Cannot create it.").replace(/^.*?: /, ""));
  return to;
}
