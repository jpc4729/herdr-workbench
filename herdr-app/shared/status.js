// The states of an agent: the words of each, and the states of the search helper for them.
/** @import { Status } from "herdr" */

const STATE = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
/** @param {Status | null} status */
export const stateWords = (status) => STATE[status] ?? "Unreported";
// The states of the search helper as the ones of an agent.
/** @type {Record<string, Status>} */
export const HIT_STATES = { blocked: "blocked", running: "working", completed: "done", idle: "idle" };
/** And back. A result is done until the user reads it, and idle after that. @param {string | null | undefined} status */
export const hitState = (status) => status === "blocked" ? "blocked" : status === "working" ? "running" : status === "done" ? "completed" : "idle";
// What follows a number of agents, such as "2 need you" and "1 working".
/** @param {Status | "unreported"} status @param {number} count */
export const countWords = (status, count) => status === "blocked" && count !== 1 ? "need you" : stateWords(/** @type {Status} */ (status)).toLowerCase();

/** @param {Status | null} status @param {string} [age] @param {string} [reason] @param {string} [words] in place of the state */
export function stateDetail(status, age, reason, words = status === "done" ? "Done, unread" : stateWords(status)) {
  return [age ? `${words} for ${age}` : words, reason].filter(Boolean).join(" · ");
}
