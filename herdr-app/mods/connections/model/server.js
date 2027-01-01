// What the Connections panel says and offers, for one server and one account. connections.py finds the data.
import { nameOf, toolName, toolOf } from "../../../shared/tools.js";

/** What the tool saved about the sign-in. `none` is a local program and `key` a header or variable of the file. @typedef {"none" | "key" | "saved" | "needed" | "unknown"} Auth */
/** Why an action is not possible. An action without a reason is possible. @typedef {Partial<Record<"remove" | "switch" | "login" | "logout", string>>} Why */
/** How one account loads a server of the repository. `waits`: its tool asks the user first. @typedef {{ account: string, on: boolean, waits: boolean, note: string, auth: Auth, shared?: boolean, why: Why }} Use */
/**
 * `copyable`: the form can add `target` to another account. `managed` is the chezmoi source, if it has one. `shared` is a sign-in that all accounts of the tool use.
 * Only a server of the repository has `uses`. `icon` is a saved picture of its website, in the app home, and
 * `site` the website of a connector that has no logo here. `link` is a number that is the same only for the same whole address,
 * and `version` a text that changes with any option in the file, also one that the panel does not show.
 * @typedef {{ name: string, remote: boolean, target: string, copyable: boolean, icon?: string, site?: string, source: string, shown: string, where: string, managed: string,
 *   link: number, version?: string, on: boolean, waits?: boolean, note: string, scope: string, auth: Auth, shared?: boolean, why: Why, uses?: Use[] }} Server
 */
/** `add` says why nothing can be added to the file, or is "". @typedef {{ id: string, tool: string, name: string, shown: string, servers: Server[], error: string, add: string }} Account */
/** @typedef {{ file: string, path: string, tool: string, servers: Server[], error: string }} RepoFile */
/** @typedef {{ id: string, name: string, project: string, source: string, shown: string, note: string }} Service */
/** @typedef {{ repo: { root: string, files: RepoFile[], services: Service[] }, accounts: Account[] }} Connections */
/** Why connections.py did not do something. `command` shows in a terminal what a tool said, and `unlisted`: the accounts are not known. @typedef {Error & { command?: string, unlisted?: boolean }} Failure */
/** A server as one account has it, and the ID of its row. `own` is what `ownName` says. @typedef {{ id: string, account: string, server: Server, own?: string }} Place */
/** One line of the list: a service with the accounts that have it, or a server in a file of the repository. `under` tells it from another line with the same name, and `words` is what the filter reads. @typedef {{ key: string, name: string, brand: string, places: Place[], under: string, file?: RepoFile, server?: Server, words?: string }} Group */
/** What a cell of the table says. `ok` is a check that connected. @typedef {"none" | "off" | "on" | "ok" | "wants"} Mark */
/** @import { Question } from "../../../shared/window/ask.js" */
/** @typedef {"login" | "logout" | "on" | "off" | "remove"} Act */
/** @typedef {{ act: Act, text: string, about: string }} Action */

// ---- The names of the accounts --------------------------------------------------

/** The name of an account beside the logo of its tool. @param {string} id */
export const short = (id) => id.slice(toolOf(id).length + 1);

/** @template T @param {T[]} list @param {(item: T) => string} keyOf */
export function grouped(list, keyOf) {
  /** @type {Map<string, T[]>} */
  const found = new Map();
  for (const item of list) {
    const key = keyOf(item), same = found.get(key);
    if (same) same.push(item);
    else found.set(key, [item]);
  }
  return found;
}

/** Several accounts in few words, such as “Codex · default, work; Grok · default”. @param {string[]} ids */
export const names = (ids) => [...grouped(ids, toolOf).values()].map(([first, ...rest]) => [nameOf(first), ...rest.map(short)].join(", ")).join("; ");

