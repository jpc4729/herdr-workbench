// The usage of an account: when Workbench can ask for it again, how old it is, and how it reads. Times are in seconds.
import { DAY, nearLimit, until } from "../../../shared/sessions/accounts.js";
import { age, ago, two } from "../../../shared/time.js";
import { total } from "../../../shared/words.js";

/** @import { Account, Usage } from "../../../shared/sessions/accounts.js" */
/** @typedef {"fresh" | "stale" | "failed" | "refreshing"} RefreshState */

/** Older usage shows a clock. */
const STALE_AFTER = 900;
/** A Claude question sets its time before it runs, and stops after 22 seconds. Until then a try that saved nothing can still run. */
const PROBE_LIMIT = 25;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** @param {Account} a @param {number} now */
export const due = (a, now) => a.next != null && a.next <= now;

/** What Refresh would do, else when it can. @param {Account[]} list @param {number} now */
export function refreshTip(list, now) {
  const times = list.map((a) => a.next).filter((next) => next != null), next = Math.min(...times);
  if (!times.length) return "No account to refresh";
  return next <= now ? "Refresh the accounts whose usage is old (Ctrl-R)" : `The usage of all accounts is new · next refresh in ${Math.ceil((next - now) / 60)} min`;
}

/** "failed" if the last try is done and saved nothing. `ended`: the refresh that tried it has ended. @param {Account} a @param {number} now @returns {RefreshState} */
export function ageState(a, now, ended = false) {
  // Without a login there is no usage. Only agy can still have one, in the keyring of the system.
  if (a.next == null || (a.state === "out" && a.tool !== "agy")) return "fresh";
  const done = ended || now - a.tried > PROBE_LIMIT;
  if (a.tried != null && done && (a.saved == null || a.tried > a.saved)) return "failed";
  return a.saved != null && now - a.saved > STALE_AFTER ? "stale" : "fresh";
}

/** @param {Pick<Account, "saved">} a @param {number} now */
export function failTip(a, now, reason = "the last try got no usage") {
  const shown = a.saved == null ? "No usage saved yet." : `Showing data from ${ago(a.saved * 1000, now * 1000)}.`;
  return `Cannot refresh the usage: ${reason.replace(/\.$/, "")}. ${shown}`;
}

/** Such as <1m, 4m, 2h or 3d. A clock can be a moment behind. @param {number | null} saved @param {number} now */
export const ageText = (saved, now) => (saved == null ? "–" : age(Math.min(saved, now) * 1000, now * 1000));

/** Why a usage cell is empty, if that needs words. @param {Account} a @param {Usage} w */
export const missingTip = (a, w) => a.tool === "grok" && a.state === "ok" && w.used == null && w.resets == null ? "Grok reports no 5-hour or weekly limit" : null;

/** @param {number} resets @param {number} now */
function spokenReset(resets, now) {
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return `resets in ${[h && total(h, "hour"), m && total(m, "minute")].filter(Boolean).join(" ")}`;
  }
  const d = new Date(resets * 1000);
  return `resets ${DAY_NAMES[d.getDay()]} ${d.getHours()}:${two(d.getMinutes())}`;
}

/** @param {string} title @param {Usage} w @param {number} now */
function spokenWindow(title, w, now) {
  if (w.used == null && w.resets == null) return `${title} unknown.`;
  const parts = [`${title} ${w.used == null ? "unknown" : `${Math.round(w.used)} percent`}`];
  if (nearLimit(w.used)) parts.push("near the limit");
  if (w.resets != null) parts.push(spokenReset(w.resets, now));
  return `${parts.join(", ")}.`;
}

/** @param {number | null} saved @param {number} now */
function spokenAge(saved, now) {
  if (saved == null) return "Never updated.";
  const s = Math.max(0, now - saved);
  if (s < 60) return "Updated just now.";
  const [unit, noun] = /** @type {[number, string]} */ (s < 3600 ? [60, "minute"] : s < DAY ? [3600, "hour"] : [DAY, "day"]);
  return `Updated ${total(Math.floor(s / unit), noun)} ago.`;
}

/** The usage and its age for a screen reader. @param {Account} a @param {number} now */
export const spokenUsage = (a, now) => [...(a.pools.length ? a.pools : [{ ...a, label: "" }]).flatMap(({ label, fiveHour, week }) => [
  spokenWindow(label ? `${label} 5-hour` : "5-hour", fiveHour, now), spokenWindow(label ? `${label} week` : "Week", week, now),
]), spokenAge(a.saved, now)];
