// What the numbers of a report say beside those of the period before or of all work. Nothing here draws.
import { change, dayLabel, tokens } from "../data/usage.js";

/** @import { Numbers, Report } from "../data/usage.js" */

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