/** The Codex accounts that share a sign-in: those with the same name and whole address. @param {Place} place @param {Account[]} accounts */
export function sharers({ server: { name, link, uses } }, accounts) {
  const codex = accounts.filter(({ tool }) => tool === "codex");
  const same = codex.filter(({ id, servers }) => uses ? uses.some(({ account }) => account === id) : servers.some((server) => server.name === name && server.link === link));
  return same.length === codex.length ? "all Codex accounts" : same.map(({ id }) => short(id)).join(", ") || "Codex";
}

/** The servers that an account has or loads from the repository. @param {string} id @param {Connections} found @returns {Server[]} */
export function serversOf(id, { repo, accounts }) {
  const shared = repo.files.flatMap(({ servers }) => servers), uses = shared.flatMap((server) => (server.uses ?? []).filter(({ account }) => account === id).map((use) => ({ ...server, ...use })));
  return [...accounts.find((account) => account.id === id)?.servers ?? [], ...uses];
}

// ---- What a server is and what it needs -----------------------------------------

const WAITS = "Waits for your approval";
/** What the check of a tool found, when it is more than the sign-in. @type {Record<string, string>} */
const HEALTH = {
  connected: "Connected", failed: "Does not connect", pending: WAITS, rejected: "Rejected", off: "Off",
  unchecked: "Not checked, the folder is not trusted", untrusted: "Not checked, the folder is not trusted",
};
/** @type {Record<Auth, string>} */
const AUTH = { none: "On", key: "On, uses a key", saved: "On, signed in", needed: "Needs sign-in", unknown: "On, sign-in not checked" };
const AUTHS = Object.keys(AUTH);

/** The sign-in after a check, which knows more than the files. @param {Pick<Server, "auth">} server @param {string} [checked] @returns {Auth} */
const authOf = ({ auth }, checked = "") => checked !== "unknown" && AUTHS.includes(checked) ? /** @type {Auth} */ (checked) : auth;

/** Whether the tool asks the user before it loads the server, as Claude Code does for `.mcp.json`. The files say it, or the last check. @param {Pick<Server, "on" | "waits">} server @param {string} [checked] */
export const waits = (server, checked = "") => server.on ? checked === "pending" : Boolean(server.waits);

/** @param {Pick<Server, "on" | "waits" | "note" | "auth">} server @param {string} [checked] the state of the last check */
export function stateText(server, checked = "") {
  if (waits(server, checked)) return WAITS;
  if (!server.on) return server.note || "Off";
  return HEALTH[checked] ?? AUTH[authOf(server, checked)];
}

/** Whether the user must do something. @param {Pick<Server, "on" | "waits" | "auth">} server @param {string} [checked] */
export const wantsUser = (server, checked = "") => waits(server, checked) || server.on && (checked === "failed" || !HEALTH[checked] && authOf(server, checked) === "needed");

/** Whether sessions load the server, as far as the files and the last check say. @param {Pick<Server, "on">} server @param {string} [checked] */
export const runs = ({ on }, checked = "") => on && !["off", "rejected", "pending"].includes(checked);

/** Whether a server can have a sign-in: not a local program, one with a key, or an address that a check found without one. @param {boolean} remote @param {Auth} auth */
const signs = (remote, auth) => remote && auth !== "key" && auth !== "none";

/** What a file of the repository says of its readers. */
const EACH = "for each account and person that uses the file";

/**
 * The changes that the panel offers for a server, as `account` has it.
 * @param {Pick<Server, "name" | "remote" | "shown" | "scope" | "on" | "auth" | "shared" | "why">} server @param {string} account @param {string} [checked] @returns {Action[]}
 */
