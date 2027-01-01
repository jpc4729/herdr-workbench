// Which accounts are logged in, as their tools say, and the login that the dialog starts in a terminal.
import { appHome, run } from "herdr";
import { workbenchRoot } from "../../../shared/paths.js";
import { accountsArgv } from "../../../shared/sessions/profiles.js";
import { readLogin } from "../data/accounts.js";
import { connecting, loginArgs, loginTitle, terminal } from "../model/logins.js";
import { keyOf } from "../model/rows.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { LoginTarget } from "../model/logins.js" */
/** @import { CursorRow, LoginStatus } from "../model/rows.js" */
/** @import { Accounts } from "./accounts.js" */

const CONNECTING = "workbench-accounts.connecting";
/** The tools that can check a login at the same time. */
const MOST = 4;

/** Runs an action of accounts.py in a new space, which opens the dialog again after a success. @param {string} name @param {string[]} args */
export const inTerminal = (name, ...args) => run("space.new", terminal(name, accountsArgv(...args), workbenchRoot(appHome()), appHome()));

export class Logins {
  /** The last check of each account, with the try of its usage that it is about. @type {Map<string, {tried: number | null, status: LoginStatus}>} */
  checks = new Map();
  /** The accounts whose tools check now. @type {Set<string>} */
  active = new Set();
  /** The account of a login that the dialog started. @type {string | null} */
  connecting = null;
  /** The account that was just connected. @type {string | null} */
  connected = null;

  /** @param {Accounts} accounts @param {() => boolean} paused whether no tool may start now */
  constructor(accounts, paused) {
    this.accounts = accounts;
    this.paused = paused;
  }

  /** @param {CursorRow} a @returns {LoginStatus} */
  of(a) {
    const check = this.checks.get(keyOf(a));
    return check && check.tried === a.tried ? check.status : null;
  }

  /** @param {Account} a */
  result(a) {
    return keyOf(a) === this.connected ? "connected" : this.of(a);
  }

  /** Finds the account of the login that opened this dialog again. An old one goes. */
  findConnecting() {
    const kept = localStorage.getItem(CONNECTING), a = connecting(kept, this.accounts.list, Date.now() / 1000);
    this.connecting = a ? keyOf(a) : null;
    if (kept && !a) localStorage.removeItem(CONNECTING);
  }

  /** @param {LoginTarget} a */
  start(a) {
    if (a.id) localStorage.setItem(CONNECTING, JSON.stringify({ tool: a.tool, id: a.id, at: Date.now() / 1000 }));
    inTerminal(loginTitle(a), ...loginArgs(a));
  }

  /** The dialog has just added this account with its login. @param {string} id */
  added(id) {
    this.connected = id;
  }

  /** @param {Account} a */
  wanted(a) {
    const key = keyOf(a), mine = key === this.connecting, last = this.checks.get(key);
    if (a.status || a.state === "out" || a.state === "unreadable" || this.active.has(key)) return false;
    if (last && (mine || last.tried === a.tried)) return false;
    return mine || this.accounts.refreshState(a, Date.now() / 1000) === "failed";
  }

  /** Asks the tool of each account whose last try failed, and of the one that logs in, once each. @param {Context} cx */
  check(cx) {
    const { accounts: { list }, active } = this;
    // During a removal, a tool that starts would have the account open.
    if (!list || this.paused()) return;
    for (const a of list.filter((a) => this.wanted(a)).slice(0, MOST - active.size)) {
      active.add(keyOf(a));
      cx.spawn(async (cx) => {
        try { await this.ask(a, cx); }
        finally {
          active.delete(keyOf(a));
          this.check(cx); // the next one
        }
      });
    }
  }

  /** @param {Account} a @param {Context} cx */
  async ask(a, cx) {
    const key = keyOf(a), check = { tried: a.tried, status: /** @type {LoginStatus} */ (null) };
    this.checks.set(key, check);
    check.status = await readLogin(a.id);
    if (key === this.connecting) {
      this.connecting = null;
      if (check.status === "ok") {
        this.connected = key;
        localStorage.removeItem(CONNECTING);
      }
    }
    cx.notify();
  }
}
