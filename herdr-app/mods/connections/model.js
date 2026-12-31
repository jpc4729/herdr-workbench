// What the Connections panel says and offers, without the native parts. workbench-mcp.py finds the data.
import { accountName, toolName } from "../../shared/tools.js";

/** What the tool saved about the sign-in. `none` is a local program and `key` a header or variable of the file. @typedef {"none" | "key" | "saved" | "needed" | "unknown"} Auth */
/** Why an action is not possible. An action without a reason is possible. @typedef {Partial<Record<"remove" | "switch" | "login" | "logout", string>>} Why */
/** How one account loads a server of the repository. @typedef {{ account: string, on: boolean, note: string, auth: Auth, shared?: boolean, why: Why }} Use */
/**
 * `managed` is the chezmoi source, if it has one. `shared` is a sign-in that all accounts of the tool use.
 * Only a server of the repository has `uses`. `icon` is a saved picture of its website, in the app home, and
 * `site` the website of a connector that has no logo here. `link` is a number that is the same only for the same whole address,
 * and `version` a text that changes with any option in the file, also one that the panel does not show.
 * @typedef {{ name: string, remote: boolean, target: string, icon?: string, site?: string, source: string, shown: string, where: string, managed: string,
 *   link: number, version?: string, on: boolean, note: string, scope: string, auth: Auth, shared?: boolean, why: Why, uses?: Use[] }} Server
 */
/** `add` says why nothing can be added to the file, or is "". @typedef {{ id: string, tool: string, name: string, shown: string, servers: Server[], error: string, add: string }} Account */
/** @typedef {{ file: string, path: string, tool: string, servers: Server[], error: string }} RepoFile */
/** @typedef {{ id: string, name: string, project: string, source: string, shown: string, note: string }} Service */
/** @typedef {{ repo: { root: string, files: RepoFile[], services: Service[] }, accounts: Account[] }} Connections */
/** A server as one account has it, and the ID of its row. `own` is what `ownName` says. @typedef {{ id: string, account: string, server: Server, own?: string }} Place */
/** One line of the list: a service with the accounts that have it, or a server in a file of the repository. `under` tells it from another line with the same name, and `words` is what the filter reads. @typedef {{ key: string, name: string, brand: string, places: Place[], under: string, file?: RepoFile, server?: Server, words?: string }} Group */
/** What a cell of the table says. `ok` is a check that connected. @typedef {"none" | "off" | "on" | "ok" | "wants"} Mark */
/** @import { Question } from "../../shared/window/ask.js" */
/** @typedef {"login" | "logout" | "on" | "off" | "remove"} Act */
/** @typedef {{ act: Act, text: string, about: string }} Action */

// ---- The names of the accounts --------------------------------------------------

/** The tool of an account ID, such as "codex" for `codex-work`. @param {string} id */
export const toolOf = (id) => id.split("-", 1)[0];

/** “Codex · work”. @param {string} id of an account */
export const who = (id) => accountName(toolOf(id), id);

/** The name of an account beside the logo of its tool. @param {string} id */
export const short = (id) => id.slice(toolOf(id).length + 1);

/** Several accounts in few words, such as “Codex · default, work; Grok · default”. @param {string[]} ids */
export const names = (ids) => [...grouped(ids, toolOf).values()].map(([first, ...rest]) => [who(first), ...rest.map(short)].join(", ")).join("; ");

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

const WAITS = "Waits for your approval"; // the note of the helper starts with it too
// What the check of a tool found, when it is more than the sign-in.
/** @type {Record<string, string>} */
const HEALTH = {
  connected: "Connected", failed: "Does not connect", pending: WAITS, rejected: "Rejected", off: "Off",
  unchecked: "Not checked, the folder is not trusted", untrusted: "Not checked, the folder is not trusted",
};
/** @type {Record<Auth, string>} */
const AUTH = { none: "On", key: "On, uses a key", saved: "On, signed in", needed: "Needs sign-in", unknown: "On, sign-in not checked" };
const AUTHS = Object.keys(AUTH);

