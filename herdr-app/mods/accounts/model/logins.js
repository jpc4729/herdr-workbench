// The login of an account: the terminal that it opens, and the name of a new account. Times are in seconds.
import { accountName, toolName } from "../../../shared/tools.js";

/** @import { Account, Status } from "../../../shared/sessions/accounts.js" */
/** An account of the list, or a new one, which `connect` says. @typedef {{tool: string, id?: string, name?: string, connect?: true, status?: Status}} LoginTarget */

/** The action of accounts.py that logs `a` in. One with a folder signs in there, also a removed one. @param {LoginTarget} a */
export const loginArgs = (a) => a.connect ? ["connect", a.tool, ...(a.name ? [a.name] : [])] : ["sign-in", a.id];

/** @param {LoginTarget} a */
export const loginTitle = (a) => `Log in to ${a.id ? accountName(a.tool, a.id) : toolName(a.tool)}`;

/**
 * What space.new needs to run `argv`, and to open the dialog again only after a success. A Core that already runs can
 * have another app home, so ours goes along as $0, outside the arguments of the program.
 * @param {string} name @param {string[]} argv @param {string} folder @param {string} appDir
 */
export const terminal = (name, argv, folder, appDir) => ({
  name, folder, machine: "", argv: ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', appDir, ...argv],
});

/** The account that `name` makes. @param {string} tool @param {string} name */
export const newAccount = (tool, name) => ({ tool, id: `${tool}-${name}`, name, connect: /** @type {const} */ (true) });

/** Why this text cannot name a new account, else null. @param {string} name */
export function nameError(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) return "Use up to 32 lowercase letters, digits, - or _. Start with a letter or digit.";
  return name === "default" ? "Workbench reserves default for the first automatic login." : null;
}

/** The account of the list with the ID of `a`. macOS ignores capitals in the name of a folder. @param {{id: string}} a @param {Account[]} list */
export const listedRow = (a, list) => list.find((r) => r.id.toLowerCase() === a.id.toLowerCase()) ?? null;

/** After this time, a login that the dialog started no longer marks its row. */
const CONNECTING_FOR = 1800;

/** The account of a login that the dialog started, from what it kept, while that is recent. @param {string | null} kept JSON @param {Account[]} list @param {number} now */
export function connecting(kept, list, now) {
  try {
    const { tool, id, at } = JSON.parse(kept);
    return now - at <= CONNECTING_FOR ? list.find((a) => a.tool === tool && a.id === id) ?? null : null;
  } catch {
    return null; // nothing kept, or not ours
  }
}
