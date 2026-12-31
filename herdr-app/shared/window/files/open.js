// Opens a file in its own tab, or shows the tab that has it. Other mods link
// to this module, so it draws nothing. The pane's name is the file's key.
import { exec, home, notify, panes, run, setShared, shared, spaces } from "herdr";
import { errorMessage } from "../../errors.js";
import { tilde } from "../../paths.js";

/** @import { AsyncContext } from "gpui-kit" */
// `after` is the tab that was selected, and `old` the key of the preview to replace.
/** @typedef {{ id: string, key: string, before: string[], until: number, after?: string, old?: string }} Claim */
// `quiet` leaves the shown tab as it is.
/** @typedef {{ line?: number, column?: number, preview?: boolean, beside?: boolean, quiet?: boolean }} Look */
/** @typedef {{ key: string, line: number, column: number, id: string }} Goto */
/** `kept`: its editor closed and kept the edits. @typedef {{ until: number, kept?: boolean }} Move */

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
// Shared: file key to true for each file that moves to another space while its Markdown shows as it reads. Its next editor clears it.
export const RENDERED = "workbench-editor.rendered";
// Shared: a new value asks each open editor to save.
export const SAVE_ALL = "workbench-editor.save-all";
// Shared: true when edits of files save by themselves.
export const AUTOSAVE = "workbench-editor.autosave";
// Shared: file key to the name of its tab, for each file that shows in all spaces. Its editor goes to the
// space where the person opens it, because two editors of one file would share one draft.
const GLOBAL = "workbench-editor.global";
// Shared: file key to its move, for each file whose editor closes now to open in another space.
const MOVING = "workbench-editor.moving";
// Shared: the IDs of the last tabs and panes that closed because another one took their place.
const REPLACED = "workbench-editor.replaced";
const REPLACED_LIMIT = 50;
const OPENING = "workbench-editor.opening";
const OPEN_LIMIT = 5000;
const MOVE_LIMIT = 2000;
const LOOK_LIMIT = 3000; // a click must not show another space much later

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
  return tilde(path, home());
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

/** The files that show in all spaces, each with the name of its tab. @returns {Record<string, string>} */
export const globalFiles = () => /** @type {Record<string, string>} */ (shared(GLOBAL)) ?? {};

/** @param {string | null | undefined} key */
export const isGlobal = (key) => Boolean(key) && Object.hasOwn(globalFiles(), key);

/** Shows a file in all spaces under this name, or with null only where its tab is. @param {string} key @param {string | null} name */
export function setGlobal(key, name) {
  const { [key]: old, ...others } = globalFiles();
  if ((old ?? null) === name) return;
  // The next preview would close its tab.
  if (name !== null) keepOpen(key);
  // An old one keeps its place in the row.
  setShared(GLOBAL, name === null ? others : { ...globalFiles(), [key]: name });
}

/** The pane that edits a file. @param {string} key @param {import("herdr").PaneInfo[]} [all] */
export const editorOf = (key, all = panes()) => all.find((p) => p.mod === EDITOR && p.name === key);

/** @param {string} key @returns {Move | null} */
function moving(key) {
  const move = /** @type {Record<string, Move>} */ (shared(MOVING))?.[key];
  return move && Date.now() < move.until ? move : null;
}

/** @param {string} key @param {Move | null} move */
function setMove(key, move) {
  const { [key]: _, ...others } = /** @type {Record<string, Move>} */ (shared(MOVING)) ?? {};
  setShared(MOVING, move ? { ...others, [key]: move } : others);
}

/** Whether the editor of a file closes only to open in another space. @param {string} key */
export const isMoving = (key) => Boolean(moving(key));

/** The editor says that it closed, and that its draft is there for the next one. @param {string} key */
export function keptForMove(key) {
  const move = moving(key);
  if (move) setMove(key, { ...move, kept: true });
}

/** Whether a new tab for this file is on its way. @param {string} key */
export function isOpening(key) {
  const claim = /** @type {Claim | null} */ (shared(OPENING));
  return claim?.key === key && Date.now() <= claim.until;
}

/** @returns {string[]} */
export function replacedTabs() {
  const ids = shared(REPLACED);
  return Array.isArray(ids) ? ids : [];
}

/** Says that another tab or pane takes the place of this one, so its close is no close to reopen. @param {string} id */
export const replaceTab = (id) => { setShared(REPLACED, [...replacedTabs(), id].slice(-REPLACED_LIMIT)); };

/** Saves the edits of each open file, except over newer text on disk or a read-only file. */
export const saveAll = () => { setShared(SAVE_ALL, newId()); };

