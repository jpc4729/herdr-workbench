// What the tools did not save of the sessions, which no new try can change.
import { total } from "../../../../shared/words.js";

/** @import { Coverage, Totals } from "./pages.js" */

/** @param {Coverage} c */
export function gapsOf(c) {
  return [
    { count: c.stale, label: "out of date", help: "Its files could not be read again." },
    { count: c.unordered, label: "with an uncertain order", help: "The order of the messages could not be confirmed. You can read and search them." },
    { count: c.withoutReplies, label: "without replies", help: "Only your prompts were saved. They still count in the totals." },
    { count: c.titleOnly, label: "with only a title", help: "No messages were saved. A title adds one session and no prompts to the totals." },
  ].filter(({ count }) => count);
}

/** “3 sessions are incomplete”, or "" for none. @param {{ coverage: Coverage, counts: Totals }} history */
export function incomplete({ coverage, counts }) {
  const found = gapsOf(coverage), most = Math.min(counts.sessions, found.reduce((sum, { count }) => sum + count, 0));
  if (!most) return "";
  return `${found.length > 1 && most > 1 ? "Up to " : ""}${total(most, "session")} ${most === 1 ? "is" : "are"} incomplete`;
}
