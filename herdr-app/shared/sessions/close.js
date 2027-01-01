// Closing a tab or a pane ends what runs in it. This asks first when that
// would stop work: an agent that works or waits, one of its sub-agents, or a
// program in a shell. Most idle agents can be resumed, so one tab with one
// closes at once, and only many tabs at once ask about it.
import { closeOverlay, panes, terminals } from "herdr";
import { agentLine, askFirst, firstLines } from "../window/ask.js";
import { shortName } from "../words.js";

/** @import { PaneInfo } from "herdr" */
/** @import { Question } from "../window/ask.js" */
/** `work`: what is busy or idle, to see later if it is still the same. @typedef {{ line: string, busy: boolean, work: string }} Ending */

/** What a terminal does now: a yes for one program or one turn of an agent does not count for the next one there. @param {string} address */
export function workIn(address) {
  const terminal = terminals().find((t) => t.address === address), program = panes().find((p) => p.terminal === address)?.program ?? terminal?.program;
  // One program can take the place of another in the same process.
  return [address, terminal?.foreground?.pid, program?.name, terminal?.turn].filter((part) => part != null).join(":");
}

/** An agent that just started has no status yet, and one that stopped on an error waits for the user. @param {string | null | undefined} status */
const isBusy = (status) => !status || ["working", "blocked", "error"].includes(status);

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
    const agent = Boolean(t.status || t.program?.agent);
    if (agent || !t.program?.shell) found.push({ terminal: t.address, agent, busy: isBusy(t.status), name: t.name || t.program?.name || "a program" });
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
    const { terminal } = pane, work = workIn(terminal), below = helpers(terminal, own), subs = below.filter((t) => t.agent), programs = below.filter((t) => !t.agent);
    for (const t of below) own.add(t.terminal);
    if (pane.status) list.push({ line: agentLine({ program: name, title: named, status: pane.status }), busy: pane.status === "working" || pane.status === "blocked", work });
    // It can work: an agent that just started, or a tool that never reports, has no status.
    else if (pane.program?.agent) list.push({ line: `${about} has not reported its state`, busy: true, work });
    else if (pane.program && !pane.program.shell) list.push({ line: `${about} is running`, busy: true, work });
    // One line for the busy sub-agents and one for the idle, and an entry for each one that joins them later.
    for (const busy of [true, false]) {
      const some = subs.filter((t) => t.busy === busy), one = some.length === 1;
      some.forEach((t, i) => list.push({ line: i ? "" : `${some.length} sub-agent${one ? "" : "s"} of ${name} ${one ? "is" : "are"} ${busy ? "busy" : "idle"}`, busy, work: workIn(t.terminal) }));
    }
    for (const t of programs) list.push({ line: `${shortName(t.name)}, which ${name} started, is running`, busy: true, work: workIn(t.terminal) });
  }
  return list.sort((a, b) => Number(b.busy) - Number(a.busy));
}

/** What a question says of this work, or "" if nothing ends. @param {Ending[]} ends */
export const endWords = (ends) => [
  ends.some((e) => e.busy) && "This stops what runs there.",
  ends.some((e) => !e.busy) && "“Resume a session…” can reopen an idle Claude Code, Codex or Antigravity agent.",
].filter(Boolean).join(" ");

/** The work that ends with this terminal, with its own if it has a pane. @param {string} address */
export function busyWith(address) {
  const pane = panes().find((p) => p.terminal === address);
  if (pane) return endings([pane]).filter((e) => e.busy).map((e) => e.work);
  const own = terminals().some((t) => t.address === address && t.state === "live" && isBusy(t.status));
  return [...own ? [address] : [], ...helpers(address).filter((t) => t.busy).map((t) => t.terminal)].map(workIn);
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
