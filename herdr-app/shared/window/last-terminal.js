// The terminal that the tab of a file, a diff or Insights stands for, because these
// tabs have no folder of their own. The Explorer and Git show the terminal's
// folder, Sharpen pastes into it and Checks
// shows its session. All mods share one memory of it.
import { focused, panes, run, spaces } from "herdr";
import { machineOf } from "../paths.js";
import { EDITOR, keyPath } from "./files/key.js";

/** The mod of a pane beside the terminal that it belongs to. */
export const ARTIFACTS = "workbench-artifacts";
const NO_TERMINAL = [EDITOR, ARTIFACTS, "workbench-prompt-insights", "workbench-changes"];
const PLACES = 200;

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @typedef {{ cwd: string, on: string | null, space?: string }} Place */

/** The pane of the last focused terminal of each space, and the address of that of each tab. @type {Map<string, string>} */
const last = (/** @type {any} */ (globalThis))[Symbol.for("workbench-files.terminals")] ??= new Map();

/** How many folders two paths share. @param {string} a @param {string} b */
function commonFolders(a, b) {
  const [x, y] = [a.split("/"), b.split("/")];
  const end = x.findIndex((name, i) => name !== y[i]);
  return end < 0 ? x.length : end;
}

/** The space's last focused terminal. After a restart, the one nearest to the shown file. @param {SpaceInfo | undefined} space @returns {PaneInfo | undefined} */
function lastTerminal(space) {
  const all = panes(), tabs = space?.tabs ?? [];
  const terminals = tabs.flatMap((tab) => all.filter((p) => p.tab === tab.id && p.terminal && p.cwd));
  const shown = tabs.find((tab) => tab.active)?.id;
  const file = all.find((p) => p.tab === shown && p.mod === EDITOR)?.name ?? "";
  const path = keyPath(file);
  return terminals.find((p) => p.pane === last.get(space.id))
    ?? terminals.sort((a, b) => commonFolders(path, b.cwd) - commonFolders(path, a.cwd))[0];
}

/** @param {string} tab */
const inTab = (tab) => `tab ${tab}`;

/** Keeps only the newest, because a space or a tab that closed stays here. @param {string} place @param {string} terminal */
function remember(place, terminal) {
  last.delete(place);
  last.set(place, terminal);
  if (last.size > PLACES) last.delete(last.keys().next().value);
}

/** The artifacts of a tab belong to this terminal from now on. @param {string} tab @param {string} terminal its address */
export function keepTerminal(tab, terminal) {
  remember(inTab(tab), terminal);
}

/** After a restart, the terminal that the artifacts of a tab belong to. @param {string} tab @param {string} terminal its address */
export function restoreTerminal(tab, terminal) {
  if (!last.has(inTab(tab))) remember(inTab(tab), terminal);
}

/** For artifacts, the last terminal of its own tab, and never one of another tab. Else the space's last one. @param {SpaceInfo | undefined} space @param {PaneInfo | undefined} pane the focused pane */
function terminalFor(space, pane) {
  if (pane?.mod !== ARTIFACTS) return lastTerminal(space);
  const beside = panes().filter((p) => p.tab === pane.tab && p.terminal && p.cwd);
  return beside.find((p) => p.terminal === last.get(inTab(pane.tab))) ?? beside[0];
}

/** The folder that the Explorer and Git show. @returns {Place} */
export function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : undefined;
  if (space && pane?.terminal) {
    remember(space.id, pane.pane);
    remember(inTab(pane.tab), pane.terminal);
  }
  // A terminal in the layout can be on another machine than the space.
  const layoutTerminal = f?.pane === null && f.cwd ? f.terminal : null;
  const on = layoutTerminal ? machineOf(layoutTerminal) || null : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || terminalFor(space, pane)?.cwd || space?.folder, on, space: space?.id };
}

/** The active tab's terminal, also from the artifacts beside it, or for the tab of a file, a diff or Insights the space's last one. @param {SpaceInfo | undefined} space */
export function activeTerminal(space) {
  location(); // remember it, also while the panels are hidden
  const tab = space?.tabs.find((t) => t.active);
  const pane = tab && panes().find((p) => p.tab === tab.id && p.focused);
  if (NO_TERMINAL.includes(pane?.mod)) return terminalFor(space, pane);
  return pane?.terminal && pane.cwd ? pane : undefined;
}

/** The shown space's last terminal, and what the user calls it. @returns {{ pane: PaneInfo, name: string } | null} */
export function shownTerminal() {
  const space = spaces().find((s) => s.active), pane = activeTerminal(space);
  if (!pane) return null;
  const tab = space.tabs.find((t) => t.id === pane.tab);
  return { pane, name: pane.name || (tab?.named ? tab.name : pane.title) || tab?.name || "the terminal" };
}

/** Gives the keyboard to that terminal, as Esc does in a panel. Says whether there is one. */
export function focusTerminal() {
  const shown = shownTerminal();
  if (shown) run("pane.focus", { pane: shown.pane.pane });
  return Boolean(shown);
}
