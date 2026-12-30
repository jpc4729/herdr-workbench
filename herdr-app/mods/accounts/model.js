// The data of the Accounts dialog, with no UI and no herdr import, so that
// node can test it: its rows and their order, and what each one says. Times are
// in seconds.

/** @import { Account, Status, Usage, Windows } from "../../shared/accounts.js" */
/** @import { LoginStatus } from "./login.js" */
/**
 * @typedef {Awaited<ReturnType<typeof import("herdr").knownAgents>>[number]} KnownAgent
 * @typedef {ReturnType<typeof sections>[number]} Section
 * @typedef {{tool: string, row: "connect" | "kept", state?: never, status?: never, tried?: never}} ToolRow
 * @typedef {Account | ToolRow} CursorRow
 * @typedef {LoginStatus | "connected"} LoginResult
 * @typedef {ReturnType<typeof ageState> | "refreshing"} RefreshState
 */

import { tilde } from "../../shared/paths.js";
import { DAY, NONE, nearLimit, until } from "../../shared/accounts.js";
import { age, ago } from "../../shared/time.js";
import { TOOLS, accountName } from "../../shared/tools.js";

// The tools that a removal logs out.
export const LOGS_OUT = ["claude", "codex"];

/** @type {Windows & Pick<Account, "plan" | "saved" | "tried" | "shares" | "pools">} */
const NO_USAGE = { plan: "", fiveHour: NONE, week: NONE, saved: null, tried: null, shares: "", pools: [] };

// `list` with the lines of `workbench --list not-ready`, each an account's ID,
// status, email and number of sessions. `workbench --list accounts` leaves these out.
/** @param {Account[]} list @param {string} tsv */
export function withStatus(list, tsv) {
  const all = [...list];
  for (const line of tsv.split("\n").filter(Boolean)) {
    const [account, status, email, sessions] = line.split("\t");
    const tool = account.split("-", 1)[0], at = all.findIndex((a) => a.id === account);
    const known = at < 0 ? { tool, id: account, home: "", state: "out", account: email, ...NO_USAGE } : all[at];
    all.splice(at < 0 ? all.length : at, 1, { ...known, status: /** @type {Status} */ (status), sessions: Number(sessions) });
  }
  return all;
}

// The tools of TOOLS that knownAgents() reports installed, as a Set. The app
// knows claude and codex by key, and agy by the command that starts it.
/** @param {KnownAgent[]} agents */
export function installedTools(agents) {
  /** @param {string} tool */
  const installed = (tool) => agents.some((a) => (a.key === tool || a.run?.[0] === tool) && a.installed);
  return new Set(TOOLS.map((t) => t.tool).filter(installed));
}

// One section per tool that is `installed` (a Set, null while unknown) or has
// an account in `list`, in TOOLS order: { tool, name, accounts, kept }, with
// the removed ones in `kept`.
/** @param {Account[]} list @param {Set<string> | null} installed */
export function sections(list, installed) {
  return TOOLS.filter(({ tool }) => installed?.has(tool) || list.some((a) => a.tool === tool))
    .map((s) => ({
      ...s,
      accounts: list.filter((a) => a.tool === s.tool && a.status !== "removed"),
      kept: list.filter((a) => a.tool === s.tool && a.status === "removed"),
    }));
}

// The rows the cursor moves through, in display order: for each tool its
// accounts, the connect row, and the line of its removed accounts, which follow
// when the Set `open` has the tool.
/** @param {Section[]} shown @param {Set<string>} open @returns {CursorRow[]} */
export const cursorRows = (shown, open) => shown.flatMap(({ tool, accounts, kept }) => {
  /** @type {ToolRow[]} */
  const lines = [{ tool, row: "connect" }, ...(kept.length ? [{ tool, row: /** @type {const} */ ("kept") }] : [])];
  return [...accounts, ...lines, ...(open.has(tool) ? kept : [])];
});

/** @param {CursorRow} a */
const needsAction = (a) => a.state === "out" || a.state === "unreadable";

// Where the cursor starts: the first account that needs a login or a retry, as
// one that `loginOf(a)` says has an "expired" login, else the first account,
// else the first row. A removal that stopped waits for the user to select it.
/** @param {CursorRow[]} rows @param {(row: CursorRow) => LoginStatus} [loginOf] */
export function firstCursor(rows, loginOf = () => null) {
  const action = rows.findIndex((a) => a.status === "pending" || (!a.status && (needsAction(a) || loginOf(a) === "expired")));
  return Math.max(0, action >= 0 ? action : rows.findIndex((a) => !("row" in a)));
}

/** @param {Account} a */
const loggedIn = (a) => !needsAction(a);

