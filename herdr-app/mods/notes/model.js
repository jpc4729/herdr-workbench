// The names of new notes.
import { two } from "../../shared/time.js";

/** The name of a file without its end, such as “2026-01-31-094500”. @param {Date} now */
export function noteStamp(now) {
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join("-");
  return `${day}-${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("")}`;
}
