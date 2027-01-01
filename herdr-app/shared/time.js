// How a time in the past reads. Herdr has no names of months and no time zones, so all of it is here.

const MINUTE = 60_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A number with two digits. @param {number} value */
export const two = (value) => String(value).padStart(2, "0");
/** Such as “09:05”. @param {Date} date */
export const timeOfDay = (date) => `${two(date.getHours())}:${two(date.getMinutes())}`;

/** The count and the unit, "m", "h" or "d", of the time since `at`, or null in the first minute. @param {number} at @param {number} now @returns {[number, string] | null} */
function since(at, now) {
  const minutes = Math.floor((now - at) / MINUTE), hours = Math.floor(minutes / 60);
  if (minutes < 1) return null;
  return minutes < 60 ? [minutes, "m"] : hours < 24 ? [hours, "h"] : [Math.floor(hours / 24), "d"];
}

/** "just now", "12 min ago", "3 h ago" or "2 d ago", and "" for no time. @param {number | string} at in ms, or a date as text @param {number} now */
export function ago(at, now) {
  const time = typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(time)) return "";
  const past = since(time, now);
  return past ? `${past[0]} ${past[1] === "m" ? "min" : past[1]} ago` : "just now";
}

/** The same in a row with little room: "<1m", "12m", "3h" or "2d", and null for no time or one to come. @param {number} at @param {number} now */
export function age(at, now) {
  return !Number.isFinite(at) || at > now ? null : since(at, now)?.join("") ?? "<1m";
}

/** "3 Dec", or "3 Dec 2025" for another year than that of `now`. @param {number} at @param {number} now */
export function day(at, now) {
  const then = new Date(at), year = then.getFullYear();
  return `${then.getDate()} ${MONTHS[then.getMonth()]}${year === new Date(now).getFullYear() ? "" : ` ${year}`}`;
}

/** When something changed last, in a list: "now", "14:05", "yesterday", "3 Dec" or "3 Dec 2025". @param {number} at @param {number} now */
export function stamp(at, now) {
  if (Math.abs(now - at) < MINUTE) return "now";
  const then = new Date(at), today = new Date(now);
  const midnight = (/** @type {number} */ back) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  if (at >= midnight(0) && at < midnight(-1)) return timeOfDay(then);
  if (at >= midnight(1) && at < midnight(0)) return "yesterday";
  return day(at, now);
}

/** The time of an event in a sentence: "14:05" today, else "14:05 on 3 Dec", with the year if it is another one. @param {number} at @param {number} now */
export function clock(at, now) {
  const date = new Date(at), time = timeOfDay(date);
  return date.toDateString() === new Date(now).toDateString() ? time : `${time} on ${day(at, now)}`;
}

/** How long something runs or ran, in whole seconds: "12 s" or "1 min 5 s". @param {number} ms */
export function elapsed(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}
