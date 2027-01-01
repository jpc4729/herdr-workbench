// The name that an editor's pane has: the key of its file. All mods find the editor of a file by it.
import { baseName, tilde } from "../../paths.js";

/** The mod that edits a file. */
export const EDITOR = "workbench-editor";

// The file's name comes first, so that it still shows where a long key is cut off.
/** @param {string} path */
const start = (path) => `${baseName(path).trim()} · `;

// Herdr trims a pane's name, so a slash, which no file has at its end, keeps a space there.
/** @param {string} path @param {string | null} [on] */
export const fileKey = (path, on) => `${start(path)}${on ? `${on}:` : ""}${path}${/\s$/.test(path) ? "/" : ""}`;

// Neither a file's name nor a machine's has a slash, so the first one starts the path.
/** @param {string} key */
export const keyPath = (key) => key.slice(key.indexOf("/")).replace(/\/$/, "");

/** The machine of a key's file, or null for this one. @param {string} key */
export const keyMachine = (key) => key.slice(start(keyPath(key)).length, key.indexOf("/")).replace(/:$/, "") || null;

/** Where a key's file is, as a person reads it. @param {string} key @param {string} home the folder that `~` stands for */
export function keyPlace(key, home) {
  const path = keyPath(key), on = keyMachine(key);
  return on ? `${on}:${path}` : tilde(path, home);
}

/** Whether a pane still has the name that openFile gave it. @param {string | null} name */
export const isKey = (name) => Boolean(name?.startsWith(start(keyPath(name))));