// The line of a section with no account, or with none that is logged in, else null.
/** @param {Section} section */
export function emptyNote({ name, accounts: rows }) {
  if (!rows.length) return "No accounts yet";
  return rows.some(loggedIn) ? null : `No ${name} account is logged in`;
}

// The row's key: an account's ID, or the tool and "/connect" or "/kept", which no
// account ID can hold.
/** @param {{id: string} | ToolRow} a */
export const keyOf = (a) => ("row" in a ? `${a.tool}/${a.row}` : a.id);

// Whether the row can remove `a`: a Claude Code or Codex account that a removal has
// not started. Workbench has no safe logout for the others, and needs none for one
// whose setup did not finish or for a folder of the user that it only uses.
/** @param {CursorRow} a */
export const removable = (a) => !("row" in a) && (LOGS_OUT.includes(a.tool) || a.status === "pending" || !a.home.includes(`/accounts/${a.id}/`)) && a.status !== "removing";

// Workbench probes an account at most once in this many seconds.
const REFRESH_EVERY = 300;
// Usage older than this many seconds shows a clock.
const STALE_AFTER = 900;
// A Claude probe touches its stamp before it runs, and Workbench stops it after 22
// seconds: until then a try that has saved nothing yet may still be running.
const PROBE_LIMIT = 25;

// Claude needs a readable login. Only agy can use the OS keyring when signed out.
/** @param {Account} a */
const probed = (a) => !a.status && (a.tool === "claude" ? a.state === "ok" : a.tool === "agy" || a.state !== "out");
/** @param {number | null} t @param {number} now */
const recent = (t, now) => t != null && now - t < REFRESH_EVERY;

// Whether Workbench would probe `a` now: no save and no try in the last 5 minutes.
/** @param {Account} a @param {number} now */
export const due = (a, now) => probed(a) && !recent(a.saved, now) && !recent(a.tried, now);

// The seconds until the first account of `list` is due, 0 when one is, null
// when Workbench probes none of them.
/** @param {Account[]} list @param {number} now */
export function nextDueIn(list, now) {
  const waits = list.filter(probed).map((a) => Math.max(0, Math.max(a.saved ?? -Infinity, a.tried ?? -Infinity) + REFRESH_EVERY - now));
  return waits.length ? Math.min(...waits) : null;
}

// The Refresh button's tooltip: what it would refresh, else when it can.
/** @param {Account[]} list @param {number} now */
export function refreshTip(list, now) {
  const wait = nextDueIn(list, now);
  if (wait === null) return "No account to refresh";
  if (wait === 0) return "Refresh the accounts not updated in the last 5 minutes (Ctrl-R)";
  return `All accounts updated in the last 5 minutes · next in ${Math.ceil(wait / 60)} min`;
}

// The age cell's mark: "failed" when the last try, done by now, saved no
// usage, "stale" past 15 minutes, else "fresh". `ended` says that the refresh
// that tried it has ended, so its try is done.
/** @param {Account} a @param {number} now */
export function ageState(a, now, ended = false) {
  if (!probed(a)) return "fresh";
  const done = ended || now - a.tried > PROBE_LIMIT;
  if (a.tried != null && done && (a.saved == null || a.tried > a.saved)) return "failed";
  return a.saved != null && now - a.saved > STALE_AFTER ? "stale" : "fresh";
}

