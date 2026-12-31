// The program of a terminal, as the search helper wants it to find the session.
import { terminals } from "herdr";
import { shownTerminal } from "./last-terminal.js";
import { clean } from "./place.js";

/** @import { PaneInfo, Status } from "herdr" */
/** A terminal with a program, such as an agent. `machine` is "" for this computer. @typedef {{ program: string, agent: boolean, name: string, title: string, terminal: string, machine: string, status: Status | null, live: { tool: string, pid: number, cwd: string } }} Target */

/** @param {PaneInfo} pane @param {string} name @returns {Target | null} */
export function targetOf(pane, name) {
  const terminal = terminals().find((t) => t.address === pane.terminal), program = pane.program ?? terminal?.program;
  if (!program?.key || program.shell) return null;
  return {
    program: program.name, agent: Boolean(program.agent),
    name: clean(name) || program.name, title: pane.title, terminal: pane.terminal, machine: pane.terminal.includes("/") ? pane.terminal.split("/")[0] : "", status: pane.status,
    live: { tool: program.key, pid: terminal?.foreground?.pid ?? 0, cwd: pane.cwd },
  };
}

/** @returns {Target | null} */
export function shownTarget() {
  const shown = shownTerminal();
  return shown && targetOf(shown.pane, shown.name);
}

/** @param {Target} target */
export const targetKey = ({ terminal, live }) => JSON.stringify([terminal, live]);
