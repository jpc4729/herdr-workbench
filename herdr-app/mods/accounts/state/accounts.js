// The accounts of the dialog and their usage: what the last read gave, and the refresh that runs.
import { knownAgents } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { listAccounts } from "../data/accounts.js";
import { installedTools, keyOf, sections } from "../model/rows.js";
import { ageState, due } from "../model/usage.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { KnownAgent } from "../../../shared/tools.js" */

/** @returns {Promise<{list: Account[] | null, failed: string}>} */
async function readList() {
  try { return { list: await listAccounts(), failed: "" }; }
  catch (e) { return { list: null, failed: errorText(e) }; }
}

export class Accounts {
  /** Null until the first answer, and after a failed read, because an old list can have a removed account. @type {Account[] | null} */
  list = null;
  /** Why the last read failed. */
  failed = "";
  /** The tools that Herdr reports installed, once it answers. @type {Set<string> | null} */
  installed = null;
  /** @type {KnownAgent[]} */
  agents = [];
  /** The keys of the accounts that a refresh asks now. @type {Set<string> | null} */
  refreshing = null;
  /** Those of the refresh that ended last. @type {Set<string>} */
  refreshed = new Set();
  /** Why the last refresh failed, and for which accounts. @type {{keys: Set<string>, reason: string} | null} */
  refreshError = null;
  /** The last read that began, which is no refresh. */
  last = Promise.resolve();
  /** Ends with the last refresh. @type {Promise<void>} */
  probed = Promise.resolve();

  /** @param {() => void} changed the rows can have another order now */
  constructor(changed) {
    this.changed = changed;
  }

  /** @param {Context} cx */
  async findTools(cx) {
    try { this.agents = await knownAgents(); }
    catch { this.agents = []; }
    this.installed = installedTools(this.agents);
    this.changed();
    cx.notify();
  }

  /** Ends with the list of the last call, because an account can change between two. @param {Context} cx @returns {Promise<void>} */
  load(cx) {
    this.failed = "";
    cx.notify();
    /** @type {Promise<void>} */
    const read = readList().then((answer) => {
      if (this.last !== read) return this.last;
      Object.assign(this, answer);
      this.changed();
      cx.notify();
    });
    return this.last = read;
  }

  get loading() {
    return !this.list && !this.failed;
  }

  sections() {
    return this.list ? sections(this.list, this.installed) : [];
  }

  /** Asks the tools of the accounts whose usage is old, one refresh at a time. @param {Context} cx @param {(cx: Context) => void} ended */
  refresh(cx, ended) {
    const { last } = this, now = Date.now() / 1000, keys = new Set(this.list?.filter((a) => due(a, now)).map(keyOf));
    if (this.refreshing || !keys.size) return;
    this.refreshing = keys;
    this.refreshError = null;
    cx.notify();
    this.probed = new Promise((done) => cx.spawn(async (cx) => {
      try {
        const list = await listAccounts(true);
        if (this.last !== last) await this.load(cx); // this answer can have an account that is gone, or miss a new one
        else [this.list, this.last] = [list, Promise.resolve()]; // an earlier read that still runs is older
      } catch (e) { this.refreshError = { keys, reason: errorText(e) }; }
      this.refreshing = null;
      this.refreshed = keys;
      this.changed();
      done();
      cx.notify();
      ended(cx);
    }));
  }

  /** Ends when no refresh asks the tool of the account. @param {Account} a */
  probeOf(a) {
    return this.refreshing?.has(keyOf(a)) ? this.probed : Promise.resolve();
  }

  /** @param {Account} a @param {number} now in seconds */
  refreshState(a, now) {
    const key = keyOf(a);
    if (this.refreshing?.has(key)) return "refreshing";
    return this.failReason(a) ? "failed" : ageState(a, now, this.refreshed.has(key));
  }

  /** @param {Account} a */
  failReason(a) {
    return this.refreshError?.keys.has(keyOf(a)) ? this.refreshError.reason : undefined;
  }
}
