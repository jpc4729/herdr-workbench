// The rows of the Accounts dialog and their order, and what each one can do.
import { TOOLS, agentOf } from "../../../shared/tools.js";

/** @import { Account, Status } from "../../../shared/sessions/accounts.js" */
/** @import { KnownAgent } from "../../../shared/tools.js" */
/**
 * @typedef {ReturnType<typeof sections>[number]} Section
 * @typedef {{tool: string, row: "connect" | "kept" | "use" | "import", state?: never, status?: never, tried?: never}} ToolRow the last two are for all tools
 * @typedef {Account | ToolRow} CursorRow
 * @typedef {"ok" | "expired" | null} LoginStatus null if its tool does not say
 */

/** The tools that a removal logs out. */
export const LOGS_OUT = ["claude", "codex"];

/** @type {ToolRow[]} */
const FOLDER_ROWS = [{ tool: "", row: "use" }, { tool: "", row: "import" }];

/** The key of a row: the ID of an account, or a tool and its row with a slash, which no ID can have. @param {{id: string} | ToolRow} a */
export const keyOf = (a) => ("row" in a ? `${a.tool}/${a.row}` : a.id);

/** @param {KnownAgent[]} agents */
export const installedTools = (agents) => new Set(TOOLS.map(({ tool }) => tool).filter((tool) => agentOf(agents, tool)?.installed));

/** One section for each tool that is installed or has an account. `kept` has the removed ones. @param {Account[]} list @param {Set<string> | null} installed null while unknown */
export const sections = (list, installed) => TOOLS.filter(({ tool }) => installed?.has(tool) || list.some((a) => a.tool === tool)).map((s) => ({
  ...s,
  accounts: list.filter((a) => a.tool === s.tool && a.status !== "removed"),
  kept: list.filter((a) => a.tool === s.tool && a.status === "removed"),
}));

/** The rows that the cursor reaches, as they show. @param {Section[]} shown @param {Set<string>} open the tools that show their kept history @returns {CursorRow[]} */
export const cursorRows = (shown, open) => shown.length ? [...shown.flatMap(({ tool, accounts, kept }) => {
  /** @type {ToolRow[]} */
  const lines = [{ tool, row: "connect" }, ...(kept.length ? [{ tool, row: /** @type {const} */ ("kept") }] : [])];
  return [...accounts, ...lines, ...(open.has(tool) ? kept : [])];
}), ...FOLDER_ROWS] : [];

/** @param {CursorRow} a */
export const needsAction = (a) => a.state === "out" || a.state === "unreadable";

/**
 * Where the cursor starts: the first account that needs a login or a retry, else the first account, else the first row.
 * A removal that stopped waits for the user to select it.
 * @param {CursorRow[]} rows
 */
export function firstCursor(rows) {
  const action = rows.findIndex((a) => a.status === "pending" || (!a.status && needsAction(a)));
  return Math.max(0, action >= 0 ? action : rows.findIndex((a) => !("row" in a)));
}

/** What a section says if it has no account that is logged in. @param {Section} section */
export function emptyNote({ name, accounts }) {
  if (!accounts.length) return "No accounts yet";
  return accounts.every(needsAction) ? `No ${name} account is logged in` : null;
}

/**
 * Whether the row can start a removal. Workbench has no safe logout for Antigravity and Grok, and needs none for an
 * account whose setup did not finish or for a folder of the user that it only uses. An own folder that is not safe has no
 * `home` in the list, and stays. @param {CursorRow} a
 */
export const removable = (a) => !("row" in a) && Boolean(a.status || a.home) && (LOGS_OUT.includes(a.tool) || a.status === "pending" || !a.home.includes(`/accounts/${a.id}/`)) && a.status !== "removing";

/** What an account needs. agy can always restore its login, also when a shared keyring keeps the usage away. @param {Account} a @param {LoginStatus} login */
export function actionOf(a, login) {
  if (a.status) return /** @type {const} */ ({ pending: "retry", removing: "finish", removed: "reconnect" })[a.status];
  if (a.state === "out") return "login";
  return a.state !== "unreadable" && (login === "expired" || a.tool === "agy") ? "relogin" : null;
}

/** Whether nothing is wrong, so that the button of the action need not show all the time. @param {Account} a @param {LoginStatus} login */
export const optional = (a, login) => actionOf(a, login) === "relogin" && login !== "expired";

/** The button of each action, and what it does to the account with this name. @type {Record<Exclude<ReturnType<typeof actionOf>, null>, {text: string, about: (account: string) => string}>} */
export const ACTIONS = {
  login: { text: "Log in", about: (account) => `Opens a terminal for ${account}` },
  relogin: { text: "Log in again", about: (account) => `Renews the login of ${account} in a terminal` },
  retry: { text: "Try again", about: (account) => `Goes on with the setup of ${account}` },
  finish: { text: "Finish", about: (account) => `Ends the removal of ${account}` },
  reconnect: { text: "Reconnect", about: (account) => `Brings back ${account} with its history` },
};

/** What an account that is not ready says. @type {Partial<Record<Status, string>>} */
export const STATUS_TEXT = { pending: "Setup not finished.", removing: "Removal not finished." };