export function actions(server, account, checked = "") {
  const { name, remote, shown, scope, on, shared, why } = server, auth = authOf(server, checked), turn = on ? "off" : "on";
  /** @type {Action[]} */
  const list = [];
  if (signs(remote, auth)) {
    if (!why.login && auth !== "saved" && checked !== "connected") list.push({ act: "login", text: "Sign in…", about: `Opens a terminal and signs ${account} in to ${name}.` });
    if (!why.logout && auth !== "needed") list.push({ act: "logout", text: "Sign out…", about: `Removes the sign-in of ${shared ? "all Codex accounts with this address" : account} to ${name}.` });
  }
  if (!why.switch) list.push({ act: turn, text: `Turn ${turn}`, about: `Turns ${name} ${turn} for new sessions of ${account}.` });
  if (!why.remove) list.push({ act: "remove", text: "Remove…", about: scope === "project" ? `Removes ${name} from ${shown}, ${EACH}.` : `Removes ${name} from ${account}.` });
  return list;
}

/** Why the other changes are not possible, each reason once. @param {Pick<Server, "remote" | "auth">} server @param {Why[]} whys */
export function reasons({ remote, auth }, whys) {
  const said = whys.flatMap((why) => [why.switch, why.remove, ...signs(remote, auth) ? [why.login, why.logout] : []]);
  return [...new Set(said.filter((reason) => reason !== undefined && reason !== ""))];
}

/** The question before a change that takes something away, or null. @param {Act} act @param {Pick<Server, "name" | "shown" | "scope" | "shared">} server @param {string} account @returns {Pick<Question, "title" | "detail" | "verb" | "destructive"> | null} */
export function question(act, { name, shown, scope, shared }, account) {
  if (act === "logout" && shared) return { title: `Sign all Codex accounts with this address out of ${name}?`, detail: "On this Mac they share the sign-in. You can sign in again later.", verb: "Sign out" };
  if (act === "logout") return { title: `Sign ${account} out of ${name}?`, detail: `New sessions of this account cannot use ${name} until you sign in again.`, verb: "Sign out" };
  if (act !== "remove") return null;
  if (scope === "project") return { title: `Remove ${name} from ${shown}?`, detail: `This changes the file ${EACH}. Workbench keeps no copy of the settings.`, verb: "Remove server", destructive: true };
  return { title: `Remove ${name} from ${account}?`, detail: `It goes away ${scope === "local" ? "only for this repository" : "for all repositories"}. Workbench keeps no copy of its settings.`, verb: "Remove server", destructive: true };
}

const VERBS = { add: "add", remove: "remove", on: "turn on", off: "turn off", logout: "sign out of" };
/** What did not work, above the reason. A sign-in runs in a terminal, which shows its own. @param {keyof typeof VERBS} act @param {string} name */
export const cannot = (act, name) => `Cannot ${VERBS[act]} ${name}`;

/** What to try if a server does not connect or waits for the user, or "". The tools give no reason that is sure to have no key in it. @param {Pick<Server, "on" | "waits" | "remote">} server @param {string} tool @param {string} [checked] */
export function advice(server, tool, checked = "") {
  if (waits(server, checked)) return `Start a session of this account in this repository. ${toolName(tool)} asks there if it can use the server.`;
  if (!server.on || checked !== "failed") return "";
  const first = server.remote ? "The address did not answer, or did not accept the sign-in or the key. See if it is right in the file, and if the service works."
    : "The program did not start, or it stopped. See if it is installed, and if the package and the arguments in the file are right.";
  const screen = { claude: "/mcp", grok: "/mcps" }[tool];
  return screen ? `${first} The ${screen} screen in a session of this account can show more.` : first;
}

/** A server in a file of the repository, with the account whose tool can remove it there, or "". @param {Group} group @param {Account[]} accounts @returns {Place} */
export const inFile = ({ key, file, server }, accounts) => ({ id: key, account: accounts.find(({ name }) => name === file.tool)?.id ?? "", server: { ...server, where: file.file } });

/** Where each tool can add a server with its own command. @param {string} tool @returns {{ scope: string, text: string, about: string }[]} */
export function scopes(tool) {
  const all = { scope: "user", text: "All repositories", about: "For each session of this account." };
  /** @param {string} file */
  const shared = (file) => ({ scope: "project", text: "This repository, shared", about: `In ${file}, for each person who uses the repository.` });
  if (tool === "claude") return [all, { scope: "local", text: "This repository, only you", about: "For the sessions of this account here." }, shared(".mcp.json")];
  return tool === "grok" ? [all, shared(".grok/config.toml")] : [all];
}

