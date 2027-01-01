// What a tab has and what it says about itself: on the row, in the list of hidden tabs, in its tooltip with one fact on each
// line, and in one sentence to a screen reader.
import { panes, spaces } from "herdr";
import { DIFFS, DIRTY, PINNED, TITLES, TROUBLE } from "../../../shared/window/files/shared-keys.js";
import { label, leadOf, shortFolder, showsPreview, tabFiles, tabNotes } from "../../../shared/window/layout/tab-names.js";
import { stateDetail } from "../../../shared/status.js";
import { entryKey, rowTabs, tabOf } from "../../../shared/window/files/global.js";
import { isGlobal } from "../../../shared/window/files/editors.js";
import { EDITOR, isKey, keyMachine, keyPath } from "../../../shared/window/files/key.js";
import { baseName } from "../../../shared/paths.js";
import { tableOf } from "../../../shared/table.js";
import { byTab } from "../model/panes.js";

/** @import { PaneInfo, SpaceInfo, TabInfo } from "herdr" */
/** @import { TabFile } from "../../../shared/window/layout/tab-names.js" */
/** `inside` has its panes and `lead` the main one. `note` tells it apart from a tab with the same name. `unsaved` is for edits that are not on disk, and `failed` if their save failed. `deleted`: the file is gone. `everywhere`: the file shows in all spaces, and `away` if its tab is not in this one.
 * @typedef {{ id: string, tab: TabInfo, name: string, note?: string, file?: TabFile, lead?: PaneInfo, inside: PaneInfo[], preview: boolean, pin: boolean, unsaved: boolean, failed: boolean, deleted: boolean, everywhere: boolean, away: boolean, tip: string, spoken: string }} Facts */

/** @param {string} tab */
export const pinned = (tab) => Boolean(tableOf(PINNED)[tabOf(tab)]);

/** @param {string} id @returns {{ space: SpaceInfo, tab: TabInfo } | null} */
export function find(id) {
  for (const space of spaces()) {
    const tab = space.tabs.find((t) => t.id === id);
    if (tab) return { space, tab };
  }
  return null;
}

export const shownTab = () => spaces().find((s) => s.active)?.tabs.find((t) => t.active);

/** The key of the file that a tab or an entry of the row shows, or null. In a split, this can be the file beside a terminal. @param {string} tab @param {PaneInfo[]} [inside] its panes */
export function keyOf(tab, inside = inTab(tab)) {
  const files = inside.filter(fileOf), lead = leadOf({ id: tab }, files);
  return entryKey(tab) ?? (files.find((p) => p.focused) ?? lead)?.name ?? null;
}

/** Whether a tab shows a file of all spaces. @param {string} tab @param {PaneInfo[]} [inside] its panes */
export const everywhere = (tab, inside) => isGlobal(keyOf(tab, inside));

/** Whether a file of all spaces is in this tab, also beside another file. @param {string} tab */
export const hasGlobal = (tab) => inTab(tab).some((p) => p.mod === EDITOR && isGlobal(p.name));

/** Whether the closes of many tabs leave this one open. @param {string} tab */
export const stays = (tab) => pinned(tab) || hasGlobal(tab);

/** @param {string} tab */
export const inTab = (tab) => panes().filter((p) => p.tab === tab);

/** Whether a tab has only files, all without unsaved edits. @param {string} tab */
export function savedFiles(tab) {
  const dirty = tableOf(DIRTY), inside = inTab(tab);
  return inside.length > 0 && inside.every((p) => p.mod === EDITOR && !dirty[p.name]);
}

/** The machine and path of a file pane. @param {PaneInfo | undefined} pane @returns {{ path: string, on: string | null } | null} */
export const fileOf = (pane) => pane?.mod === EDITOR && pane.name && isKey(pane.name) ? { path: keyPath(pane.name), on: keyMachine(pane.name) } : null;

/** The names that a tab gets from the file, the note or the diff in `pane`. @param {PaneInfo} pane @param {string} space @returns {string[]} */
export function openerNames(pane, space) {
  const diff = pane.mod === "workbench-changes" && tableOf(DIFFS)[space], file = fileOf(pane), title = file && tableOf(TITLES)[pane.name];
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
function words({ name, file, lead, tab, preview, pin, unsaved, failed, deleted, everywhere, away }, machine) {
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
    everywhere && (away ? "Shows in all spaces. Click to bring it to this one." : file ? "Shows in all spaces" : "Its file shows in all spaces"),
  ].filter(Boolean);
  return { tip: lines.join("\n"), spoken: [...lines, unsaved && !failed && "unsaved edits"].filter(Boolean).join(", ") };
}

/** What the row of a space shows: its tabs in their order, and the files of all spaces that are in another one. @param {SpaceInfo} space @param {(key: string) => boolean} [leaves] a file that closes right now @returns {Facts[]} */
export function rowFacts(space, leaves) {
  const { tabs, panes } = rowTabs(space, leaves), panesOf = byTab(panes);
  /** @param {TabInfo} tab */
  const main = (tab) => leadOf(tab, panesOf(tab.id));
  const files = tabFiles(tabs, main), notes = tabNotes(tabs, main, files), dirty = tableOf(DIRTY), trouble = tableOf(TROUBLE);
  return tabs.map((tab) => {
    // A split tab counts each of its files: closing the tab closes them all.
    const { id } = tab, lead = main(tab), file = files.get(id), inside = panesOf(id), editors = inside.filter((p) => p.mod === EDITOR);
    const failed = editors.some((p) => trouble[p.name] === "unsaved");
    const facts = {
      id, tab, lead, file, inside, name: label(tab, lead, file), note: notes.get(id), preview: showsPreview(id, inside), pin: pinned(id),
      everywhere: everywhere(id, inside), away: Boolean(entryKey(id)),
      failed, unsaved: failed || editors.some((p) => dirty[p.name]), deleted: Boolean(file) && trouble[lead.name] === "deleted",
    };
    return { ...facts, ...words(facts, space.machine) };
  });
}
