// The accounts of each tool as accounts.py gives them, with their login state and the usage that was saved, of any age.
// Times are in seconds.
import { timeOfDay } from "../time.js";
import { accountName } from "../tools.js";
import { sentence } from "../words.js";

/**
 * Of an account, `problem` says why nobody can use it, and `next` is when a refresh can ask its tool again, null for never.
 * @typedef {{used: number | null, resets: number | null}} Usage
 * @typedef {{fiveHour: Usage, week: Usage}} Windows
 * @typedef {"pending" | "removing" | "removed"} Status the status of an account that is not ready
 * @typedef {Windows & {
 *   tool: string, id: string, home: string, status?: Status, state: string, problem: string, account: string, plan: string, saved: number | null, tried: number | null, next: number | null,
 *   shares: string, pools: (Windows & {label: string})[], sessions?: number
 * }} Account
 */
/** The percents that are used and the time until the reset, such as 2h. @typedef {{label: string, fiveHour: number | null, week: number | null, resets: string | null}} Left */
/** An account that a session can start in. `label` names its quota if `pools` has others. @typedef {Left & {id: string, tool: string, state: string, project: boolean, pools: Left[]}} Startable */
/** The accounts of a project, each with the reason why it cannot start. @typedef {{tool: string, id: string, problem: string | null}[]} Project */
/** `picked` starts first in the folder. `problem` says why nobody can tell the accounts of its project. @typedef {{rows: Startable[], picked: string | null, project: Project, problem: string | null}} Choices */
/** @typedef {ReturnType<typeof projectAccounts>} ProjectAccounts */

/**
 * `ready` has the accounts of the project that can start, and `problem` says why another one cannot. Then no account may start before the user chooses one.
 * @param {Project} project @param {string | null} [unread] why nobody can tell the accounts
 */
export function projectAccounts(project, unread = null) {
  const broken = project.filter(({ problem }) => problem)
    .map(({ tool, id, problem }) => `${accountName(tool, id)} is the account of this project, but it cannot start. ${sentence(problem)}`);
  return { ready: project.filter(({ problem }) => !problem).map(({ id }) => id), problem: [sentence(unread), ...broken].filter(Boolean).join(" ") || null };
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
  return `${DAYS[d.getDay()]} ${timeOfDay(d)}`;
}
