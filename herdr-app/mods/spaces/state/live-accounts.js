// The account of each live session on this computer, from the record that Workbench keeps of what it starts.
import { checking } from "herdr";
import { toolOf } from "../../../shared/tools.js";
import { accountsOf } from "../data/sessions.js";

/** @import { Context } from "gpui-kit" */
/** @import { Terminal } from "../model/sidebar.js" */
/** @typedef {{pid: number, account: string | null, seen: string}} Known */

/** @param {Terminal} t */
const keyOf = (t) => `${t.address} ${t.foreground?.pid}`;

export class LiveAccounts {
  /** Each terminal with its process, so a new process in it is asked again. @type {Map<string, Known>} */
  known = new Map();
  /** @type {Terminal[]} */
  terminals = [];
  asking = false;

  // Asks for each new process. The record can come after the row, so one without it is asked again when
  // its program or state changes. One helper runs at a time, for all of them.
  /** @param {Terminal[]} terminals @param {Context | import("gpui-kit").AsyncContext} cx */
  refresh(terminals, cx) {
    if (checking()) return;
    this.terminals = terminals;
    /** @type {Map<string, Known>} */
    const live = new Map();
    /** @type {Known[]} */
    const due = [];
    for (const t of terminals) {
      const pid = t.foreground?.pid;
      if (t.machine || t.state !== "live" || t.program?.shell || !Number.isSafeInteger(pid) || pid <= 0) continue;
      const seen = [t.program?.key, t.status, t.report?.state].join(" ");
      const last = this.known.get(keyOf(t)) ?? { pid, account: null, seen: null };
      live.set(keyOf(t), last);
      if (!last.account && last.seen !== seen && !this.asking) due.push(Object.assign(last, { seen }));
    }
    this.known = live;
    if (!due.length) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const records = await accountsOf(due.map(({ pid }) => pid));
        for (const x of due) {
          x.account = records[x.pid]?.account ?? null;
          changed ||= Boolean(x.account);
        }
      } catch {
        // The rows stay without an account, and the next change asks again.
      } finally {
        this.asking = false;
      }
      if (changed) cx.notify();
      this.refresh(this.terminals, cx);
    });
  }

  // Gives the account of a terminal, or null when its tool has only one. `accounts` can start a session.
  /** @param {string[]} accounts @returns {(t: Terminal | undefined) => string | null} */
  names(accounts) {
    const ids = new Set(accounts);
    for (const { account } of this.known.values()) if (account) ids.add(account);
    const tools = [...ids].map(toolOf);
    return (t) => {
      const id = t && this.known.get(keyOf(t))?.account;
      return id && tools.filter((tool) => tool === toolOf(id)).length > 1 ? id : null;
    };
  }
}
