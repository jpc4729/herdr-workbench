// What the numbers of a report say beside those of the period before or of all work.
import { change, compact, dayLabel, percent, tokens } from "./numbers.js";

/** @import { Numbers, Report, Row } from "./numbers.js" */
/** `place` has the numbers behind it. @typedef {{value: string, text: string, place: "usage" | "work"}} Finding */

/** Whether there is a period before to compare with. @param {Report} report @param {number} days */
export const compared = (report, days) => !!days && tokens(report.previous_total) > 0;

/** The change of the total, in words. @param {Report} report @param {number} days */
export function difference(report, days) {
  const { previous, first_day } = report;
  if (!days) return "";
  const before = `the ${days} days before`;
  const now = tokens(report.total), then = tokens(report.previous_total);
  if (!then) return "No usage is saved for " + before;
  const diff = change(now, then);
  const text = diff === "Same" ? "The same as " + before : diff.endsWith("×") ? diff.slice(0, -1) + " times " + before
    : diff.slice(1) + (now > then ? " more than " : " less than ") + before;
  return text + (first_day > previous.from ? `, which have data from ${dayLabel(first_day)} only` : "");
}

/** One decimal below 10, or null when there is nothing to divide by. @param {number} part @param {number} all */
function each(part, all) {
  if (!all) return null;
  const value = part / all;
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

/** The same as a percent, or "" @param {number} part @param {number} all */
export function share(part, all) {
  const value = each(part * 100, all);
  return value == null ? "" : value + "%";
}

/** The three rates of Work. A rate is high from 1.5 times that of all work, with enough calls, turns or sessions to compare.
 * @param {Numbers} n @param {Numbers} all */
export function rates(n, all) {
  /** @param {"failed" | "interruptions" | "compactions"} part @param {"calls" | "turns" | "sessions"} base @param {number} enough */
  const high = (part, base, enough) => n[base] >= enough && n[part] * all[base] >= 1.5 * all[part] * n[base] && n[part] > 0 && n[base] < all[base];
  return {
    failed: { value: share(n.failed, n.calls), high: high("failed", "calls", 50) },
    interruptions: { value: share(n.interruptions, n.turns), high: high("interruptions", "turns", 20) },
    compactions: { value: each(n.compactions, n.sessions), high: high("compactions", "sessions", 5) },
  };
}

/** The largest changes from the period before, and what stands out in this one. @param {Report} report @param {boolean} compared @returns {Finding[]} */
export function findings(report, compared) {
  const { by, total, filter } = report;
  /** @type {Finding[]} */
  const list = [];
  /** @param {Row} row */
  const moved = (row) => Math.abs(tokens(row) - tokens(row.previous));
  /** @param {Row[]} rows @param {number} n */
  const largest = (rows, n) => rows.filter(moved).sort((a, b) => moved(b) - moved(a)).slice(0, n);
  if (compared) for (const row of [...(filter.project ? [] : largest(by.project, 2)), ...largest(by.model, filter.project ? 2 : 1)]) {
    const more = tokens(row) > tokens(row.previous);
    list.push({ value: change(tokens(row), tokens(row.previous)), place: "usage",
      text: `${row.name} used ${compact(moved(row))} ${more ? "more" : "fewer"} tokens` });
  }
  const agents = by.role.find((row) => row.name === "subagent");
  if (agents && tokens(agents)) {
    const before = by.role.reduce((sum, row) => sum + tokens(row.previous), 0);
    list.push({ value: percent(tokens(agents), tokens(total)), place: "usage",
      text: "of tokens come from subagents" + (compared && before ? ", before " + percent(tokens(agents.previous), before) : "") });
  }
  const failing = by.project.filter((row) => rates(row, total).failed.high).sort((a, b) => b.failed / b.calls - a.failed / a.calls)[0];
  if (failing) list.push({ value: share(failing.failed, failing.calls), place: "work",
    text: `of tool calls fail in ${failing.name}. Your average is ${share(total.failed, total.calls)}` });
  return list;
}