// The tooltip of a failed refresh, with its `reason` when known.
/** @param {Pick<Account, "saved">} a @param {number} now */
export function failTip(a, now, reason = "the last try got no usage") {
  const shown = a.saved == null ? "No usage saved yet." : `Showing data from ${ago(a.saved * 1000, now * 1000)}.`;
  return `Cannot refresh the usage: ${reason.replace(/\.$/, "")}. ${shown}`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The age of the usage that Workbench saved at `saved`: <1m, 4m, 2h or 3d. A clock can be a moment behind.
/** @param {number | null} saved @param {number} now */
export const ageText = (saved, now) => (saved == null ? "–" : age(Math.min(saved, now) * 1000, now * 1000));

// The row's second line: its account and plan, or what keeps it from showing them.
/** @param {Account} a @param {string} homeDir @param {LoginResult} [login] */
export function detailLine(a, homeDir, login = null) {
  if (!a.state && !login) return "Login unknown";
  if (a.state === "out" || (login === "expired" && !a.account)) return "Not logged in";
  if (a.state === "unreadable") return `Cannot read ${tilde(a.home, homeDir)}/.claude.json`;
  return [a.account || "Logged in", a.plan].filter(Boolean).join(" · ");
}

/** @param {Account} a */
export const shareNote = (a) => (a.shares ? `Same login as ${accountName(a.tool, a.shares)}: these accounts share limits.` : null);

// The tooltip of an empty usage cell `w` of `a`, where it needs one.
/** @param {Account} a @param {Usage} w */
export function missingTip(a, w) {
  if (a.tool !== "grok" || a.state !== "ok" || w.used != null || w.resets != null) return null;
  return "Grok reports no 5-hour or weekly limit";
}

/** @param {number} n @param {string} unit */
const count = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;

// What a removal keeps or deletes: the email, the number of sessions and, when
// known, the size.
/** @param {{email: string, sessions: number, size?: string}} facts */
export const historyLine = ({ email, sessions, size }) => [email, count(sessions, "session"), size].filter(Boolean).join(" · ");

/** @param {number} resets @param {number} now */
function spokenReset(resets, now) {
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return `resets in ${[h && count(h, "hour"), m && count(m, "minute")].filter(Boolean).join(" ")}`;
  }
  const d = new Date(resets * 1000);
  return `resets ${DAY_NAMES[d.getDay()]} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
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
  if (s < 3600) return `Updated ${count(Math.floor(s / 60), "minute")} ago.`;
  if (s < DAY) return `Updated ${count(Math.floor(s / 3600), "hour")} ago.`;
  return `Updated ${count(Math.floor(s / DAY), "day")} ago.`;
}

// What the row of an account that is not ready says.
/** @type {Partial<Record<Status, string>>} */
export const STATUS_TEXT = { pending: "Setup not finished.", removing: "Removal not finished." };

/** @type {Partial<Record<RefreshState | LoginResult, string>>} */
const SPOKEN = { refreshing: "Refreshing.", failed: "Cannot refresh the usage.", expired: "Login expired.", connected: "Connected." };

// What a screen reader announces for the account row `a`, with its refresh and
// the result of the latest login check, if any.
/**
 * @param {Account} a @param {number} now @param {string} homeDir
 * @param {{refresh?: RefreshState, login?: LoginResult}} [status]
 */
export function rowLabel(a, now, homeDir, { refresh = null, login = null } = {}) {
  const who = accountName(a.tool, a.id);
  if (a.status === "removed") return `${who}, ${historyLine({ email: a.account, sessions: a.sessions }).replace(" · ", ", ")}.`;
  const head = `${who}, ${detailLine(a, homeDir, login).replace(" · ", ", ")}.`;
  if (a.status) return `${head} ${STATUS_TEXT[a.status]}`;
  if (needsAction(a)) return head;
  const windows = a.pools.length
    ? a.pools.flatMap((p) => [spokenWindow(`${p.label} 5-hour`, p.fiveHour, now), spokenWindow(`${p.label} week`, p.week, now)])
    : [spokenWindow("5-hour", a.fiveHour, now), spokenWindow("Week", a.week, now)];
  return [head, ...windows, spokenAge(a.saved, now), SPOKEN[refresh], SPOKEN[login], shareNote(a)].filter(Boolean).join(" ");
}

// The row's action: "retry", "finish" or "reconnect" for an account that is not
// ready, "login" when it is not logged in, "relogin" when its `login`, from
// loginStatus, has "expired", else null. agy can always restore its original
// identity, also when a shared keyring prevents the usage probe from running.
/** @param {Account} a @param {LoginStatus} login */
export function actionOf(a, login) {
  if (a.status) return /** @type {const} */ ({ pending: "retry", removing: "finish", removed: "reconnect" })[a.status];
  if (a.state === "out") return "login";
  if (a.state !== "unreadable" && (login === "expired" || a.tool === "agy")) return "relogin";
  return null;
}

// Whether the action of `a` is only a help and nothing is wrong, so that its
// button need not show all the time.
/** @param {Account} a @param {LoginStatus} login */
export const optional = (a, login) => actionOf(a, login) === "relogin" && login !== "expired";

// The button text of each action, and what it does to the account with this name.
/** @type {Record<Exclude<ReturnType<typeof actionOf>, null>, {text: string, about: (account: string) => string}>} */
export const ACTIONS = {
  login: { text: "Log in", about: (account) => `Opens a terminal for ${account}` },
  relogin: { text: "Log in again", about: (account) => `Renews the login of ${account} in a terminal` },
  retry: { text: "Try again", about: (account) => `Goes on with the setup of ${account}` },
  finish: { text: "Finish", about: (account) => `Ends the removal of ${account}` },
  reconnect: { text: "Reconnect", about: (account) => `Brings back ${account} with its history` },
};

// The words of an error as a sentence. Workbench starts them with a small letter.
/** @param {string} text */
export const sentence = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}`.replace(/([^.!?…])$/, "$1.") : "");
