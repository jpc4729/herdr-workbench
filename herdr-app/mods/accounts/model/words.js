// What the row of an account says, for the eye and for a screen reader.
import { accountName } from "../../../shared/tools.js";
import { sentence, total } from "../../../shared/words.js";
import { STATUS_TEXT, needsAction } from "./rows.js";
import { spokenUsage } from "./usage.js";

/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { LoginStatus } from "./rows.js" */
/** @import { RefreshState } from "./usage.js" */
/** @typedef {LoginStatus | "connected"} LoginResult */

/** The second line: the login and the plan, or what keeps them away. @param {Account} a @param {LoginResult} [login] */
export function detailLine(a, login = null) {
  if (!a.state && !login) return "Login unknown";
  if (a.state === "out" || (login === "expired" && !a.account)) return "Not logged in";
  if (a.state === "unreadable") return "Cannot read this account";
  return [a.account || "Logged in", a.plan].filter(Boolean).join(" · ");
}

/** Why nobody can use the account, or whose limits it shares. @param {Account} a @param {string} homeDir */
export const noteOf = (a, homeDir) => a.problem ? sentence(a.problem.replaceAll(`${homeDir}/`, "~/")) : a.shares ? `Same login as ${accountName(a.tool, a.shares)}: these accounts share limits.` : null;

/** What a removal keeps or deletes. @param {{email: string, sessions: number, size?: string}} facts */
export const historyLine = ({ email, sessions, size }) => [email, total(sessions, "session"), size].filter(Boolean).join(" · ");

/** @type {Partial<Record<RefreshState | LoginResult, string>>} */
const SPOKEN = { refreshing: "Refreshing.", failed: "Cannot refresh the usage.", expired: "Login expired.", connected: "Connected." };

/** @param {Account} a @param {number} now in seconds @param {string} homeDir @param {{refresh?: RefreshState, login?: LoginResult}} [status] */
export function rowLabel(a, now, homeDir, { refresh = null, login = null } = {}) {
  const gone = a.status === "removed", detail = gone ? historyLine({ email: a.account, sessions: a.sessions }) : detailLine(a, login);
  const head = `${accountName(a.tool, a.id)}, ${detail.replace(" · ", ", ")}.`;
  if (gone || !a.status && needsAction(a)) return [head, noteOf(a, homeDir)].filter(Boolean).join(" ");
  if (a.status) return `${head} ${STATUS_TEXT[a.status]}`;
  return [head, ...spokenUsage(a, now), SPOKEN[refresh], SPOKEN[login], noteOf(a, homeDir)].filter(Boolean).join(" ");
}