/** The sign-in after a check, which knows more than the files. @param {Pick<Server, "auth">} server @param {string} [checked] @returns {Auth} */
export const authOf = ({ auth }, checked = "") => checked !== "unknown" && AUTHS.includes(checked) ? /** @type {Auth} */ (checked) : auth;

/** Whether the tool asks the user before it loads the server, as Claude Code does for `.mcp.json`. The files say it, or the last check. @param {Pick<Server, "on" | "note">} server @param {string} [checked] */
export const waits = ({ on, note }, checked = "") => on ? checked === "pending" : note.startsWith(WAITS);

/** @param {Pick<Server, "on" | "note" | "auth">} server @param {string} [checked] the state of the last check */
export function stateText(server, checked = "") {
  if (waits(server, checked)) return WAITS;
  if (!server.on) return server.note || "Off";
  return HEALTH[checked] ?? AUTH[authOf(server, checked)];
}

/** Whether the user must do something. @param {Pick<Server, "on" | "note" | "auth">} server @param {string} [checked] */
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

/** What to try if a server does not connect or waits for the user, or "". The tools give no reason that is sure to have no key in it. @param {Pick<Server, "on" | "note" | "remote" | "target">} server @param {string} tool @param {string} [checked] */
export function advice(server, tool, checked = "") {
  if (waits(server, checked)) return `Start a session of this account in this repository. ${toolName(tool)} asks there if it can use the server.`;
  if (!server.on || checked !== "failed") return "";
  const [program] = server.target.split(" ");
  const first = server.remote ? "The address did not answer, or did not accept the sign-in or the key. See if it is right in the file, and if the service works."
    : `The program did not start, or it stopped. See if ${program === "a" ? "it" : program} is installed, and if the package and the arguments in the file are right.`;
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

/** Whether an address or command seems to have a key in it. The helper has the same rules. @param {string} target */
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

const ADVICE = /^[\w ]+ stopped with an error\. To read it, (?:go to (.+) in a terminal and )?run: (.+)$/; // the helper's own words

/** What to paste in a terminal to read why a tool failed, or "". @param {string} text */
export function commandOf(text) {
  const [, folder, command] = ADVICE.exec(text) ?? [];
  return folder ? `cd ${folder} && ${command}` : command ?? "";
}

/** The text of a check, short and on one line, without a word that seems to have a key in it. The helper gives none, so this is only for an error that nobody expects. @param {string} text */
export function safeText(text) {
  if (commandOf(text)) return text; // a part of a folder can look like a key
  const words = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().split(" "), clean = words.map((word) => hasKey(word) ? "[removed]" : word).join(" ");
  // After an option or a header, the key is the next word.
  if (words.some((word) => /^["']?-/.test(word) && hasKey(word)) || HEADER.test(clean) || hasKey(clean)) return "The text of this check could have a key in it, so the panel does not show it.";
  return clean.length > LONG ? `${clean.slice(0, LONG - 1)}…` : clean;
}

/** What the last check said of a server. @param {Pick<Server, "on" | "note" | "auth">} server @param {string | undefined} state of this check, if it gave one @param {string} error why it failed, or "" */
export function lastText(server, state, error) {
  if (error) return safeText(error);
  return state === undefined ? "The tool gave no result for this name." : safeText(stateText({ ...server, on: true }, state));
}

/** Why the form cannot add this server, and which field is wrong. `text` is "" for no error. @typedef {{ field: "" | "name" | "address", text: string }} FormError */

const SAFE = /^(https:\/\/[^/?#]|http:\/\/(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?([/?#]|$))/i;

/** The helper checks it again. @param {string} name @param {string} target @returns {FormError} */
export function formError(name, target) {
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name)) return { field: "name", text: "Use up to 64 letters, digits, - or _ for the name. Start with a letter or _." };
  /** @param {string} text @returns {FormError} */
  const wrong = (text) => ({ field: "address", text });
  if (!target) return wrong("Give an address or a command.");
  if (hasKey(target)) return wrong("This seems to have a key in it. Add the server without the key, then put the key in its file.");
  if (/^[a-z][\w+.-]*:\/\//i.test(target) && (/\s/.test(target) || !SAFE.test(target))) return wrong("Use an https:// address without a space. Only this computer can have http://.");
  return { field: "", text: "" };
}

/** Codex signs in as soon as it adds an address, which needs a terminal. @param {string} tool @param {string} target */
export const addsInTerminal = (tool, target) => tool === "codex" && /^https?:/i.test(target);

/** What Check does. Antigravity has none. @param {string} tool */
export const checkAbout = (tool) => ({
  claude: "Runs claude mcp list, which connects to the servers and can start them.",
  codex: "Runs codex mcp list, which asks each address about the sign-in. It starts no server, so it does not say if one works.",
  grok: "Runs grok mcp doctor, which connects to the servers and can start them.",
})[tool] ?? "";

// ---- One line for each service -------------------------------------------------

/** The name without where it comes from: claude.ai or a plugin. @param {string} name */
export const shortName = (name) => name.replace(/^claude\.ai /, "").replace(/^plugin:[^:]*:/, "");

/** The parts that two forms of one name share, such as “Google Calendar” and “google-calendar”. @param {string} name */
const plain = (name) => shortName(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * What tells a server from the others on the page of its service, or "": its name if the title does not say it or
 * the account has two, and where it is defined if both have one name.
 * @param {Pick<Group, "name" | "places">} group @param {Place} place
 */
export function ownName({ name, places }, place) {
  const { server } = place, mine = places.filter((other) => other !== place && other.account === place.account);
  const other = plain(server.name) !== plain(name);
  if (mine.some((one) => one.server.name === server.name)) return other ? `${server.name} · ${server.where}` : server.where;
  return mine.length || other ? server.name : "";
}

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

/**
 * The servers of the repository, then each service once, by name. If one account or the repository has two servers of a
 * brand with different names, such as two projects of Supabase, the names tell them apart. No ID has the position of a
 * server, because an open question would then move to another server when a file changes.
 * @param {Connections} found @param {(server: Server) => { key: string, brand: string, title: string }} serviceOf @returns {Group[]}
 */
export function groups({ repo, accounts }, serviceOf) {
  const inFiles = grouped(repo.files.flatMap(({ servers }) => servers), (server) => serviceOf(server).title);
  const shared = repo.files.flatMap((file) => file.servers.map((server) => {
    const id = `repo-${file.path}-${server.name}`, { brand, title } = serviceOf(server);
    const several = new Set(inFiles.get(title)?.map(({ name }) => shortName(name))).size > 1; // also two names that differ only in case
    // Not the account but the tool of the file removes it, for all accounts.
    const places = (server.uses ?? []).map((use) => {
      const why = { ...server.why, ...use.why, remove: /** @type {string | undefined} */ (undefined) };
      return { id: `${id}-${use.account}`, account: use.account, server: { ...server, where: file.file, ...use, why } };
    });
    return { key: id, name: several ? shortName(server.name) : title || shortName(server.name), brand, places, under: file.file, file, server };
  }));
  const all = accounts.flatMap(({ id, servers }) => servers.map((server) => ({ id: `server-${id}-${server.scope}-${server.source}-${server.name}`, account: id, server })));
  /** @param {Place} place */
  const named = ({ server }) => shortName(server.name).toLowerCase();
  const own = [...grouped(all, ({ server }) => serviceOf(server).key)].flatMap(([key, places]) => {
    const { brand, title } = serviceOf(places[0].server);
    const one = [...grouped(places, ({ account }) => account).values()].every((mine) => new Set(mine.map(named)).size === 1);
    if (one) return [{ key, name: title || shortName(places[0].server.name), brand, places, under: "" }];
    return [...grouped(places, named)].map(([name, same]) => ({ key: `${key} ${name}`, name: shortName(same[0].server.name), brand, places: same, under: "" }));
  });
  for (const same of grouped(own, ({ name }) => name.toLowerCase()).values()) {
    if (same.length > 1) for (const group of same) group.under = group.places[0].server.target;
  }
  /** @param {Group[]} list */
  const sorted = (list) => list.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
  const list = [...sorted(shared), ...sorted(own)];
  for (const group of list) for (const place of group.places) place.own = ownName(group, place);
  return list;
}

const TILES = 3; // fewer are shorter as lines of the table

/** A service that only one account has needs no line in the table. @param {Group[]} list @param {Account[]} accounts @returns {{ table: Group[], tiles: { account: Account, list: Group[] }[] }} */
export function split(list, accounts) {
  const single = accounts.length < 2 ? [] : list.filter(({ file, places }) => !file && places.every(({ account }) => account === places[0].account));
  const tiles = accounts.map((account) => ({ account, list: single.filter(({ places }) => places[0].account === account.id) }))
    .filter(({ list }) => list.length >= TILES);
  const shown = new Set(tiles.flatMap(({ list }) => list));
  return { table: list.filter((group) => !shown.has(group)), tiles };
}

/** What one account has of a service. @param {{ server: Pick<Server, "on" | "note" | "auth">, checked?: string }[]} servers @returns {Mark} */
export function markOf(servers) {
  if (servers.some(({ server, checked }) => wantsUser(server, checked))) return "wants";
  const on = servers.filter(({ server, checked }) => runs(server, checked));
  if (!on.length) return servers.length ? "off" : "none";
  return on.every(({ checked }) => checked === "connected") ? "ok" : "on";
}

/**
 * A name for the column of each account, not the same for two accounts of a tool. The logo is enough for a tool with one account.
 * @param {Pick<Account, "id" | "tool">[]} accounts @param {(text: string) => boolean} fits whether the column has room for a text @returns {Map<string, string>}
 */
export function labels(accounts, fits) {
  /** The whole name, or the longest cut that fits. @param {string} name @param {(letters: number) => string} cut */
  const longest = (name, cut) => {
    if (fits(name)) return name;
    let letters = name.length - 1;
    while (letters > 1 && !fits(cut(letters))) letters--;
    return cut(letters);
  };
  /** @type {((name: string) => string)[]} */
  const cuts = [(name) => longest(name, (letters) => `${name.slice(0, letters)}.`), (name) => longest(name, (letters) => `.${name.slice(-letters)}`)];
  return new Map([...grouped(accounts, ({ tool }) => tool).values()].flatMap((mine) => mine.map(({ id }, i) => {
    if (mine.length === 1) return [id, ""];
    const cut = cuts.find((cut) => mine.every((other) => other.id === id || cut(short(other.id)) !== cut(short(id))));
    return [id, cut ? cut(short(id)) : `#${i + 1}`]; // no account has a # in its name
  })));
}

const WHOLE = /^(npx|bunx|pnpx|uvx) \S/; // others, such as pnpm, need a word that the helper leaves out

/** What the form can fill in to add the same service to another account, or null. The panel does not know the parts that it leaves out. @param {Pick<Group, "places">} group */
export function draft({ places }) {
  for (const { server: { name, remote, target } } of places) {
    if (remote ? /…|^an address |^claude\.ai$/.test(target) : !WHOLE.test(target)) continue;
    const address = !remote ? target : `${/^(localhost|127\.|\[)/.test(target) ? "http" : "https"}://${target}`;
    return { name: shortName(name).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[^A-Za-z_]+/, "").slice(0, 64), target: address };
  }
  return null;
}
