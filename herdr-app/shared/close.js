// Closing a tab or a pane ends what runs in it. This asks first when that
// would stop work: an agent that works or waits, one of its sub-agents, or a
// program in a shell. Most idle agents can be resumed, so one tab with one
// closes at once, and only many tabs at once ask about it.
import { openOverlay, panes, run, terminals } from "herdr";

/** @import { PaneInfo } from "herdr" */
/** `terminal`: what is busy or idle, to see later if it is still so. @typedef {{ line: string, busy: boolean, terminal: string }} Ending */

// Shared: the ID of each pinned tab to true. The closes of many tabs skip them.
export const PINNED = "workbench-tabs.pinned";

const LINES = 6;
const HEIGHT = 168, LINE = 24;
/** @type {Record<string, string>} */
const STATE = { working: "is working", blocked: "waits for you", done: "has finished", idle: "is idle" };

/**
 * The work in the terminals that this one started: they end with it, also one
 * with a tab of its own. A plain program, such as a server, reports no status.
 * @param {string} address @param {Set<string>} [skip] @returns {{ terminal: string, agent: boolean, name: string }[]}
 */
export function helpers(address, skip = new Set()) {
  const all = terminals(), seen = new Set([address]), found = [];
  for (const from of seen) for (const t of all) {
    // One that it started with --outlive-parent runs on.
    if (t.parent !== from || t.state !== "live" || t.die_with_parent === false || seen.has(t.address)) continue;
    seen.add(t.address);
    if (skip.has(t.address)) continue;
    // An agent that just started has no status yet.
    const agent = t.status === "working" || t.status === "blocked" || (!t.status && Boolean(t.program?.agent));
    if (agent || (!t.status && !t.program?.shell)) found.push({ terminal: t.address, agent, name: t.name || t.program?.name || "a program" });
  }
  return found;
}

/** What ends with these panes, the busy first. @param {PaneInfo[]} closing @returns {Ending[]} */
export function endings(closing) {
  /** @type {Ending[]} */
  const list = [], own = new Set(closing.map((pane) => pane.terminal));
  for (const pane of closing) {
    if (!pane.terminal) continue; // a file keeps its unsaved edits
    const name = pane.program?.name || "A program", title = (pane.title ?? "").trim();
    const about = title && title !== name && title !== pane.terminal ? `${name}, “${title}”,` : name;
    const { terminal } = pane, below = helpers(terminal, own), working = below.filter((t) => t.agent), programs = below.filter((t) => !t.agent);
    for (const t of below) own.add(t.terminal);
    if (pane.status) list.push({ line: `${about} ${STATE[pane.status] ?? "is open"}`, busy: pane.status === "working" || pane.status === "blocked", terminal });
    // It can work: an agent that just started, or a tool that never reports, has no status.
    else if (pane.program?.agent) list.push({ line: `${about} has not reported its state`, busy: true, terminal });
    else if (pane.program && !pane.program.shell) list.push({ line: `${about} is running`, busy: true, terminal });
    // One line for all sub-agents, and an entry for each one that joins them later.
    working.forEach((t, i) => list.push({ line: i ? "" : `${working.length} sub-agent${working.length === 1 ? " is" : "s are"} working for ${name}`, busy: true, terminal: t.terminal }));
    for (const t of programs) list.push({ line: `${t.name}, which ${name} started, is running`, busy: true, terminal: t.terminal });
  }
  return list.sort((a, b) => Number(b.busy) - Number(a.busy));
}

/** @param {{ title: string, detail: string, ends: Ending[], verb: string, command: { name: string, args?: Record<string, unknown> } }} question */
export function ask({ title, detail, ends, verb, command }) {
  const all = ends.map((e) => e.line).filter(Boolean), more = all.length - LINES;
  const lines = more > 0 ? [...all.slice(0, LINES), `and ${more} more`] : all;
  openOverlay({
    mod: "workbench-confirm", kind: "dialog", width: 460, height: HEIGHT + LINE * lines.length,
    props: { title, detail, lines, verb, destructive: true, command },
  });
}

/** Closes a pane, after a question if that stops work. @param {string} id */
export function closePane(id) {
  const pane = panes().find((p) => p.pane === id);
  if (!pane) return;
  const ends = endings([pane]).filter((e) => e.busy);
  if (!ends.length) run("pane.close", { pane: id });
  else ask({ title: "Close this pane?", detail: "This stops what runs in it.", ends, verb: "Close", command: { name: "pane.close", args: { pane: id } } });
}
