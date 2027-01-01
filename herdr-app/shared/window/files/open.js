// Opens a file in its own tab, or shows the tab that has it. The pane's name is the file's key.
import { notify, panes, run, setShared, shared, spaces } from "herdr";
import { errorMessage } from "../../errors.js";
import { realPath } from "./disk.js";
import { globalFiles, isDirty, isGlobal, keepOpen, newId, previews, replaceTab } from "./editors.js";
import { GOTO, PREVIEW } from "./shared-keys.js";
import { EDITOR, fileKey, isKey } from "./key.js";
import { baseName } from "../../paths.js";
import { isMoving, leaveSpace } from "./move.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { Goto } from "./shared-keys.js" */
// `after` is the tab that was selected, and `old` the key of the preview to replace.
/** @typedef {{ id: string, key: string, before: string[], until: number, after?: string, old?: string }} Claim */
// `quiet` leaves the shown tab as it is.
/** @typedef {{ line?: number, column?: number, preview?: boolean, beside?: boolean, quiet?: boolean }} Look */

const OPENING = "workbench-editor.opening";
const OPEN_LIMIT = 5000;

/** Whether a new tab for this file is on its way. @param {string} key */
export function isOpening(key) {
  const claim = /** @type {Claim | null} */ (shared(OPENING));
  return claim?.key === key && Date.now() <= claim.until;
}

// `name` is the new tab's name. `line` and `column` count from 1. `preview`
// takes the place of the space's last preview. `beside` splits the space's
// focused pane, and such a file stays open.
/** @param {{ path: string, on?: string | null, space?: string | null, name?: string } & Look} file @param {AsyncContext} cx */
export async function openFile({ path, space, name = baseName(path), on: machine, ...look }, cx) {
  const on = machine || null;
  /** @type {string | null} */
  let real;
  try {
    // A deleted file with unsaved edits must still open, to give them back.
    real = await realPath(path, on) ?? (isDirty(fileKey(path, on)) ? path : null);
    if (!real) throw Error("This file no longer exists.");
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
  const last = old && !isDirty(old) && all.find((p) => p.mod === EDITOR && p.name === old);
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
