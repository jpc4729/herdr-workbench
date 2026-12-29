// Close idle sessions, in the menu of a checkout or folder. An agent that
// works or waits, one with such a sub-agent and a pinned one stay open.

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @import { Entry, Place } from "./model.js" */

const LINES = 8;

/** @param {{status: string | null}} row */
const busy = (row) => row.status === "working" || row.status === "blocked";

/** The agents of the local place `x` that can close together. @param {Place} x @param {Set<string>} pinned terminals @returns {Entry[]} */
export const idleSessions = (x, pinned) => x.machine ? [] : x.entries.filter((e) =>
  e.terminal && (e.status === "idle" || e.status === "done") && !pinned.has(e.terminal) && !e.kids.some(busy));

/** The props of the workbench-confirm dialog. @param {Place} x @param {Entry[]} idle */
export function idleQuestion(x, idle) {
  const n = `${idle.length} idle ${idle.length === 1 ? "session" : "sessions"}`, more = idle.length - LINES;
  return {
    title: `Close ${n} in ${x.label}?`,
    detail: "“Saved sessions” can resume Claude Code, Codex and Antigravity. Working and pinned sessions stay open.",
    lines: [...idle.slice(0, LINES).map((e) => e.title), ...(more > 0 ? [`and ${more} more`] : [])],
    verb: "Close", destructive: true,
    command: { name: `workbench-spaces.close-idle:${JSON.stringify({ path: x.path, terminals: idle.map((e) => e.terminal) })}` },
  };
}

/**
 * The commands that close these sessions. A space where nothing else is open closes whole.
 * @param {Entry[]} idle @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @returns {[string, Record<string, unknown>][]}
 */
export function idleCommands(idle, spaces, panes) {
  const ending = new Set(idle.map((e) => e.terminal));
  /** @type {[string, Record<string, unknown>][]} */
  const commands = [], whole = new Set();
  for (const space of spaces) {
    const tabs = new Set(space.tabs.map((tab) => tab.id)), own = panes.filter((p) => tabs.has(p.tab));
    if (!own.length || own.some((p) => !ending.has(p.terminal))) continue;
    whole.add(space.id);
    commands.push(["space.close", { id: space.id, confirmed: true }]);
  }
  for (const e of idle) if (!whole.has(e.space)) commands.push(["pane.close", { pane: e.pane }]);
  return commands;
}
