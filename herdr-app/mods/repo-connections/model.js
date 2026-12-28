// What the Connections panel says and offers, without the native parts. workbench-mcp.py finds the data.

/** What the tool saved about the sign-in. `none` is a local program and `key` a header or variable of the file. @typedef {"none" | "key" | "saved" | "needed" | "unknown"} Auth */
/** Why an action is not possible. An action without a reason is possible. @typedef {Partial<Record<"remove" | "switch" | "login" | "logout", string>>} Why */
/** How one account loads a server of the repository. @typedef {{ account: string, on: boolean, note: string, auth: Auth, shared?: boolean, why: Why }} Use */
/**
 * `managed` is the chezmoi source, if it has one. `shared` is a sign-in that all accounts of the tool use.
 * Only a server of the repository has `uses`.
 * @typedef {{ name: string, remote: boolean, target: string, source: string, shown: string, where: string, managed: string, on: boolean, note: string, scope: string, auth: Auth, shared?: boolean, why: Why, uses?: Use[] }} Server
 */
/** `add` says why nothing can be added to the file, or is "". @typedef {{ id: string, tool: string, name: string, folder: string, shown: string, servers: Server[], error: string, add: string }} Account */
/** @typedef {{ file: string, path: string, tool: string, servers: Server[], error: string }} RepoFile */
/** @typedef {{ id: string, name: string, project: string, source: string, shown: string, note: string }} Service */
/** @typedef {{ repo: { root: string, shown: string, git: boolean, files: RepoFile[], services: Service[] }, accounts: Account[] }} Connections */
/** @typedef {"login" | "logout" | "on" | "off" | "remove"} Act */
/** @typedef {{ act: Act, text: string, about: string }} Action */

// What the check of a tool found, when it is more than the sign-in.
/** @type {Record<string, string>} */
const HEALTH = {
  connected: "Connected", failed: "Does not connect", pending: "Waits for your approval", rejected: "Rejected", off: "Off",
  unchecked: "Not checked, the folder is not trusted", untrusted: "Not checked, the folder is not trusted",
};
/** @type {Record<Auth, string>} */
const AUTH = { none: "On", key: "On, uses a key", saved: "On, signed in", needed: "Needs sign-in", unknown: "On, sign-in not checked" };
const AUTHS = Object.keys(AUTH);

/** The sign-in after a check, which knows more than the files. @param {Pick<Server, "auth">} server @param {string} [checked] @returns {Auth} */
export const authOf = ({ auth }, checked = "") => checked !== "unknown" && AUTHS.includes(checked) ? /** @type {Auth} */ (checked) : auth;

/** @param {Pick<Server, "on" | "note" | "auth">} server @param {string} [checked] the state of the last check */
export function stateText(server, checked = "") {
  if (!server.on) return server.note || "Off";
  return HEALTH[checked] ?? AUTH[authOf(server, checked)];
}

/** Whether the user must do something. @param {Pick<Server, "on" | "note" | "auth">} server @param {string} [checked] */
export const wantsUser = (server, checked = "") => server.on && (checked === "failed" || !HEALTH[checked] && authOf(server, checked) === "needed");

/** The changes that the panel offers for a server, as `account` has it. @param {Pick<Server, "name" | "remote" | "on" | "auth" | "shared" | "why">} server @param {string} account @param {string} [checked] @returns {Action[]} */
export function actions(server, account, checked = "") {
  const { name, on, shared, why } = server, auth = authOf(server, checked);
  /** @type {Action[]} */
  const list = [];
  if (server.remote && auth !== "key") {
    if (!why.login && auth !== "saved" && checked !== "connected") list.push({ act: "login", text: "Sign in…", about: `Opens a terminal and signs ${account} in to ${name}.` });
    if (!why.logout && auth !== "needed") list.push({ act: "logout", text: "Sign out", about: `Removes the sign-in of ${shared ? "all Codex accounts" : account} to ${name}.` });
  }
  if (!why.switch) list.push({ act: on ? "off" : "on", text: on ? "Turn off" : "Turn on", about: `Turns ${name} ${on ? "off" : "on"} for new sessions of ${account}.` });
  if (!why.remove) list.push({ act: "remove", text: "Remove", about: `Removes ${name} from ${account}.` });
  return list;
}

