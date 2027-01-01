// What all mods know of the editors of files, in the shared memory of Herdr: unsaved edits, previews, the files of all spaces
// and the tabs that another one replaced. shared-keys.js has the keys that other files use.
import { panes, setShared, shared } from "herdr";
import { EDITOR } from "./key.js";
import { DIRTY, PREVIEW, SAVE_ALL } from "./shared-keys.js";
import { setEntry, tableOf } from "../../table.js";

// Shared: file key to the name of its tab, for each file that shows in all spaces. Its editor goes to the
// space where the person opens it, because two editors of one file would share one draft.
const GLOBAL = "workbench-editor.global";
// Shared: the IDs of the last tabs and panes that closed because another one took their place.
const REPLACED = "workbench-editor.replaced";
const REPLACED_LIMIT = 50;

export const newId = () => `${Date.now()}-${Math.random()}`;

/** Whether a file has unsaved edits, also if it is closed. @param {string} key */
export const isDirty = (key) => Boolean(tableOf(DIRTY)[key]);

/** The preview of each space, by the ID of the space. @returns {Record<string, string>} */
export const previews = () => tableOf(PREVIEW);

/** Whether the next preview replaces this file's tab. @param {string} key */
export const isPreview = (key) => Object.values(previews()).includes(key);

/** Makes a preview an ordinary tab. @param {string} key */
export function keepOpen(key) {
  if (isPreview(key)) setShared(PREVIEW, Object.fromEntries(Object.entries(previews()).filter(([, other]) => other !== key)));
}

/** The files that show in all spaces, each with the name of its tab. @returns {Record<string, string>} */
export const globalFiles = () => tableOf(GLOBAL);

/** @param {string | null | undefined} key */
export const isGlobal = (key) => Boolean(key) && Object.hasOwn(globalFiles(), key);

/** Shows a file in all spaces under this name, or with null only where its tab is. @param {string} key @param {string | null} name */
export function setGlobal(key, name) {
  // The next preview would close its tab.
  if (name !== null) keepOpen(key);
  setEntry(GLOBAL, key, name);
}

/** The pane that edits a file. @param {string} key @param {import("herdr").PaneInfo[]} [all] */
export const editorOf = (key, all = panes()) => all.find((p) => p.mod === EDITOR && p.name === key);

/** @returns {string[]} */
export function replacedTabs() {
  const ids = shared(REPLACED);
  return Array.isArray(ids) ? ids : [];
}

/** Says that another tab or pane takes the place of this one, so its close is no close to reopen. @param {string} id */
export const replaceTab = (id) => { setShared(REPLACED, [...replacedTabs(), id].slice(-REPLACED_LIMIT)); };

/** Saves the edits of each open file, except over newer text on disk or a read-only file. */
export const saveAll = () => { setShared(SAVE_ALL, newId()); };
