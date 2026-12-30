// Opens a file in its own tab, or shows the tab that has it. Other mods link
// to this module, so it draws nothing. The pane's name is the file's key.
import { exec, home, notify, panes, run, setShared, shared, spaces } from "herdr";

/** @import { AsyncContext } from "gpui-kit" */
// `after` is the tab that was selected, and `old` the key of the preview to replace.
/** @typedef {{ id: string, key: string, before: string[], until: number, after?: string, old?: string }} Claim */
// `quiet` leaves the shown tab as it is.
/** @typedef {{ line?: number, column?: number, preview?: boolean, beside?: boolean, quiet?: boolean }} Look */
/** @typedef {{ key: string, line: number, column: number, id: string }} Goto */

export const EDITOR = "workbench-editor";
// Shared: file key to true for each file with unsaved edits, open or closed.
export const DIRTY = "workbench-editor.dirty";
// Shared: file key to what is wrong with an open file: "unsaved" after a failed save, or "deleted".
export const TROUBLE = "workbench-editor.trouble";
// Shared: space ID to the file key of its preview, the one tab that the next preview replaces.
export const PREVIEW = "workbench-editor.preview";
// Shared: file key to the tab name that its note gave, so that a restart does
// not take the note's own name for one that the person chose.
export const TITLES = "workbench-editor.titles";
// Shared: space ID to what its tab for diffs shows, with the name of that tab.
export const DIFFS = "workbench-changes.diff";
// Shared: the place that a file's editor must go to. The editor clears it.
export const GOTO = "workbench-editor.goto";
// Shared: a new value asks each open editor to save.
export const SAVE_ALL = "workbench-editor.save-all";
// Shared: true when edits of files save by themselves.
export const AUTOSAVE = "workbench-editor.autosave";
// Shared: the IDs of the last tabs that closed because another one took their place.
const REPLACED = "workbench-editor.replaced";
const REPLACED_LIMIT = 50;
const OPENING = "workbench-editor.opening";
const OPEN_LIMIT = 5000;

// Herdr's errors that the person can meet, and what to do about them.
/** @type {[RegExp, string][]} */
const ERRORS = [
  [/valid UTF-8/, "This is not a UTF-8 text file. Open it in another app."],
  [/exceeds 1 MiB/, "Herdr edits text up to 1 MiB. Use another app for this file."],
  [/Permission denied/, "You do not have permission. Check the permissions of the file and its folder."],
  [/over the \d+-byte limit/, "They are too large to keep. Save the file."],
];

/** @param {unknown} error */
export function errorMessage(error) {
  const text = error instanceof Error ? error.message : String(error);
  const known = ERRORS.find(([pattern]) => pattern.test(text));
  return known ? known[1] : text.replace(/^`herdr\.\w+`: /, "").replace(/ \(os error \d+\)$/, "");
}

/** @param {string} path */
export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

// The file's name comes first, so that it still shows where a long key is cut off.
// Herdr trims a pane's name, so the key has no outer spaces.
/** @param {string} path @param {string | null} [on] */
export const fileKey = (path, on) => `${baseName(path).trim()} · ${on ? `${on}:` : ""}${path}`.trim();

// Neither a file's name nor a machine's has a slash, so the first one starts the path.
/** @param {string} key */
export const keyPath = (key) => key.slice(key.indexOf("/"));

/** The machine of a key's file, or null for this one. @param {string} key */
export function keyMachine(key) {
  const path = keyPath(key);
  return key.slice(`${baseName(path).trim()} · `.length, -path.length).replace(/:$/, "") || null;
}

/** Where a key's file is, as a person reads it. @param {string} key */
export function keyPlace(key) {
  const path = keyPath(key), name = `${baseName(path).trim()} · `;
  if (key.slice(name.length) !== path) return key.slice(name.length); // on another machine
  return path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path;
}

/** Whether a pane still has the name that openFile gave it. @param {string | null} name */
export const isKey = (name) => Boolean(name?.startsWith(`${baseName(keyPath(name)).trim()} · `));

const newId = () => `${Date.now()}-${Math.random()}`;

