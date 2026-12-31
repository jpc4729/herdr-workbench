// The checks of the tools: what they said of each server, by repository and account, until the files change. Only a
// press starts one, because a check connects to the servers.
import { errorMessage } from "../../../shared/errors.js";
import { hostsWithoutLogo } from "../brands.js";
import { checkAbout, grouped, lastText, markOf, safeText, serversOf, stateText, toolOf, wantsUser, who } from "../model.js";
import { FRESH, ask } from "./reads.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account, Connections, Group, Place, Server } from "../model.js" */
/** @import { Reads } from "./reads.js" */
/** The last check of an account in a repository. `seen` is what the files said then, or "" until the next read. `from` has the version of each server when it began. @typedef {{ busy: boolean, states: Record<string, string>, error: string, at: number, seen: string, from?: Map<string, string> }} Check */

export const LONG_WAIT = 200_000; // the helper stops a tool after 90 seconds, and reads the files around it

/** What the files say of each server name of an account. @param {string} id @param {Connections} found */
const versions = (id, found) => new Map([...grouped(serversOf(id, found), ({ name }) => name)].map(([name, same]) => [name, same.map(({ version }) => version).join()]));

/** Another address or option makes it another server. @param {string} account @param {string} root @param {Server} server */
const lastKey = (account, root, { name, source, scope, target, version }) => JSON.stringify([account, root, name, source, scope, target, version]);

export class Checks {
  /** By repository, then by account. @type {Map<string, Map<string, Check>>} */
  all = new Map();
  /** What the last check said of each server. It stays after a change of the files, and only in memory. @type {Map<string, { at: number, text: string }>} */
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
    return this.last.get(lastKey(account, this.reads.root, server));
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
          if (!reads.closed && reads.found && folder === reads.folder) await this.run(id, cx);
          queue.delete(id);
        }
        if (!reads.closed) cx.notify();
      });
    }
    cx.notify();
  }

  /** @param {string} id of the account @param {Context} cx */
  async run(id, cx) {
    const { reads } = this, { found, folder } = reads;
    /** What is known stays until the answer. @type {Check} */
    const check = { busy: true, states: this.of(id)?.states ?? {}, error: "", at: Date.now(), seen: "", from: versions(id, found) };
    this.set(id, check);
    this.getIcons(id, found, cx);
    cx.notify();
    try { check.states = await ask(["check", id, folder], LONG_WAIT); }
    catch (e) { Object.assign(check, { states: {}, error: safeText(errorMessage(e)) }); }
    check.busy = false;
    check.at = Date.now();
    for (const server of serversOf(id, found)) this.last.set(lastKey(id, found.repo.root, server), { at: check.at, text: lastText(server, check.states[server.name], check.error) });
    reads.expire();
    if (!reads.closed) cx.notify();
  }

  /** Ask the websites of services without a logo here for their icon. Only a check does this, because the list contacts nobody. @param {string} id @param {Connections} found @param {Context} cx */
  getIcons(id, found, cx) {
    const now = Date.now(), hosts = hostsWithoutLogo(serversOf(id, found)).filter((host) => now - (this.icons.get(host) ?? 0) > FRESH);
    if (!hosts.length) return;
    for (const host of hosts) this.icons.set(host, now);
    cx.spawn(async (cx) => {
      try { await ask(["icons", ...hosts], LONG_WAIT); }
      catch { return; } // The rows keep the plug.
      this.reads.expire();
      if (!this.reads.closed) cx.notify();
    });
  }

  // ---- When they are old -----------------------------------------------------------

  /** Forget a check that is old, or from before a change of the files. @param {Connections} found @param {number} began when the read of it began */
  keep(found, began) {
    // Those of other repositories too, so that they do not add up.
    for (const mine of this.all.values()) for (const [id, { busy, at }] of mine) if (!busy && Date.now() - at > FRESH) mine.delete(id);
    for (const { id, servers } of found.accounts) {
      const check = this.of(id);
      if (!check || check.busy || began < check.at) continue; // a check can change the saved sign-in
      const uses = found.repo.files.flatMap((file) => file.servers.map((server) => [file.path, server.name, server.version, server.uses?.find(({ account }) => account === id)]));
      const now = JSON.stringify([servers, uses], (name, value) => name === "icon" || name === "link" ? undefined : value); // these can change with no change of the server
      check.seen ||= now;
      if (check.seen !== now) this.all.get(this.reads.root)?.delete(id);
      else if (check.from) {
        // The user can edit a file while the check runs.
        const after = versions(id, found);
        for (const name of Object.keys(check.states)) if (check.from.get(name) !== after.get(name)) delete check.states[name];
        check.from = undefined;
      }
    }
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
    return `${[who(place.account), place.own].filter(Boolean).join(", ")}: ${this.said(place)}`;
  }

  /** What a screen reader and the tooltip say of a service. @param {Group} group */
  about(group) {
    const { name, file, under, places } = group, title = file ? `${name}, in ${file.file}` : under ? `${name}, ${under}` : name;
    return [title, ...places.length ? places.map((place) => this.line(place)) : ["No account loads it"]];
  }
}
