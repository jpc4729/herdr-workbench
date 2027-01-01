// The checks of the tools: what they said of each server, by repository and account, until the files change. Only a
// press starts one, because a check connects to the servers.
import { LONG_WAIT, ask } from "../data/connections.js";
import { hostsWithoutLogo } from "../model/brands.js";
import { nameOf, toolOf } from "../../../shared/tools.js";
import { checkAbout, grouped, lastText, serversOf, stateText, wantsUser } from "../model/server.js";
import { markOf } from "../model/services.js";
import { FRESH } from "./reads.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account, Connections, Failure, Group, Place, Server } from "../model/server.js" */
/** @import { Reads } from "./reads.js" */
/** The last check of an account in a repository. `seen` is what the files said then, or "" until the next read. `from` has the version of each server when it began. @typedef {{ busy: boolean, states: Record<string, string>, error: Failure | null, at: number, seen: string, from?: Map<string, string> }} Check */

/** What the files say of each server name of an account. @param {string} id @param {Connections} found */
const versions = (id, found) => new Map([...grouped(serversOf(id, found), ({ name }) => name)].map(([name, same]) => [name, same.map(({ version }) => version).join()]));

/** @param {string} account @param {string} root */
const placeKey = (account, root) => JSON.stringify([account, root]);
/** @param {Server} server */
const serverKey = ({ name, source, scope }) => JSON.stringify([name, source, scope]);
/** Another address or option makes it another server. @param {Server} server */
const madeOf = ({ target, version }) => JSON.stringify([target, version]);

export class Checks {
  /** By repository, then by account. @type {Map<string, Map<string, Check>>} */
  all = new Map();
  /** What the last check of an account in a repository said of each server, and of which one. It stays after a change of the files, and only in memory. @type {Map<string, Map<string, { at: number, text: string, made: string }>>} */
  last = new Map();
  /** The accounts whose check runs or waits. @type {Set<string>} */
  queue = new Set();
  /** When a check asked a website for its icon. @type {Map<string, number>} */
  icons = new Map();

  /** @param {Reads} reads */
  constructor(reads) {
    this.reads = reads;
  }

  // ---- What they said --------------------------------------------------------------

  /** The check of an account in the shown repository. @param {string} account */
  of(account) {
    return this.all.get(this.reads.root)?.get(account);
  }

  /** @param {string} account @param {Check} check */
  set(account, check) {
    const { root } = this.reads, mine = this.all.get(root) ?? new Map();
    this.all.set(root, mine.set(account, check));
  }

  /** @param {Pick<Place, "account" | "server">} place */
  state({ account, server }) {
    return this.of(account)?.states[server.name];
  }

  /** The state of a server in words. @param {Place} place */
  said(place) {
    return stateText(place.server, this.state(place));
  }

  /** Whether the user must do something. @param {Place} place */
  wants(place) {
    return wantsUser(place.server, this.state(place));
  }

  /** What an account has of a service, in one mark. @param {Place[]} places */
  mark(places) {
    return markOf(places.map((place) => ({ server: place.server, checked: this.state(place) })));
  }

  /** The time and the text of the last check of a server. @param {Place} place */
  lastOf({ account, server }) {
    const last = this.last.get(placeKey(account, this.reads.root))?.get(serverKey(server));
    return last?.made === madeOf(server) ? last : undefined;
  }

  /** Whether the tool has a check, and the account a server for it. @param {Account} account */
  can({ tool, servers, error }) {
    return !error && Boolean(checkAbout(tool)) && (servers.length > 0 || Boolean(this.reads.found?.repo.files.length));
  }

  // ---- A check ---------------------------------------------------------------------

  /** The tools work at the same time, but the accounts of one tool one by one, because they can share sign-ins. @param {Account[]} accounts @param {Context} cx */
  start(accounts, cx) {
    const { reads, queue } = this, { folder } = reads, waiting = accounts.filter(({ id }) => !queue.has(id));
    for (const { id } of waiting) queue.add(id);
    for (const mine of grouped(waiting, ({ tool }) => tool).values()) {
      cx.spawn(async (cx) => {
        for (const { id } of mine) {
          if (reads.found && folder === reads.folder && reads.here) await this.run(id, cx);
          queue.delete(id);
        }
      });
    }
  }