const previews = () => /** @type {Record<string, string>} */ (shared(PREVIEW)) ?? {};

/** Whether the next preview replaces this file's tab. @param {string} key */
export const isPreview = (key) => Object.values(previews()).includes(key);

/** Makes a preview an ordinary tab. @param {string} key */
export function keepOpen(key) {
  if (isPreview(key)) setShared(PREVIEW, Object.fromEntries(Object.entries(previews()).filter(([, other]) => other !== key)));
}

/** @returns {string[]} */
export function replacedTabs() {
  const ids = shared(REPLACED);
  return Array.isArray(ids) ? ids : [];
}

/** Says that another tab takes the place of this one, so its close is no close to reopen. @param {string} id */
export const replaceTab = (id) => { setShared(REPLACED, [...replacedTabs(), id].slice(-REPLACED_LIMIT)); };

/** Saves the edits of each open file, except over newer text on disk or a read-only file. */
export const saveAll = () => { setShared(SAVE_ALL, newId()); };

// GNU realpath also answers for a file that is not there.
const FOLDER = 2, REAL_PATH = `[ ! -d "$1" ] || exit ${FOLDER}; [ -e "$1" ] && realpath "$1"`;

/** @param {string} path @param {string | null} on */
async function realPath(path, on) {
  const { code, stdout } = await exec("sh", ["-c", REAL_PATH, "sh", path], { on });
  if (code === 0) return stdout.replace(/\n$/, "");
  if (code === FOLDER) throw Error("This is a folder, not a file."); // such as a submodule in Git
  // A deleted file with unsaved edits must still open, to give them back.
  const drafts = /** @type {Record<string, boolean>} */ (shared(DIRTY));
  if (drafts?.[fileKey(path, on)]) return path;
  throw Error("This file no longer exists.");
}

// `name` is the new tab's name. `line` and `column` count from 1. `preview`
// takes the place of the space's last preview. `beside` splits the space's
// focused pane, and such a file stays open.
/** @param {{ path: string, on?: string | null, space?: string | null, name?: string } & Look} file @param {AsyncContext} cx */
export async function openFile({ path, space, name = baseName(path), on: machine, ...look }, cx) {
  const on = machine || null;
  /** @type {string} */
  let real;
  try {
    real = await realPath(path, on);
  } catch (e) {
    notify({ level: "error", title: `Cannot open ${name}`, body: errorMessage(e) });
    return;
  }
  await showFile({ real, on, space, name, ...look }, cx);
}

/** @param {string} key @param {Look} look */
function askPlace(key, { line, column = 1 }) {
  const old = /** @type {Goto | null} */ (shared(GOTO));
  if (line) setShared(GOTO, { key, line, column, id: newId() });
  else if (old?.key === key) setShared(GOTO, null); // from a try that did not open
}

/** The space's selected tab. @param {string | null} [space] */
function selectedTab(space) {
  const target = spaces().find((s) => space ? s.id === space : s.active);
  return { space: target, tab: target?.tabs.find((t) => t.active) };
}

/** Puts a new tab after the one that was selected, or in place of the old preview. @param {string} id @param {Claim} claim */
function placeTab(id, { after, old }) {
  const tabs = spaces().find((s) => s.tabs.some((t) => t.id === id))?.tabs;
  const tab = tabs?.find((t) => t.id === id), all = panes();
  // Edits and a split keep the old preview: only a clean file alone in its tab goes.
  const last = old && !/** @type {Record<string, boolean>} */ (shared(DIRTY))?.[old] && all.find((p) => p.mod === EDITOR && p.name === old);
  const replaced = last && all.filter((p) => p.tab === last.tab).length === 1 ? tabs?.find((t) => t.id === last.tab) : null;
  const before = tabs?.find((t) => t.id === after);
  const index = replaced ? replaced.index : before && before.index + 1;
  if (tab && index && tab.index > index) run("tab.move", { id, index });
  if (!tab || !replaced) return;
  replaceTab(replaced.id);
  run("tab.close", { id: replaced.id });
}

