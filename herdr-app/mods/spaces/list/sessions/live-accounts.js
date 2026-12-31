// The account of each live session on this computer, from the record that Workbench keeps of what it starts.
import { appHome, checking, exec } from "herdr";
import { helperPath } from "../../../../shared/paths.js";

/** @import { Context } from "gpui-kit" */
/** @import { Terminal } from "../model.js" */
/** @typedef {{pid: number, account: string | null, seen: string}} Known */

/** @param {Terminal} t */
const keyOf = (t) => `${t.address} ${t.foreground?.pid}`;
/** @param {string} id */
const toolOf = (id) => id.split("-")[0];

export class LiveAccounts {
  constructor() {
    /** @type {Map<string, Known>} */
    this.known = new Map(); // each terminal with its process, so a new process in it is asked again
    /** @type {Terminal[]} */
    this.terminals = [];
    this.asking = false;
  }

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
      const seen = JSON.stringify([t.program?.key, t.status, t.report?.state]);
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
        const r = await exec("python3", ["-I", helperPath(appHome(), "sources"), "accounts", ...new Set(due.map(({ pid }) => String(pid)))]);
        /** @type {Record<string, {account: string}>} */
        const records = r.code === 0 ? JSON.parse(r.stdout) : {};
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

  // Gives the account of a terminal, or null when its tool has only one. `tsv` is workbench's list of profiles.
  /** @param {string} [tsv] @returns {(t: Terminal | undefined) => string | null} */
  names(tsv) {
    const ids = new Set((tsv ?? "").split("\n").map((line) => line.split("\t")[0]).filter(Boolean));
    for (const { account } of this.known.values()) if (account) ids.add(account);
    const tools = [...ids].map(toolOf);
    return (t) => {
      const id = t && this.known.get(keyOf(t))?.account;
      return id && tools.filter((tool) => tool === toolOf(id)).length > 1 ? id : null;
    };
  }
}
