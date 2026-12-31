// How an account logs in: the check of its login, the space that opens the tool, and the name of a new account. It has
// no UI and no herdr import, so that node can test it. Times are in seconds.
import { accountName, toolName } from "../../shared/tools.js";

/** @import { Account, Status } from "../../shared/sessions/accounts.js" */
/**
 * @typedef {{tool: string, id?: string, name?: string, connect?: true, status?: Status}} LoginTarget
 * @typedef {ReturnType<typeof loginStatus>} LoginStatus
 */

// Pass only the managed ID. Workbench validates the home and isolates the tool.
// An ordinary command failure is ambiguous. Only 3 means an explicit sign-out.
/** @param {Account} a @param {string} command */
export const statusArgv = (a, command) => [command, "--account-helper", a.id, "status"];
/** @param {number} code */
export const loginStatus = (code) => (code === 0 ? "ok" : code === 3 ? "expired" : null);

/** @param {string} text @returns {Record<string, unknown> | null} */
const json = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

// The space.new arguments that log `a` in: a new account, else one that has a
// folder, also a removed one. An existing core can have a different app home. Pass
// ours as $0, outside the Workbench arguments in "$@", to reopen the dialog only on success.
/** @param {LoginTarget} a @param {string} command @param {string} folder @param {string} appDir */
export function loginSpace(a, command, folder, appDir) {
  const action = a.connect ? ["--connect", a.tool, ...(a.name ? [a.name] : [])] : ["--relogin", a.id];
  const argv = ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', appDir, command, ...action];
  return { name: `Log in to ${a.id ? accountName(a.tool, a.id) : toolName(a.tool)}`, folder, machine: "", argv };
}

// The account that connecting `name` for `tool` makes, as Workbench names it.
/** @param {string} tool @param {string} name */
export const newAccount = (tool, name) => ({ tool, id: `${tool}-${name}`, name, connect: /** @type {const} */ (true) });

// Why `name`, not empty, cannot name a new account, else null.
/** @param {string} name */
export function nameError(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) return "Use up to 32 lowercase letters, digits, - or _. Start with a letter or digit.";
  if (name === "default") return "Workbench reserves default for the first automatic login.";
  return null;
}

// The row of `list` for the new account `a`, else null. macOS folder names ignore case.
/** @param {{id: string}} a @param {Account[]} list */
export const listedRow = (a, list) => list.find((r) => r.id.toLowerCase() === a.id.toLowerCase()) ?? null;

// A login started this long ago, in seconds, no longer marks its row.
const CONNECTING_FOR = 1800;

// The account of `list` that the saved `entry`, the JSON { tool, id, at } of a
// login started from the dialog, names, while it is recent, else null.
/** @param {string | null} entry @param {Account[]} list @param {number} now */
export function connecting(entry, list, now) {
  const c = json(entry ?? "");
  if (!c || typeof c.at !== "number" || now - c.at > CONNECTING_FOR) return null;
  return list.find((a) => a.tool === c.tool && a.id === c.id) ?? null;
}