// GNU realpath also answers for a file that is not there.
const FOLDER = 2, REAL_PATH = `[ ! -d "$1" ] || exit ${FOLDER}; [ -e "$1" ] && realpath "$1"`;

/** @param {string} path @param {string | null} on @param {number} [timeout] */
const lookUp = (path, on, timeout) => exec("sh", ["-c", REAL_PATH, "sh", path], { on, ...(timeout ? { timeout } : {}) });

/** @param {string} path @param {string | null} on */
async function realPath(path, on) {
  const { code, stdout } = await lookUp(path, on);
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

/** Waits for something of Herdr, and gives whether it came. @param {() => boolean} done @param {AsyncContext} cx */
async function until(done, cx) {
  const end = Date.now() + MOVE_LIMIT;
  while (!done() && Date.now() < end) await cx.sleep(20);
  return done();
}

/**
 * Closes the editor of a file in its space, so that it can open in `target`: Herdr moves no tab to another space. False if it
 * stays there, and true if it is gone or another call moves it.
 * @param {import("herdr").PaneInfo} open @param {string | null} target @param {AsyncContext} cx
 */
async function leaveSpace({ pane, tab, name: key }, target, cx) {
  const there = () => panes().some((p) => p.pane === pane), home = () => spaces().find((s) => s.tabs.some((t) => t.id === tab)), from = home();
  if (!from || !target || from.id === target) return false;
  // The text of a deleted file, or edits that no draft has, are only in that editor.
  if (/** @type {Record<string, string>} */ (shared(TROUBLE))?.[key]) return false;
  // Two editors, as when an offline machine comes back with its tabs, share one draft: the other one could replace it.
  if (panes().filter((p) => p.mod === EDITOR && p.name === key).length > 1) return false;
  // A hidden editor does not read the disk, so it does not know that its file is gone. Unsaved edits have a draft.
  if (!/** @type {Record<string, boolean>} */ (shared(DIRTY))?.[key]) {
    const found = await lookUp(keyPath(key), keyMachine(key), LOOK_LIMIT).catch(/** @returns {null} */ () => null);
    if (found?.code !== 0) return false;
    if (isMoving(key) || !there()) return true;
  }
  setMove(key, { until: Date.now() + 2 * MOVE_LIMIT });
  /** Whether another tab or pane does not leave now. @param {string} id */
  const remains = (id) => !replacedTabs().includes(id);
  const alone = !panes().some((p) => p.tab === tab && p.pane !== pane && remains(p.pane));
  // Whether that space keeps another tab: others can have closed during the look at the disk, or can be on their way to another space.
  const othersStay = () => Boolean(home()?.tabs.some((t) => t.id !== tab && remains(t.id)));
  if (alone && !othersStay()) {
    // The last tab would close its space.
    run("tab.new", { space: from.id, focus: false, ...(from.folder ? { folder: from.folder } : {}) });
    if (!await until(othersStay, cx)) {
      setMove(key, null);
      return false;
    }
  }
  setMove(key, { until: Date.now() + MOVE_LIMIT });
  replaceTab(pane);
  if (alone) replaceTab(tab);
  if (alone) run("tab.close", { id: tab, confirmed: true });
  else run("pane.close", { pane });
  await until(() => !there() && Boolean(moving(key)?.kept), cx);
  setMove(key, null);
  return !there();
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
  const { beside } = file, key = fileKey(file.real, file.on), everywhere = isGlobal(key), preview = file.preview && !beside && !everywhere;
  // The person can go to another space while the editor of such a file closes.
  const space = file.space ?? (everywhere ? selectedTab().space?.id : null);
  const name = everywhere ? globalFiles()[key] : file.name;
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
    const same = editors.filter((p) => p.name === key), here = everywhere && spaces().find((s) => s.id === space);
    const open = same.find((p) => here && here.tabs.some((t) => t.id === p.tab)) ?? same[0];
    if (everywhere && first && !file.quiet) {
      // Another call moves it, as after a double click.
      if (isMoving(key)) {
        await cx.sleep(20);
        continue;
      }
      if (open && await leaveSpace(open, space, cx)) continue;
    }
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
        // A file of all spaces opens where the row already shows it, at the end.
        ...(tab && !beside && !everywhere ? { after: tab.id } : {}), ...(old ? { old } : {}),
      });
      // Before the tab, because a file that opens with unsaved edits stays open.
      keepOpen(key);
      if (preview && target) {
        const open = Object.entries(previews()).filter(([, other]) => editors.some((p) => p.name === other));
        setShared(PREVIEW, { ...Object.fromEntries(open), [target.id]: key });
      }
      newPane({ ...file, space, name });
    }
    first = false;
    await cx.sleep(20);
  }
}
