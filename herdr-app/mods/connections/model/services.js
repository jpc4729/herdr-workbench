// The list of the panel: one line for each service, and the marks and the columns of the accounts.
import { serviceOf, shortName } from "./brands.js";
import { nameOf } from "../../../shared/tools.js";
import { grouped, runs, short, wantsUser } from "./server.js";

/** @import { Account, Connections, Group, Mark, Place, Server } from "./server.js" */

/** The parts that two forms of one name share, such as “Google Calendar” and “google-calendar”. @param {string} name */
const plain = (name) => shortName(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * What tells a server from the others on the page of its service, or "": its name if the title does not say it or
 * the account has two, and where it is defined if both have one name.
 * @param {Pick<Group, "name" | "places">} group @param {Place} place
 */
function ownName({ name, places }, place) {
  const { server } = place, mine = places.filter((other) => other !== place && other.account === place.account);
  const other = plain(server.name) !== plain(name);
  if (mine.some((one) => one.server.name === server.name)) return other ? `${server.name} · ${server.where}` : server.where;
  return mine.length || other ? server.name : "";
}

/**
 * The servers of the repository, then each service once, by name. If one account or the repository has two servers of a
 * brand with different names, such as two projects of Supabase, the names tell them apart. No ID has the position of a
 * server, because an open question would then move to another server when a file changes.
 * @param {Connections} found @returns {Group[]}
 */
export function groups({ repo, accounts }) {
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
  for (const group of list) {
    const { name, file, places } = group;
    for (const place of places) place.own = ownName(group, place);
    group.words = [name, file?.file, ...places.flatMap(({ account, server }) => [account, nameOf(account), server.name, server.target, server.where, server.shown, server.note])].filter(Boolean).join("\n");
  }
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

/** What one account has of a service. @param {{ server: Pick<Server, "on" | "waits" | "auth">, checked?: string }[]} servers @returns {Mark} */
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

/** What the form can fill in to add the same service to another account, or null. @param {Pick<Group, "places">} group */
export function draft({ places }) {
  const server = places.find(({ server }) => server.copyable)?.server;
  if (!server) return null;
  const { name, remote, target } = server, scheme = !remote ? "" : /^(localhost|127\.|\[)/.test(target) ? "http://" : "https://";
  return { name: shortName(name).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[^A-Za-z_]+/, "").slice(0, 64), target: scheme + target };
}
