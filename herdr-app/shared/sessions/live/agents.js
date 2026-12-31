// The live agents and terminals: their states in words, their order, and which rows they become.

import { childTitle, isChild, sessionName, workbenchLabels } from "./place.js";
import { age } from "../../time.js";
import { total } from "../../words.js";

/** @import { AgentInfo, PaneInfo, Program, SpaceInfo, Status, TerminalSelectionState } from "herdr" */
/** @import { Worker, Workers } from "./runs.js" */
/** @typedef {TerminalSelectionState & {address: string, parent?: string, keep?: boolean, state: string, status?: string, labels?: Record<string, string>, name?: string, title?: string, template?: string, cwd?: string, machine?: string, created_ms?: number, turn?: number, program?: Program, foreground?: {pid?: number, argv?: string[], name?: string}, report?: {state?: string, app?: string, kind?: string}}} Terminal */
/** @typedef {{terminal: Terminal, pane: PaneInfo | null, title: string, workbench: string | null, status: Status | null, lines: string[], exited: boolean}} Helper */

const STATE = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
/** @param {Status | null} status */
export const stateWords = (status) => STATE[status] ?? "Unreported";
// The states of the search helper as the ones of an agent.
/** @type {Record<string, Status>} */
export const HIT_STATES = { blocked: "blocked", running: "working", completed: "done", idle: "idle" };
// What follows a number of agents, such as "2 need you" and "1 working".
/** @param {Status | "unreported"} status @param {number} count */
export const countWords = (status, count) => status === "blocked" && count !== 1 ? "need you" : stateWords(/** @type {Status} */ (status)).toLowerCase();

/** @param {Status | null} status @param {string} [age] @param {string} [reason] @param {string} [words] in place of the state */
export function stateDetail(status, age, reason, words = status === "done" ? "Done, unread" : stateWords(status)) {
  return [age ? `${words} for ${age}` : words, reason].filter(Boolean).join(" · ");
}

/** What the row of a worker says beside its name, and the icon for it in a narrow list. @typedef {{ text: string, icon: string }} Mark */

/** What the coordinator has to do about a worker's report, in full and for the row. @type {Record<string, { words: string, mark: Mark }>} */
const NEEDS = {
  verify: { words: "Report not checked", mark: { text: "Not checked", icon: "clipboard-list" } },
  answer: { words: "Waits for its coordinator", mark: { text: "Waits for coordinator", icon: "hourglass" } },
  job: { words: "Waits for its own job", mark: { text: "Waits for job", icon: "hourglass" } },
  report: { words: "No report", mark: { text: "No report", icon: "circle-help" } },
};

// The words of a Workbench worker: `words` take the place of its state, and
// `mark` goes in its row. A worker that works or needs the user keeps its state.
/** @param {Worker} w @param {Status | null} status @returns {{ words?: string, mark?: Mark, note?: string, failed?: boolean }} */
function workerWords(w, status) {
  if (w.state === "finished") {
    const words = w.exit_code == null ? "Exited" : `Exited (${w.exit_code})`;
    return { words, mark: { text: words, icon: "circle-stop" }, note: NEEDS[w.needs]?.words, failed: Boolean(w.exit_code) };
  }
  if (w.released) return { mark: { text: "Yours", icon: "user" }, note: "Yours" };
  return !status || status === "idle" ? NEEDS[w.needs] ?? {} : {};
}

const PATHS = 3;
// The tooltip's lines about the report and the owned paths of a worker. Only
// herd.py's label still says where a worker that is gone ran.
/** @param {Worker} w */
function workerLines({ state, labels, report, owns = [] }) {
  const more = owns.length - PATHS;
  const paths = owns.slice(0, PATHS).join(", ") + (more > 0 ? ` and ${more} more` : "");
  return [state === "finished" && labels.cwd && `Folder: ${labels.cwd}`, report && `Report: ${report}`, paths && `Owns: ${paths}`].filter(Boolean);
}

