// What the tab for diffs of each space shows. Each space has at most one, and a shared value says what is in it, so that the
// next diff comes in the same tab.
import { panes, run, setShared, spaces } from "herdr";
import { DIFFS } from "../../../../shared/window/files/shared-keys.js";
import { tableOf } from "../../../../shared/table.js";

/** @import { File } from "../../model/status.js" */
/** @import { Commit } from "../../model/history.js" */
/** `cwd` is the folder of the terminal that it came from. @typedef {{ root: string, on: string | null, cwd?: string, above?: string, file?: Pick<File, "group" | "path" | "status" | "fresh">, commit?: Pick<Commit, "id" | "subject" | "author"> }} Target */
/** @typedef {{ target: Target, name: string, at: number }} Shown */

const OPENING = 500; // ms until Herdr shows a new tab

/** By the ID of the space. @returns {Record<string, Shown>} */
const shownDiffs = () => tableOf(DIFFS);

/** @param {string} space */
export const shownDiff = (space) => shownDiffs()[space]?.target;

/** The same for two equal targets, or "" without one. @param {Target | undefined} target */
export const targetKey = (target) => target ? [target.root, target.on, target.cwd, target.above, ...Object.values(target.file ?? target.commit)].join("\0") : "";

/** The pane of the space's diffs, and its tab. @param {string} space */
export function diffPane(space) {
  const tabs = spaces().find((s) => s.id === space)?.tabs ?? [], pane = panes().find((p) => p.mod === "workbench-changes" && tabs.some((tab) => tab.id === p.tab));
  return pane && { pane, tab: tabs.find((tab) => tab.id === pane.tab) };
}

/** Shows a diff in the space's tab for diffs, or in a new one. @param {string} space @param {Target} target @param {string} name the tab's name */
export function openDiff(space, target, name) {
  const old = shownDiffs(), last = old[space], now = Date.now(), open = diffPane(space), all = new Set(spaces().map(({ id }) => id));
  setShared(DIFFS, { ...Object.fromEntries(Object.entries(old).filter(([id]) => all.has(id))), [space]: { target, name, at: now } });
  if (!open) {
    if (last && now - last.at < OPENING) return; // its tab is on the way
    run("tab.new", { mod: "workbench-changes", props: { part: "diff", space }, name, space });
    return;
  }
  // A name that the user gave the tab stays.
  if (open.tab.name === last?.name) run("tab.rename", { id: open.tab.id, name });
  run("tab.select", { id: open.tab.id });
  run("pane.focus", { pane: open.pane.pane });
}
