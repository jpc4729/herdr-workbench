// The words of a session that the search found: its name, account and place, when it was open, and what the user can do with it.
import { sessionChoices } from "../../../shared/sessions/fork.js";
import { HIT_STATES, stateWords } from "../../../shared/sessions/live/status.js";
import { lastOpen, searchCheckout } from "../../../shared/sessions/search.js";
import { age, ago } from "../../../shared/time.js";
import { accountName, toolName } from "../../../shared/tools.js";

/** @import { Hit } from "../../../shared/sessions/request.js" */

/** @param {Hit} hit */
export const hitName = (hit) => hit.name || "Untitled session";

/** @param {string} role */
export const speaker = (role) => role === "user" ? "You" : "Assistant";

/** @param {Hit} hit @param {string} [saved] the words for a session that is not open */
export const identity = (hit, saved = "Saved") => [
  hit.profile ? accountName(hit.tool, hit.profile) : toolName(hit.tool), hit.machine, searchCheckout(hit) || hit.cwd, hit.state ? stateWords(HIT_STATES[hit.state]) : saved,
].filter(Boolean).join(" · ");

/** When a session that is not open was open last, for its row and in full. @param {Hit} hit */
export function lastOpenWords(hit) {
  if (hit.gone) return { short: "folder removed", full: "Its folder was removed, so it cannot resume. Open it to read it." };
  const at = lastOpen(hit), now = Date.now(), short = at ? age(at, now) : null;
  return short ? { short, full: `${hit.closed >= hit.time ? "Closed" : "Last message"} ${ago(at, now)}` } : { short: "", full: "" };
}

/** What can start from it. The popup and the accounts are only on this computer. @param {Hit} hit */
export function startsFrom({ tool, machine, gone }) {
  const here = !machine && !gone;
  return { resumes: !gone, continues: here && tool === "claude", choices: sessionChoices(tool, !here) };
}