const SECRET = /key|token|secret|pass|\bpwd\b|credential|auth(?!or\b)|bearer|signature|\b(sig|pat|code)\b/i;

/** Whether an address or command seems to have a key in it. The script has the same rules. @param {string} target */
function hasKey(target) {
  /** @param {RegExp} names */
  const secret = (names) => [...target.matchAll(names)].some(([, name]) => SECRET.test(name));
  return /\b(sk|pk|rk|ghp|gho|ghs|glpat|github_pat|xox[a-z])[-_][A-Za-z0-9]/.test(target)
    || /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(target) || (target.match(/[A-Za-z0-9+]{16,}/g) ?? []).some((part) => /\d/.test(part) && /[A-Za-z]/.test(part))
    || /:\/\/[^/?#\s]*@/.test(target) || secret(/[?&#]([^=&#\s]+)=/g)
    || /(^|\s)["']?(-H|--header)\b|(^|\s)["']?(-e|--env=)?["']?[A-Za-z_]\w*=/.test(target) || secret(/(?:^|\s)["']?--?([\w-]+)/g);
}

const LONG = 200;
const HEADER = /\b(bearer|basic)\s+\S|\bauthorization\b|(password|secret|token|key)["']?\s*[:=]/i;

/** An error, short and on one line, without a word that seems to have a key in it. @param {string} text */
export function safeText(text) {
  const words = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().split(" "), clean = words.map((word) => hasKey(word) ? "[removed]" : word).join(" ");
  // After an option or a header, the key is the next word.
  if (words.some((word) => /^["']?-/.test(word) && hasKey(word)) || HEADER.test(clean) || hasKey(clean)) return "The error could have a key in it, so the panel does not show it.";
  return clean.length > LONG ? `${clean.slice(0, LONG - 1)}…` : clean;
}

/** What the last check said of a server. @param {Pick<Server, "on" | "note" | "auth">} server @param {string | undefined} state of this check, if it gave one @param {string} [error] why it failed */
export const lastText = (server, state, error) => error ?? (state === undefined ? "The tool gave no result for this name." : stateText({ ...server, on: true }, state));

/** Why the form cannot add this server, and which field is wrong. @typedef {{ field: "" | "name" | "address", text: string }} FormError */
/** Nothing is wrong. @type {FormError} */
export const RIGHT = { field: "", text: "" };

const SAFE = /^(https:\/\/[^/?#]|http:\/\/(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?([/?#]|$))/i;

/** The script checks it again. @param {string} name @param {string} target @returns {FormError} */
export function formError(name, target) {
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name)) return { field: "name", text: "Use up to 64 letters, digits, - or _ for the name. Start with a letter or _." };
  /** @param {string} text @returns {FormError} */
  const wrong = (text) => ({ field: "address", text });
  if (!target) return wrong("Give an address or a command.");
  if (hasKey(target)) return wrong("This seems to have a key in it. Add the server without the key, then put the key in its file.");
  if (/^[a-z][\w+.-]*:\/\//i.test(target) && (/\s/.test(target) || !SAFE.test(target))) return wrong("Use an https:// address without a space. Only this computer can have http://.");
  return RIGHT;
}

/** Codex signs in as soon as it adds an address, which needs a terminal. @param {string} tool @param {string} target */
export const addsInTerminal = (tool, target) => tool === "codex" && /^https?:/i.test(target);

/** What Check does. Antigravity has none. @param {string} tool */
export const checkAbout = (tool) => ({
  claude: "Runs claude mcp list, which connects to the servers and can start them.",
  codex: "Runs codex mcp list, which asks each address about the sign-in. It starts no server, so it does not say if one works.",
  grok: "Runs grok mcp doctor, which connects to the servers and can start them.",
})[tool] ?? "";
