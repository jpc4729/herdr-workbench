// The search for the repositories below a folder that is not one itself, such as the parent folder of a task in several repos.

const DEPTH = 4; // with .git itself, so <owner>/<repo>/<checkout> is in reach
/** The most repositories that the panel lists. */
export const MAX = 100;

// A home folder and what is above it are too large to search, and macOS would ask for access to its private folders.
// Hidden folders and other disks are left out.
const LOOK = `cd -- "$1" && here=$(pwd -P) && home=$(cd -- "$HOME" && pwd -P) || exit 1
case "$home/" in "\${here%/}"/*) exit 1;; esac
find . -xdev -maxdepth ${DEPTH} \\( -name node_modules -o -name '.?*' ! -name .git \\) -prune -o -name .git -prune -print0 2>/dev/null; :`;

/** The arguments of `sh`. @param {string} folder */
export const lookArgs = (folder) => ["-c", LOOK, "changes", folder];

/** The names of the repositories, without those inside another one. @param {string} out */
export function reposIn(out) {
  const found = out.split("\0").filter(Boolean).map((path) => path.slice(2, -"/.git".length)), all = new Set(found);
  if (all.has("")) return []; // a repository that Git cannot open, and not a parent folder
  return found.filter((name) => {
    for (let at = name.lastIndexOf("/"); at > 0; at = name.lastIndexOf("/", at - 1)) if (all.has(name.slice(0, at))) return false;
    return true;
  }).sort();
}