// Opens the new pane of a claim. Herdr says later which one it is.
/** @param {{ real: string, on: string | null, space?: string | null, name: string } & Look} file */
function newPane({ real, on, space, name, beside, quiet }) {
  // localStorage goes by the text of the props, and a restart sorts their
  // names. Only a local file has a draft, so it gets one prop.
  const props = on ? { on, path: real } : { path: real };
  const { space: target, tab } = selectedTab(space), inTab = panes().filter((p) => p.tab === tab?.id);
  const pane = beside && (inTab.find((p) => p.focused) ?? inTab[0]);
  if (!pane) return run("tab.new", { mod: EDITOR, props, name, ...(space ? { space } : {}), ...(quiet ? { focus: false } : {}) });
  if (!target.active) run("tab.select", { id: tab.id });
  run("pane.split", { direction: "right", pane: pane.pane, mod: EDITOR, props });
}

// A new pane has no name and does not say which file it shows. So one file
// opens at a time, in all mods: a shared claim holds the key that the next
// new pane gets. Each waiting call can name that pane, so a caller that
// closes halfway leaves no second tab, and its claim expires.
/** @param {{ real: string, on: string | null, space?: string | null, name: string } & Look} file @param {AsyncContext} cx */
export async function showFile(file, cx) {
  const { name, space, beside } = file, key = fileKey(file.real, file.on), preview = file.preview && !beside;
  askPlace(key, file);
  // A pane that the person just renamed gets its key back within 500 ms.
  for (let i = 0; i < 30 && panes().some((p) => p.mod === EDITOR && p.name && !isKey(p.name)); i++) await cx.sleep(20);
  let first = true, mine = "";
  /** The new pane that this call named. @type {{ pane: string, key: string } | null} */
  let renamed = null;
  for (;;) {
    const editors = panes().filter((p) => p.mod === EDITOR);
    let claim = /** @type {Claim | null} */ (shared(OPENING));
    if (claim && editors.some((p) => p.name === claim.key)) {
      setShared(OPENING, null);
      claim = null;
    }
    const open = editors.find((p) => p.name === key);
    if (open) {
      if (!preview) keepOpen(key);
      // A tab that opened during the wait has already been shown. The person
      // may have opened another file since.
      if (first && !file.quiet) {
        run("tab.select", { id: open.tab });
        run("pane.focus", { pane: open.pane }); // in a split, another pane can have the focus
      }
      return;
    }
    // The person can close the new tab at once.
    if (renamed?.key === key && !editors.some((p) => p.pane === renamed.pane)) {
      if (claim?.key === key) setShared(OPENING, null);
      return;
    }
    if (mine && claim?.id !== mine) return; // another call saw the name and cleared the claim
    const expired = !claim || Date.now() > claim.until;
    const fresh = claim && editors.find((p) => !p.name && !claim.before.includes(p.pane));
    if (fresh && fresh.pane !== renamed?.pane) {
      renamed = { pane: fresh.pane, key: claim.key };
      const { after, old, ...rest } = claim;
      // An old claim needs time for the name to show. Its tab stays where the person has seen it.
      setShared(OPENING, expired ? { ...rest, until: Date.now() + OPEN_LIMIT } : rest);
      run("pane.rename", { pane: fresh.pane, name: claim.key });
      if (!expired) placeTab(fresh.tab, claim);
    } else if (expired && mine) {
      setShared(OPENING, null);
      notify({ level: "error", title: `Cannot open ${name}`, body: "Herdr did not open a tab for it." });
      return;
    } else if (expired) {
      mine = newId();
      const { space: target, tab } = selectedTab(space), old = preview ? previews()[target?.id] : undefined;
      setShared(OPENING, {
        id: mine, key, before: editors.map((p) => p.pane), until: Date.now() + OPEN_LIMIT,
        ...(tab && !beside ? { after: tab.id } : {}), ...(old ? { old } : {}),
      });
      // Before the tab, because a file that opens with unsaved edits stays open.
      keepOpen(key);
      if (preview && target) {
        const open = Object.entries(previews()).filter(([, other]) => editors.some((p) => p.name === other));
        setShared(PREVIEW, { ...Object.fromEntries(open), [target.id]: key });
      }
      newPane(file);
    }
    first = false;
    await cx.sleep(20);
  }
}
