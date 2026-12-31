// Closing a tab or a pane ends what runs in it. This asks first when that
// would stop work: an agent that works or waits, one of its sub-agents, or a
// program in a shell. Most idle agents can be resumed, so one tab with one
// closes at once, and only many tabs at once ask about it.
import { closeOverlay, panes, run, terminals } from "herdr";
import { agentLine, askFirst, firstLines, shortName } from "../window/ask.js";

/** @import { PaneInfo } from "herdr" */
/** @import { Question } from "../window/ask.js" */
/** `terminal`: what is busy or idle, to see later if it is still so. @typedef {{ line: string, busy: boolean, terminal: string }} Ending */

// Shared: the ID of each pinned tab to true. The closes of many tabs skip them.
export const PINNED = "workbench-tabs.pinned";

/**
 * The work in the terminals that this one started: they end with it, also one
 * with a tab of its own. A plain program, such as a server, reports no status.
 * @param {string} address @param {Set<string>} [skip] @returns {{ terminal: string, agent: boolean, busy: boolean, name: string }[]}
 */
export function helpers(address, skip = new Set()) {
  const all = terminals(), seen = new Set([address]), found = [];
  for (const from of seen) for (const t of all) {
    // One that it started with --outlive-parent runs on.
    if (t.parent !== from || t.state !== "live" || t.die_with_parent === false || seen.has(t.address)) continue;
    seen.add(t.address);
    if (skip.has(t.address)) continue;
    // An agent that just started has no status yet, and one that stopped on an error waits for the user.
    const agent = Boolean(t.status || t.program?.agent), busy = !t.status || ["working", "blocked", "error"].includes(t.status);
    if (agent || !t.program?.shell) found.push({ terminal: t.address, agent, busy, name: t.name || t.program?.name || "a program" });
  }
  return found;
}

/**
 * What ends with these panes, the busy first. `nameOf` gives the name that a list shows for a pane.
 * @param {PaneInfo[]} closing @param {(pane: PaneInfo) => string | null | undefined} [nameOf] @returns {Ending[]}
 */
export function endings(closing, nameOf = (pane) => pane.title) {
  /** @type {Ending[]} */
  const list = [], own = new Set(closing.map((pane) => pane.terminal));
  for (const pane of closing) {
    if (!pane.terminal) continue; // a file keeps its unsaved edits
    const name = pane.program?.name || "A program", title = (nameOf(pane) ?? "").trim();
    const named = title !== name && title !== pane.terminal ? title : "", about = named ? `${name}, “${shortName(named)}”,` : name;
    const { terminal } = pane, below = helpers(terminal, own), subs = below.filter((t) => t.agent), programs = below.filter((t) => !t.agent);
    for (const t of below) own.add(t.terminal);
    if (pane.status) list.push({ line: agentLine({ program: name, title: named, status: pane.status }), busy: pane.status === "working" || pane.status === "blocked", terminal });
    // It can work: an agent that just started, or a tool that never reports, has no status.
    else if (pane.program?.agent) list.push({ line: `${about} has not reported its state`, busy: true, terminal });
    else if (pane.program && !pane.program.shell) list.push({ line: `${about} is running`, busy: true, terminal });
    // One line for the busy sub-agents and one for the idle, and an entry for each one that joins them later.
    for (const busy of [true, false]) {
      const some = subs.filter((t) => t.busy === busy), one = some.length === 1;
      some.forEach((t, i) => list.push({ line: i ? "" : `${some.length} sub-agent${one ? "" : "s"} of ${name} ${one ? "is" : "are"} ${busy ? "busy" : "idle"}`, busy, terminal: t.terminal }));
    }
    for (const t of programs) list.push({ line: `${shortName(t.name)}, which ${name} started, is running`, busy: true, terminal: t.terminal });
  }
  return list.sort((a, b) => Number(b.busy) - Number(a.busy));
}

/** @type {string | undefined} the last question */
let asked;

/**
 * Asks before `ends` stop, and takes the place of an open question: ⌘W reaches the tab bar also while a dialog shows.
 * @param {Omit<Question, "lines"> & { ends: Ending[] }} question
 */
export function ask({ ends, destructive = true, ...rest }) {
  if (asked) closeOverlay(asked);
  asked = askFirst({ ...rest, destructive, lines: firstLines(ends.map((e) => e.line).filter(Boolean)) });
}

/** Closes a pane, after a question if that stops work. @param {string} id @param {(pane: PaneInfo) => string} [nameOf] as for endings @param {() => void} [opening] runs before the question @returns {void} */
export function closePane(id, nameOf, opening) {
  const pane = panes().find((p) => p.pane === id);
  if (!pane) return;
  const ends = endings([pane], nameOf).filter((e) => e.busy);
  if (!ends.length) return void run("pane.close", { pane: id });
  opening?.();
  ask({ title: "Close this pane?", detail: "This stops what runs in it.", ends, verb: "Close pane", command: { name: "pane.close", args: { pane: id } } });
}
