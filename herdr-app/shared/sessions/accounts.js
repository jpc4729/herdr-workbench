// The accounts of each tool as `workbench --list accounts` gives them, with their
// login state and the usage Workbench saved, of any age. Times are in seconds.
// It has no UI and no herdr import, so that node can test it.
import { accountName } from "../tools.js";

/**
 * @typedef {ReturnType<typeof usage>} Usage
 * @typedef {{fiveHour: Usage, week: Usage}} Windows
 * @typedef {"pending" | "removing" | "removed"} Status the status of an account that is not ready
 * @typedef {Windows & {
 *   tool: string, id: string, home: string, status?: Status, state: string, account: string, plan: string, saved: number | null, tried: number | null,
 *   shares: string, pools: (Windows & {label: string})[], sessions?: number
 * }} Account
 */

/** @param {string} s */
export function usageNumber(s) {
  const value = parseFloat(s);
  return Number.isFinite(value) ? value : null;
}
/** @param {string} used @param {string} resets */
const usage = (used, resets) => ({ used: usageNumber(used), resets: usageNumber(resets) });
/** @type {Usage} */
export const NONE = { used: null, resets: null };

// The accounts of `workbench --list accounts`, in its order. Its 14 tab-separated
// fields are tool, id, pool, home, state (ok, out, unreadable or empty before
// the first probe), account, plan, the 5-hour percent and reset, the weekly
// percent and reset, saved, tried and shares (another Claude account with the
// same login). Each gives { tool, id, home, state, account, plan, fiveHour, week,
// saved, tried, shares, pools }, with each window as { used, resets }. A line
// with a pool, as agy has Gemini and Claude/GPT, goes in `pools` of its
// account as { label, fiveHour, week }, and the account's own windows stay
// empty. An account that is not logged in shows no usage.
/** @param {string} tsv */
export function accounts(tsv) {
  /** @type {Account[]} */
  const list = [];
  for (const line of (tsv ?? "").split("\n")) {
    if (!line.trim()) continue;
    const [tool, id, pool, home, state, account, plan, fiveUsed, fiveResets, weekUsed, weekResets, saved, tried, shares] = line.split("\t");
    if (!id?.startsWith(`${tool}-`) || id.length <= tool.length + 1) continue;
    const out = state === "out";
    const windows = {
      fiveHour: out ? NONE : usage(fiveUsed, fiveResets),
      week: out ? NONE : usage(weekUsed, weekResets),
    };
    const last = list.at(-1);
    if (pool && last?.tool === tool && last.id === id) {
      last.pools.push({ label: pool, ...windows });
      continue;
    }
    list.push({
      tool, id, home: home ?? "", state: state ?? "", account: account ?? "", plan: plan ?? "",
      ...(pool ? { fiveHour: NONE, week: NONE } : windows),
      saved: usageNumber(saved), tried: usageNumber(tried), shares: shares ?? "",
      pools: pool ? [{ label: pool, ...windows }] : [],
    });
  }
  return list;
}

// The accounts of the project of a folder, from the result of `workbench --list project-accounts`
// there: `ready` has the IDs that can start, and `problem` says why another one cannot, or why
// Workbench cannot tell. Then no account may start before the user chooses one. An older
// Workbench does not know the option.
/** @param {{code: number, stdout: string, stderr: string}} result */
export function projectAccounts({ code, stdout, stderr }) {
  /** @type {string[]} */
  const ready = [];
  if (code === 1 && stderr.includes("cannot use --list project-accounts")) return { ready, problem: null };
  if (code !== 0) {
    const why = stderr.trim().replace(/^workbench: /, "").replace(/\.$/, "") || "cannot read the account of this project";
    return { ready, problem: `Workbench ${why}.` };
  }
  const problems = [];
  for (const line of stdout.split("\n")) {
    const [tool, id, state] = line.split("\t");
    if (state === "ready") ready.push(id);
    else if (id) problems.push(`${accountName(tool, id)} is the account of this project, but it cannot start: ${state}.`);
  }
  return { ready, problem: problems.join(" ") || null };
}

// How much of a limit is used, and whether little of it is left.
/** @param {number | null} used */
export const percentText = (used) => (used == null ? "–" : `${Math.round(used)}%`);
/** @param {number | null} used */
export const nearLimit = (used) => used != null && used >= 90;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAY = 86400;

// The hours and minutes until `resets`, at least one minute.
/** @param {number} resets @param {number} now */
export function until(resets, now) {
  const minutes = Math.max(1, Math.ceil((resets - now) / 60));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

// When the window resets: empty when unknown, "reset" once passed, "2h 10m"
// within a day, else the local weekday and time, "Tue 09:00".
/** @param {number | null} resets @param {number} now */
export function resetText(resets, now) {
  if (resets == null) return "";
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
  }
  const d = new Date(resets * 1000);
  return `${DAYS[d.getDay()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
