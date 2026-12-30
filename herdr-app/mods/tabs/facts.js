// What a tab has and what it says about itself: on the row, in the list of hidden tabs, in its tooltip with one fact on each
// line, and in one sentence to a screen reader.
import { panes, shared } from "herdr";
import { PINNED } from "../../shared/sessions/close.js";
import { label, leadOf, shortFolder, showsPreview, tabFiles, tabNotes } from "../../shared/sessions/label.js";
import { stateDetail } from "../../shared/sessions/live.js";
import { DIFFS, DIRTY, EDITOR, TITLES, TROUBLE, baseName, isKey, keyPath } from "../../shared/window/open.js";

/** @import { PaneInfo, SpaceInfo, TabInfo } from "herdr" */
/** @import { TabFile } from "../../shared/sessions/label.js" */
/** `inside` has its panes and `lead` the main one. `note` tells it apart from a tab with the same name. `unsaved` is for edits that are not on disk, and `failed` if their save failed. `deleted`: the file is gone.
 * @typedef {{ id: string, tab: TabInfo, name: string, note?: string, file?: TabFile, lead?: PaneInfo, inside: PaneInfo[], preview: boolean, pin: boolean, unsaved: boolean, failed: boolean, deleted: boolean, tip: string, spoken: string }} Facts */

/** @param {string} key */
const marks = (key) => /** @type {Record<string, any>} */ (shared(key)) ?? {};

/** @param {string} tab */
export const pinned = (tab) => Boolean(marks(PINNED)[tab]);

/** @param {string} tab */
export const inTab = (tab) => panes().filter((p) => p.tab === tab);

/** Whether a tab has only files, all without unsaved edits. @param {string} tab */
export function savedFiles(tab) {
  const dirty = marks(DIRTY), inside = inTab(tab);
  return inside.length > 0 && inside.every((p) => p.mod === EDITOR && !dirty[p.name]);
}

/** The machine and path of a file pane. @param {PaneInfo | undefined} pane @returns {{ path: string, on: string | null } | null} */
export function fileOf(pane) {
  if (pane?.mod !== EDITOR || !pane.name || !isKey(pane.name)) return null;
  const path = keyPath(pane.name), rest = pane.name.slice(0, -path.length), on = rest.slice(rest.lastIndexOf(" · ") + 3);
  return { path, on: on ? on.replace(/:$/, "") : null };
}

/** The names that a tab gets from the file, the note or the diff in `pane`. @param {PaneInfo} pane @param {string} space @returns {string[]} */
export function openerNames(pane, space) {
  const diff = pane.mod === "workbench-changes" && marks(DIFFS)[space], file = fileOf(pane), title = file && marks(TITLES)[pane.name];
  return [diff && diff.name, file && baseName(file.path), title].filter(Boolean);
}

/** What a closed tab was, or null when it cannot come back. @param {PaneInfo} pane @returns {import("./history.js").What | null} */
export function whatOf(pane) {
  const file = fileOf(pane);
  if (file) return { kind: "file", ...file };
  if (!pane.terminal) return null;
  if (pane.program?.agent) return { kind: "agent", tool: pane.program.key, title: pane.title };
  return { kind: "shell", folder: pane.cwd };
}

/** @param {Omit<Facts, "tip" | "spoken">} facts @param {string | null} machine the one of the space */
function words({ name, file, lead, tab, preview, pin, unsaved, failed, deleted }, machine) {
  const folder = lead?.terminal && lead.cwd;
  const lines = [
    ...(file ? [file.place, name !== file.name && name] : [name]),
    folder && (machine ? folder : shortFolder(folder)),
    // An idle agent and a shell need no word.
    ["blocked", "working", "done"].includes(tab.status) && stateDetail(tab.status),
    deleted && "This file was deleted on disk",
    failed && "The edits of this file are not saved",
    preview && "Preview: the next file takes its place. Double-click to keep it open.",
    pin && "Pinned",
  ].filter(Boolean);
  return { tip: lines.join("\n"), spoken: [...lines, unsaved && !failed && "unsaved edits"].filter(Boolean).join(", ") };
}

/** All tabs of a space, in their order. @param {SpaceInfo} space @param {PaneInfo[]} [all] @returns {Facts[]} */
export function tabFacts({ tabs, machine }, all = panes()) {
  /** @param {TabInfo} tab */
  const main = (tab) => leadOf(tab, all);
  const files = tabFiles(tabs, main), notes = tabNotes(tabs, main, files), dirty = marks(DIRTY), trouble = marks(TROUBLE);
  return tabs.map((tab) => {
    // A split tab counts each of its files: closing the tab closes them all.
    const { id } = tab, lead = main(tab), file = files.get(id), inside = all.filter((p) => p.tab === id), editors = inside.filter((p) => p.mod === EDITOR);
    const failed = editors.some((p) => trouble[p.name] === "unsaved");
    const facts = {
      id, tab, lead, file, inside, name: label(tab, lead, file), note: notes.get(id), preview: showsPreview(id, all), pin: pinned(id),
      failed, unsaved: failed || editors.some((p) => dirty[p.name]), deleted: Boolean(file) && trouble[lead.name] === "deleted",
    };
    return { ...facts, ...words(facts, machine) };
  });
}