// Only hc's structured blocked kinds carry a reason. A kept pane overrides
// the raw terminal even when the pane has no report.
const REASONS = new Map([["permission", "Permission needed"], ["question", "Question"], ["auth", "Sign-in required"]]);
/** @param {AgentInfo[]} list @param {Terminal[]} terminals @param {Workers} [workers] */
export function reports(list, terminals, workers = new Map()) {
  const agents = new Map(list.map((a) => [a.address, a]));
  const raw = new Map(terminals.map((k) => [k.address, k]));
  const now = Date.now();
  /** @param {string} address @param {Status | null} status @param {boolean} [noPane] */
  return (address, status, noPane = false) => {
    const a = agents.get(address);
    const k = raw.get(address);
    const report = k?.report;
    const app = a?.program?.name || a?.app || k?.program?.name || report?.app;
    // A fact that is older than the worker's last change says nothing about it now.
    const known = workers.get(address);
    const worker = known && (k ? known.state === "live" && known.status === (k.status ?? null) : known.state === "finished") ? known : null;
    const since = a ? status === a.status && a.since : worker?.status_ms;
    const ageText = (status || worker?.state === "finished") && since ? age(since, now) : null;
    const reason = status !== "blocked" ? null : noPane && k?.status === "error" ? "Error"
      : report?.state === "blocked" ? REASONS.get(report.kind) : null;
    const { words, mark = null, note, failed = false } = worker ? workerWords(worker, status) : {};
    const more = [reason, note].filter(Boolean).join(" · ");
    const detail = worker?.state === "finished" ? stateDetail(null, null, more, ageText ? `${words} ${ageText} ago` : words)
      : stateDetail(status, ageText, more, words);
    return { app, ageText, reason, terminal: k, since: a?.since ?? null, mark, failed, detail, lines: worker ? workerLines(worker) : [] };
  };
}

