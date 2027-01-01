// The paths of a file: its folder, and what a new name may be.

/**
 * What the menu and its commands know of a row. `path` is full, as the panel shows it, and `place` is the
 * same with a real folder. `relative` starts at the repository, or at the project's folder without one.
 * `root`: it is the project's folder itself, which the Explorer must not move or delete.
 * @typedef {{ path: string, place: string, relative: string, dir: boolean, gone: boolean, root?: boolean, on: string | null, space?: string }} File
 */
/** @typedef {"file" | "folder" | "rename"} Kind */

/** @param {string} root @param {string} path */
export const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;

/** The folder above a path. @param {string} path */
export const above = (path) => path.slice(0, path.lastIndexOf("/")) || "/";

/** The folder that a new file or a terminal goes to. @param {File} file */
export const folderOf = ({ path, dir }) => dir ? path : above(path);

/** The folder of a new name. @param {Kind} kind @param {File} file */
export const targetOf = (kind, file) => kind === "rename" ? above(file.path) : folderOf(file);

/** Why a file cannot have this name, or "". @param {string} name @param {Kind} kind */
export function badName(name, kind) {
  if (/[\x00-\x1f\x7f]/.test(name)) return "Leave out line breaks and tabs.";
  if (kind === "rename" && name.includes("/")) return "Leave out the slash. Rename keeps it in its folder.";
  if (!name.split("/").some((part) => !part.trim() || part === "." || part === "..")) return "";
  return kind === "rename" ? "The system uses this name. Type another one." : "Leave out “.”, “..” and empty parts, as in api/users.ts.";
}