  /** It draws when it begins and when it ends, also for the queue. @param {string} id of the account @param {Context} cx */
  async run(id, cx) {
    const { reads } = this, { found, folder } = reads;
    /** What is known stays until the answer. @type {Check} */
    const check = { busy: true, states: this.of(id)?.states ?? {}, error: null, at: Date.now(), seen: "", from: versions(id, found) };
    this.set(id, check);
    this.getIcons(id, found, cx);
    cx.notify();
    try { check.states = (await ask(["check", id, folder], LONG_WAIT)).states; }
    catch (e) { Object.assign(check, { states: {}, error: e }); }
    check.busy = false;
    check.at = Date.now();
    this.last.set(placeKey(id, found.repo.root), new Map(serversOf(id, found).map((server) =>
      [serverKey(server), { at: check.at, made: madeOf(server), text: lastText(server, check.states[server.name], check.error?.message) }])));
    reads.expire();
    cx.notify();
  }

  /** Ask the websites of services without a logo here for their icon. Only a check does this, because the list contacts nobody. @param {string} id @param {Connections} found @param {Context} cx */
  getIcons(id, found, cx) {
    const now = Date.now();
    for (const [host, at] of this.icons) if (now - at > FRESH) this.icons.delete(host);
    const hosts = hostsWithoutLogo(serversOf(id, found)).filter((host) => !this.icons.has(host));
    if (!hosts.length) return;
    for (const host of hosts) this.icons.set(host, now);
    cx.spawn(async () => {
      try { await ask(["icons", ...hosts], LONG_WAIT); }
      catch { return; } // The rows keep the plug.
      this.reads.expire();
    });
  }

  // ---- When they are old -----------------------------------------------------------

  /** Forget a check that is old, or from before a change of the files. @param {Connections} found @param {number} began when the read of it began @returns {boolean} whether a check went away */
  keep(found, began) {
    let gone = false;
    /** @param {Map<string, Check>} mine @param {string} id */
    const drop = (mine, id) => { gone = mine.delete(id) || gone; };
    // Those of other repositories too, so that they do not add up.
    for (const [root, mine] of this.all) {
      for (const [id, { busy, at }] of mine) if (!busy && Date.now() - at > FRESH) drop(mine, id);
      if (!mine.size) this.all.delete(root);
    }
    for (const { id, servers } of found.accounts) {
      const check = this.of(id);
      if (!check || check.busy || began < check.at) continue; // a check can change the saved sign-in
      const uses = found.repo.files.flatMap((file) => file.servers.map((server) => [file.path, server.name, server.version, server.uses?.find(({ account }) => account === id)]));
      const now = JSON.stringify([servers, uses], (name, value) => name === "icon" || name === "link" ? undefined : value); // these can change with no change of the server
      check.seen ||= now;
      if (check.seen !== now) drop(this.all.get(this.reads.root), id);
      else if (check.from) {
        // The user can edit a file while the check runs.
        const after = versions(id, found);
        for (const name of Object.keys(check.states)) if (check.from.get(name) !== after.get(name)) delete check.states[name];
        check.from = undefined;
      }
    }
    return gone;
  }

  /**
   * Forget the checks of an account from before a change, also in other repositories, because a sign-in counts in each.
   * The accounts of Codex share a sign-in with the same name and address, so of the others only this server is not known.
   * @param {string} account @param {string} name of the server
   */
  forget(account, name) {
    /** @param {string} id */
    const link = (id) => this.reads.accounts.find((one) => one.id === id)?.servers.find((server) => server.name === name)?.link;
    const mine = link(account);
    for (const checks of this.all.values()) for (const [other, check] of checks) {
      const its = link(other), shares = toolOf(account) === "codex" && toolOf(other) === "codex" && (mine === undefined || its === undefined || mine === its);
      if (other === account || shares && check.busy) checks.delete(other);
      else if (shares) delete check.states[name];
    }
  }

  // ---- For the views ---------------------------------------------------------------

  /** What an account has of a service. @param {Place} place */
  line(place) {
    return `${[nameOf(place.account), place.own].filter(Boolean).join(", ")}: ${this.said(place)}`;
  }

  /** What a screen reader and the tooltip say of a service. @param {Group} group */
  about(group) {
    const { name, file, under, places } = group, title = file ? `${name}, in ${file.file}` : under ? `${name}, ${under}` : name;
    return [title, ...places.length ? places.map((place) => this.line(place)) : ["No account loads it"]];
  }
}
