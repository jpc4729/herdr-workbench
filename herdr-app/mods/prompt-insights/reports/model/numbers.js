// The numbers of Overview, Usage and Work, as insights.py gives them, and how they are written.
import { day } from "../../../../shared/time.js";
import { toolName } from "../../../../shared/tools.js";

/** @typedef {{requests: number, input: number, cache_read: number, cache_write: number, output: number}} Tokens */
/** @typedef {Tokens & {calls: number, failed: number, sessions: number, turns: number, interruptions: number, compactions: number, corrections: number, features: number, fixed: number}} Numbers */
/** @typedef {Numbers & {name: string, previous: Numbers}} Row */
/** @typedef {{from: string, to: string, days: number}} Period */
/** @typedef {"failed" | "interruptions" | "compactions" | "corrections"} Reason */
/** @typedef {{tool: string, profile: string, id: string, project: string, title: string | null, last: string, reasons: {kind: Reason, count: number}[]}} Session */
/** @typedef {{refreshed: number | null, unread: number, first_day: string | null, period: Period, previous: Period, filter: {project: string | null, tool: string | null}, projects: string[], folders: Record<string, string[]>, total: Numbers, previous_total: Numbers, days: (Numbers & {day: string})[], by: Record<"tool" | "project" | "model" | "effort" | "role", Row[]>, sessions: Session[]}} Report */
/** A folder of a machine, "" for this Mac. @typedef {{machine: string, path: string}} Folder */
/** `project` is a name in the totals, and `folder` one of the history in place of it. @typedef {{days: number, tool: string, project: string, folder: Folder | null}} Filter */

/** The tools whose usage is saved. */
export const SAVED = ["claude", "codex"];
/** The same in words. */
export const SAVED_TOOLS = SAVED.map(toolName).join(" and ");

/** @param {Tokens} n */
export const input = (n) => n.input + n.cache_read + n.cache_write;
/** @param {Tokens} n */
export const tokens = (n) => input(n) + n.output;

/** A count in at most four characters and a unit, such as 1.24B. @param {number} n */
export function compact(n) {
  let unit = 0;
  while (unit < 4 && Number(n.toPrecision(3)) >= 1000) {
    n /= 1000;
    unit++;
  }
  return Number(n.toPrecision(3)) + ["", "K", "M", "B", "T"][unit];
}

/** @param {number} part @param {number} all */
export function percent(part, all) {
  const value = all ? part * 100 / all : 0;
  return (value > 0 && value < 1 ? "<1" : Math.round(value)) + "%";
}

/** @param {number} now @param {number} before */
export function change(now, before) {
  if (!before) return now ? "New" : "–";
  if (now >= before * 10) return Math.round(now / before) + "×";
  const value = Math.round((now - before) * 100 / before);
  return value ? (value > 0 ? "+" : "−") + Math.abs(value) + "%" : "Same";
}

/** A day of a report, such as "2026-12-25", as "25 Dec". @param {string} date */
export const dayLabel = (date) => day(Date.parse(date + "T12:00"), Date.now());

/** @param {Pick<Session, "tool" | "profile" | "id">} s */
export const sessionKey = (s) => JSON.stringify([s.tool, s.profile, s.id]);
