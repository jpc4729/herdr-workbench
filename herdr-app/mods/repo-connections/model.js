// What the Connections panel says and offers, without the native parts. workbench-mcp.py finds the data.

/** What the tool saved about the sign-in. `none` is a local program and `key` a header or variable of the file. @typedef {"none" | "key" | "saved" | "needed" | "unknown"} Auth */
/** Why an action is not possible. An action without a reason is possible. @typedef {Partial<Record<"remove" | "switch" | "login" | "logout", string>>} Why */
/** How one account loads a server of the repository. @typedef {{ account: string, on: boolean, note: string, auth: Auth, shared?: boolean, why: Why }} Use */
/**
 * `managed` is the chezmoi source, if it has one. `shared` is a sign-in that all accounts of the tool use.
 * Only a server of the repository has `uses`. `icon` is a saved picture of its website, in the app home, and
 * `site` the website of a connector that has no logo here. `link` is a number that is the same only for the same whole address.
 * @typedef {{ name: string, remote: boolean, target: string, icon?: string, site?: string, source: string, shown: string, where: string, managed: string, link: number, on: boolean, note: string, scope: string, auth: Auth, shared?: boolean, why: Why, uses?: Use[] }} Server
 */
/** `add` says why nothing can be added to the file, or is "". @typedef {{ id: string, tool: string, name: string, folder: string, shown: string, servers: Server[], error: string, add: string }} Account */
/** @typedef {{ file: string, path: string, tool: string, servers: Server[], error: string }} RepoFile */
/** @typedef {{ id: string, name: string, project: string, source: string, shown: string, note: string }} Service */
/** @typedef {{ repo: { root: string, shown: string, git: boolean, files: RepoFile[], services: Service[] }, accounts: Account[] }} Connections */
/** A server as one account has it, and the ID of its row. `own` is what `ownName` says. @typedef {{ id: string, account: string, server: Server, own?: string }} Place */
/** One line of the list: a service with the accounts that have it, or a server in a file of the repository. `under` tells it from another line with the same name. @typedef {{ key: string, name: string, brand: string, places: Place[], under: string, file?: RepoFile, server?: Server }} Group */
/** What a cell of the table says. `ok` is a check that connected. @typedef {"none" | "off" | "on" | "ok" | "wants"} Mark */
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

/** Whether sessions load the server, as far as the files and the last check say. @param {Pick<Server, "on">} server @param {string} [checked] */
export const runs = ({ on }, checked = "") => on && !["off", "rejected", "pending"].includes(checked);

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
  if (scope === "project") return `Remove ${name} from ${shown}? This changes the file for each account and person that uses it.`;
  return `Remove ${name} from ${account}, ${scope === "local" ? "only for this repository" : "for all repositories"}?`;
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

const LONG = 200;
const HEADER = /\b(bearer|basic)\s+\S|\bauthorization\b|(password|secret|token|key)["']?\s*[:=]/i;

/** The text of a check, short and on one line, without a word that seems to have a key in it. The helper gives none, so this is only for an error that nobody expects. @param {string} text */
export function safeText(text) {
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

/** @param {Pick<Account, "id" | "tool" | "name">} account */
export const accountName = ({ id, tool, name }) => `${name} · ${id.slice(tool.length + 1)}`;

/** @template T @param {T[]} list @param {(item: T) => string} keyOf */
function grouped(list, keyOf) {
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
  const inFiles = grouped(repo.files.flatMap(({ servers }) => servers), (server) => serviceOf(server).title); // also two names that differ only in case
  const shared = repo.files.flatMap((file) => file.servers.map((server) => {
    const id = `repo-${file.path}-${server.name}`, { brand, title } = serviceOf(server), several = new Set(inFiles.get(title)?.map(({ name }) => shortName(name))).size > 1;
    // Not the account but the tool of the file removes it, for all accounts.
    const places = (server.uses ?? []).map((use) => ({ id: `${id}-${use.account}`, account: use.account, server: { ...server, where: file.file, ...use, why: { ...server.why, ...use.why, remove: /** @type {string | undefined} */ (undefined) } } }));
    return { key: id, name: several ? shortName(server.name) : title || shortName(server.name), brand, places, under: file.file, file, server };
  }));
  const all = accounts.flatMap(({ id, servers }) => servers.map((server) => ({ id: `server-${id}-${server.scope}-${server.source}-${server.name}`, account: id, server })));
  /** @param {Place} place */
  const named = ({ server }) => shortName(server.name).toLowerCase();
  const own = [...grouped(all, ({ server }) => serviceOf(server).key)].flatMap(([key, places]) => {
    const { brand, title } = serviceOf(places[0].server);
    if ([...grouped(places, ({ account }) => account).values()].every((mine) => new Set(mine.map(named)).size === 1)) return [{ key, name: title || shortName(places[0].server.name), brand, places, under: "" }];
    return [...grouped(places, named)].map(([name, same]) => ({ key: `${key} ${name}`, name: shortName(same[0].server.name), brand, places: same, under: "" }));
  });
  for (const same of grouped(own, ({ name }) => name.toLowerCase()).values()) if (same.length > 1) for (const group of same) group.under = group.places[0].server.target;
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
  const tiles = accounts.map((account) => ({ account, list: single.filter(({ places }) => places[0].account === account.id) })).filter(({ list }) => list.length >= TILES);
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

/** A name for the narrow column of each account, not the same for two accounts of a tool. @param {Pick<Account, "id" | "tool">[]} accounts @returns {Map<string, string>} */
export function labels(accounts) {
  const named = accounts.map(({ id, tool }) => ({ id, tool, name: id.slice(tool.length + 1) }));
  /** @type {((name: string) => string)[]} */
  const short = [(name) => name.length < 5 ? name : `${name.slice(0, 3)}.`, (name) => `.${name.slice(-3)}`];
  return new Map(named.map(({ id, tool, name }) => {
    const mine = named.filter((other) => other.tool === tool);
    const cut = short.find((cut) => mine.every((other) => other.id === id || cut(other.name) !== cut(name)));
    return [id, cut ? cut(name) : `${mine.findIndex((other) => other.id === id) + 1}`];
  }));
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
