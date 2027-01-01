// What this window knows of sessions without a question to a program: those in its terminals, when others closed, and the
// names of their checkouts.
import { agents, panes, shared, spaces, terminals } from "herdr";
import { machineOf } from "../../paths.js";
import { hitState } from "../../status.js";
import { TOOL_OF } from "../../tools.js";
import { projectList } from "../../window/layout/views.js";
import { childTitle, clean, givenName, isChild, sessionName } from "../live/place.js";
import { sessionLabel } from "../live/session-label.js";
import { CLOSED_KEY, resumed } from "./model.js";

/** @import { Titled } from "../live/place.js" */
/** @import { Hit, Live } from "../request.js" */

/** The checkout of a session as Spaces names it. One that is not open there has only its folder. @param {Hit} hit */
export function searchCheckout({ cwd, machine }) {
  for (const { name, places } of projectList()) for (const { path, on, branch } of places) {
    if (branch && (on ?? "") === (machine ?? "") && `${cwd}/`.startsWith(`${path}/`)) return `${name} › ${branch}`;
  }
  return cwd.split("/").filter(Boolean).slice(-2).join(" › ");
}

// When each of them closed, by its key in the index.
export function closedTimes() {
  const list = shared(CLOSED_KEY);
  return Object.fromEntries((Array.isArray(list) ? list : []).map(({ profile, id, at }) => [`${profile}:${id}`, at]));
}

// As the states of Sessions: a result is done until the user reads it, and idle after that.
export function liveByMachine() {
  const reports = new Map(agents().map((a) => [a.address, a]));
  const all = panes(), visible = new Map(all.map((p) => [p.terminal, p]));
  const places = spaces(), running = /** @type {(ReturnType<typeof terminals>[number] & Titled)[]} */ (terminals());
  /** @type {Map<string, Live[]>} */
  const groups = new Map();
  for (const t of running) {
    const terminal = t.address;
    if (!terminal || t.state !== "live" || t.program?.shell) continue;
    const pane = visible.get(terminal), agent = reports.get(terminal);
    const program = pane?.program ?? agent?.program ?? t.program;
    const key = program?.key;
    if (!key || program.shell || (!program.agent && !agent && !TOOL_OF[key])) continue;
    const tool = TOOL_OF[key] ?? key;
    const status = pane ? pane.status : agent?.status ?? (t.status === "error" ? "blocked" : t.status);
    // As the row in Spaces and Agents, but a session without a name of its own keeps that of its terminal.
    const child = !pane || isChild(terminal, running, all);
    const shown = child ? childTitle({ ...t, program }, pane) : givenName(pane, places, all) || sessionName({ ...pane, program }, places, all).live;
    const machine = t.machine || machineOf(terminal);
    if (!groups.has(machine)) groups.set(machine, []);
    groups.get(machine).push({
      terminal, tool, state: hitState(status), profile: "", id: resumed(tool, t.foreground ?? {}),
      name: clean(shown || t.name) || program.name || tool,
      cwd: pane?.cwd || t.cwd || "", time: agent?.since ?? t.created_ms ?? 0,
      pid: t.foreground?.pid ?? 0, terminalPid: t.pid ?? 0, created: t.created_ms ?? 0, label: sessionLabel(t.labels),
    });
  }
  return groups;
}