// A disconnected machine may still have panes, agents and live child
// terminals in the window's last snapshot. Filter them before building trees.
/** @typedef {ReturnType<typeof import("herdr").machines>[number]} Machine */
/** @param {Machine[]} machines @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {Terminal[]} terminals @param {AgentInfo[]} agents */
export function readyRows(machines, spaces, panes, terminals, agents) {
  const offline = machines.filter((m) => m.name && m.layout !== "ready");
  if (!offline.length) return { offline, spaces, panes, terminals, agents };
  const names = new Set(offline.map((m) => m.name));
  const stale = spaces.filter((s) => names.has(s.machine));
  const ids = new Set(stale.map((s) => s.id));
  const tabs = new Set(stale.flatMap((s) => s.tabs.map((tab) => tab.id)));
  const hidden = new Set(panes.filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
  /** @param {string} address */
  const available = (address) => !hidden.has(address) && !(address?.includes("/") && names.has(address.split("/")[0]));
  return {
    offline,
    spaces: spaces.filter((s) => !ids.has(s.id)),
    panes: panes.filter((p) => !tabs.has(p.tab) && available(p.terminal)),
    terminals: terminals.filter((k) => !names.has(k.machine) && available(k.address)),
    agents: agents.filter((a) => !ids.has(a.space) && available(a.address)),
  };
}

/** @type {(Status | null)[]} */
export const statusOrder = ["blocked", "done", "working", "idle", null];
const priority = [...statusOrder].reverse();
/** @param {Status | null} status */
export const urgency = (status) => priority.indexOf(status);

/** @param {Status | null} a @param {Status | null} b */
const urgent = (a, b) => urgency(b) > urgency(a) ? b : a;

/** @param {{status: Status | null}[]} kids @param {Status | null} [own] */
export const topStatus = (kids, own = null) => kids.reduce((top, k) => urgent(top, k.status), own);

// An exited worker has a row, but no total counts it.
/** @template {{exited: boolean}} T @param {T[]} kids */
export const liveKids = (kids) => kids.filter((k) => !k.exited);

// Each state's count of the live children, most urgent first, with no empty states:
// [["done", 1], ["working", 2]] for one done and two working.
/** @param {{status: Status | null, exited: boolean}[]} kids */
export function counts(kids) {
  const live = liveKids(kids);
  return statusOrder.map((status) => /** @type {[Status | "unreported", number]} */ ([status ?? "unreported", live.filter((k) => (k.status ?? null) === status).length]))
    .filter(([, count]) => count > 0);
}

// A chip shows one state, so it counts only the children in that state.
/** @param {{status: Status | null, exited: boolean}[]} kids */
export const topCount = (kids) => counts(kids)[0]?.[1] ?? 0;

// A parent's children in words, such as "3 sub-agents: 1 needs you, 2 working, and 1 exited".
/** @param {{status: Status | null, exited: boolean}[]} kids */
export function kidsDetail(kids) {
  const live = liveKids(kids).length, exited = kids.length - live;
  const states = counts(kids).map(([status, count]) => `${count} ${countWords(status, count)}`).join(", ");
  return [live && `${total(live, "sub-agent")}: ${states}`, exited && `${exited} exited`].filter(Boolean).join(", and ");
}

/** @typedef {{count: number, subagents: number, status: Status | null, totals: Record<Status | "unreported", number>}} Summary */
/** @returns {Summary} */
export const emptySummary = () => ({
  count: 0, subagents: 0, status: null, totals: { blocked: 0, done: 0, working: 0, idle: 0, unreported: 0 },
});

// Count all reports in the breakdown, but only roots in the folded number.
/** @param {Summary} summary @param {Status | null} status @param {boolean} child */
export function tally(summary, status, child) {
  if (child) summary.subagents++;
  else summary.count++;
  summary.status = urgent(summary.status, status);
  summary.totals[status ?? "unreported"]++;
}

// A pane's report, including its absence, wins. Without a pane the result
// goes to the parent, so a raw "done" is not an unread result for the user.
/** @param {Terminal} k @param {PaneInfo | null} pane */
function kidStatus(k, pane) {
  if (pane) return pane.status ?? null;
  if (k.status === "error") return "blocked";
  if (k.status === "done") return "idle";
  return k.status === "blocked" || k.status === "working" || k.status === "idle" ? k.status : null;
}

// The name of the row of `pane`, in Spaces and in Agents.
/** @param {PaneInfo} pane @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {Terminal[]} terminals */
export function rowName(pane, spaces, panes, terminals) {
  const term = terminals.find((t) => t.address === pane.terminal);
  return term && isChild(term.address, terminals, panes) ? childTitle(term, pane) : sessionName(pane, spaces, panes).title;
}

// One tooltip part, such as "reviewer · claude · opus · high · attempt 2".
/** @param {Record<string, string>} labels */
function workbenchSettings({ role, tool, model, effort, attempt }) {
  const parts = [role, tool, model, effort, attempt && `attempt ${attempt}`];
  return parts.filter(Boolean).join(" · ") || null;
}

// Only hide a kept terminal if a visible session reaches it through live children.
// An exited worker comes after the live children. It alone keeps no parent visible.
/** @param {string[]} addresses @param {Terminal[]} terminals @param {Map<string, PaneInfo>} paneOf @param {Workers} [workers] */
export function liveTree(addresses, terminals, paneOf, workers = new Map()) {
  /** @type {Map<string, Terminal[]>} */
  const children = new Map();
  const seen = new Set();
  for (const t of terminals) {
    if (!t.parent || t.state !== "live" || seen.has(t.address)) continue;
    seen.add(t.address);
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }
  /** @type {Map<string, Terminal[]>} */
  const exits = new Map();
  for (const [address, { parent, labels, state }] of workers) {
    if (state !== "finished" || !parent || seen.has(address) || paneOf.has(address)) continue;
    if (!exits.has(parent)) exits.set(parent, []);
    exits.get(parent).push({ address, parent, labels, state, selection: null });
  }

  /** @type {Set<string>} */
  const nested = new Set();
  /** @param {string} address */
  const addKids = (address) => {
    const kids = children.get(address);
    if (kids) for (const k of kids) nested.add(k.address);
  };
  for (const address of addresses) addKids(address);
  // Set iteration visits new descendants even when a child precedes its parent.
  for (const address of nested) addKids(address);

  // Depth first, pushing siblings in reverse so the first comes off the stack
  // first. A vertical line marks each ancestor that has a later sibling.
  /** @param {string} address */
  function kidsOf(address) {
    /** @type {Helper[]} */
    const rows = [];
    /** @type {{ k: Terminal, lead: string[], last: boolean }[]} */
    const stack = [];
    /** @param {string} parent @param {string[]} lead */
    const pushKids = (parent, lead) => {
      const kids = [...children.get(parent) ?? [], ...exits.get(parent) ?? []];
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ k: kids[i], lead, last: i === kids.length - 1 });
    };
    pushKids(address, []);
    while (stack.length) {
      const { k, lead, last } = stack.pop();
      const pane = paneOf.get(k.address);
      const wb = workbenchLabels(k.labels);
      const workbench = wb ? workbenchSettings(wb) : null;
      rows.push({ terminal: k, pane, title: childTitle(k, pane), workbench, status: kidStatus(k, pane), lines: [...lead, last ? "└" : "├"], exited: k.state !== "live" });
      pushKids(k.address, [...lead, last ? "" : "│"]);
    }
    return rows;
  }
  /** @param {string} address */
  const hasKids = (address) => children.has(address);
  return { nested, kidsOf, hasKids };
}