/** Why the other changes are not possible, each reason once. @param {Pick<Server, "remote" | "auth">} server @param {Why[]} whys */
export function reasons({ remote, auth }, whys) {
  const said = whys.flatMap((why) => [why.switch, why.remove, ...remote && auth !== "key" ? [why.login, why.logout] : []]);
  return [...new Set(said.filter((reason) => reason !== undefined && reason !== ""))];
}

/** The question before a change that takes something away. @param {Act} act @param {Pick<Server, "name" | "shown" | "scope" | "shared">} server @param {string} account */
export function question(act, { name, shown, scope, shared }, account) {
  if (act === "logout" && shared) return `Sign all Codex accounts out of ${name}? On this Mac they share the sign-in.`;
  if (act === "logout") return `Sign ${account} out of ${name}?`;
  if (act !== "remove") return "";
  return scope === "project" ? `Remove ${name} from ${shown}? This changes the file for each account and person that uses it.` : `Remove ${name} from ${account}?`;
}

/** The account whose tool can remove a server of a repository file, or "". @param {string} tool the name of the tool @param {Account[]} accounts */
export const owner = (tool, accounts) => accounts.find(({ name }) => name === tool)?.id ?? "";

/** Where each tool can add a server with its own command. @param {string} tool @returns {{ scope: string, text: string, about: string }[]} */
export function scopes(tool) {
  const all = { scope: "user", text: "All repositories", about: "For each session of this account" };
  if (tool === "claude") return [all, { scope: "local", text: "Only here", about: "For this account in this repository" }, { scope: "project", text: ".mcp.json", about: "In a file of the repository, for each person who uses it" }];
  if (tool === "grok") return [all, { scope: "project", text: ".grok/config.toml", about: "In a file of the repository, for each person who uses it" }];
  return [all];
}

const SECRET = /key|token|secret|pass|\bpwd\b|credential|auth(?!or\b)|bearer|signature|\b(sig|pat|code)\b/i;

/** Whether an address or command seems to have a key in it. The helper has the same rules. @param {string} target */
export function hasKey(target) {
  /** @param {RegExp} names */
  const secret = (names) => [...target.matchAll(names)].some(([, name]) => SECRET.test(name));
  return /\b(sk|pk|rk|ghp|gho|ghs|glpat|github_pat|xox[a-z])[-_][A-Za-z0-9]/.test(target)
    || /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(target) || (target.match(/[A-Za-z0-9+]{16,}/g) ?? []).some((part) => /\d/.test(part) && /[A-Za-z]/.test(part))
    || /:\/\/[^/?#\s]*@/.test(target) || secret(/[?&#]([^=&#\s]+)=/g)
    || /(^|\s)["']?(-H|--header)\b|(^|\s)["']?(-e|--env=)?["']?[A-Za-z_]\w*=/.test(target) || secret(/(?:^|\s)["']?--?([\w-]+)/g);
}

/** Why the form cannot add this server, or "". The helper checks it again. @param {string} name @param {string} target */
export function formError(name, target) {
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name)) return "Use up to 64 letters, digits, - or _ for the name. Start with a letter or _.";
  if (!target) return "Give an address or a command.";
  if (hasKey(target)) return "This seems to have a key in it. Add the server without the key, then put the key in its file.";
  if (/^[a-z][\w+.-]*:\/\//i.test(target) && (/\s/.test(target) || !/^(https:\/\/[^/?#]|http:\/\/(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?([/?#]|$))/i.test(target))) return "Use an https:// address without a space. Only this computer can have http://.";
  return "";
}

/** Codex signs in as soon as it adds an address, which needs a terminal. @param {string} tool @param {string} target */
export const addsInTerminal = (tool, target) => tool === "codex" && /^https?:/i.test(target);

/** What Check does. Antigravity has none. @param {string} tool */
export const checkAbout = (tool) => ({
  claude: "Runs claude mcp list, which connects to the servers and can start them.",
  codex: "Runs codex mcp list, which asks each address about the sign-in. It starts no server, so it does not say if one works.",
  grok: "Runs grok mcp doctor, which connects to the servers and can start them.",
})[tool] ?? "";

/** The next names of a group in one line. @param {number} n */
export const count = (n) => n === 1 ? "1 server" : `${n} servers`;
