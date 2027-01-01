// What the saved limits of the accounts say about the use of each: even use, and whether it runs out before its reset.
import { DAY, resetText } from "../../../../shared/sessions/accounts.js";
import { ago } from "../../../../shared/time.js";
import { sourceName } from "../../model.js";

/** @import { Account } from "../../../../shared/sessions/accounts.js" */
/** `runsOut` is for a limit with nothing left before its reset. `outlook` says that or how much is left, and `notes` are the other facts.
 * @typedef {{name: string, window: string, used: number, even: number | null, runsOut: boolean, outlook: string, notes: string[]}} Limit */

/** One window of an account: its use, where even use would be, and what happens next.
 * @param {string} name @param {string} window @param {number} length @param {{used: number | null, resets: number | null}} usage @param {number | null} saved @param {number} now
 * @returns {Limit | null} */
function limit(name, window, length, { used, resets }, saved, now) {
  if (used == null) return null;
  /** @param {number} time */
  const passed = (time) => Math.min(1, Math.max(0, 1 - (resets - time) / length));
  const notes = [];
  let even = null, runsOut = false, outlook = "";
  if (resets == null) notes.push("Reset time not known");
  else if (resets <= now) notes.push("Reset since the last check");
  else {
    even = passed(now) * 100;
    // The percent is from the last check, so compare it with the time of that check.
    const checked = Math.min(now, saved ?? now), then = passed(checked);
    const end = used > 0 ? checked + (100 - used) * then * length / used : Infinity;
    // The first part of a window says little about the rest.
    runsOut = used >= 100 || then >= 0.1 && end < resets;
    if (used >= 100) outlook = "Nothing left";
    else if (runsOut) outlook = end <= now ? "Can be used up now" : "Runs out in about " + ahead(end, now);
    else outlook = used > then * 100 - 5 ? "On pace" : "Room left";
    notes.push("Resets " + (resets - now < DAY ? "in " : "") + resetText(resets, now));
  }
  if (saved == null) notes.push("Check time not known");
  else if (now - saved > 900) notes.push("Checked " + ago(saved * 1000, now * 1000));
  return { name, window, used, even, runsOut, outlook, notes };
}

/** In the form of `resetText`, because both are in one row. @param {number} time @param {number} now */
function ahead(time, now) {
  const hours = Math.max(1, Math.round((time - now) / 3600));
  return hours < 36 ? hours + "h" : Math.round(hours / 24) + " days";
}

/** The saved limits, in the order of the accounts. @param {Account[]} accounts @param {string} tool @param {number} now */
export function limitRows(accounts, tool, now) {
  /** @type {Limit[]} */
  const rows = [];
  let checked = 0;
  /** @type {Set<string>} */
  const seen = new Set();
  for (const a of accounts) {
    if (tool && a.tool !== tool) continue;
    seen.add(a.tool + ":" + a.id);
    // Two homes of one account have the same limits.
    if (a.shares && seen.has(a.tool + ":" + a.shares)) continue;
    const base = sourceName(a.tool, a.id);
    for (const part of a.pools.length ? a.pools : [{ label: "", ...a }]) {
      const name = [base, part.label].filter(Boolean).join(" · ");
      const found = [limit(name, "5 hours", 5 * 3600, part.fiveHour, a.saved, now), limit(name, "week", 7 * DAY, part.week, a.saved, now)]
        .filter((row) => row);
      if (found.length) checked = Math.max(checked, a.saved ?? 0);
      rows.push(...found);
    }
  }
  return { rows, checked };
}
