// The numbers of Overview, Usage and Work: what workbench-insights.py saved, the account limits
// that workbench saved, and the sessions of the search index. Nothing here draws.
import { appHome, exec } from "herdr";
import { helperPath, workbenchPath } from "../../shared/paths.js";
import { DAY, accounts, resetText } from "../../shared/accounts.js";
import { request } from "../../shared/sessions/search.js";
import { ago, day } from "../../shared/time.js";
import { accountName, toolName } from "../../shared/tools.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "./metrics.js" */
/** @typedef {{requests: number, input: number, cache_read: number, cache_write: number, output: number}} Tokens */
/** @typedef {Tokens & {calls: number, failed: number, sessions: number, turns: number, interruptions: number, compactions: number, corrections: number, features: number, fixed: number}} Numbers */
/** @typedef {Numbers & {name: string, previous: Numbers}} Row */
/** @typedef {{from: string, to: string, days: number}} Period */
/** @typedef {"failed" | "interruptions" | "compactions" | "corrections"} Reason */
/** @typedef {{tool: string, profile: string, id: string, project: string, title: string | null, last: string, reasons: {kind: Reason, count: number}[]}} Session */
/** @typedef {{version: number, refreshed: number | null, unread: number, first_day: string | null, period: Period, previous: Period, projects: string[], folders?: Record<string, string[]>, total: Numbers, previous_total: Numbers, days: (Numbers & {day: string})[], by: Record<"tool" | "project" | "model" | "effort" | "role", Row[]>, sessions: Session[]}} Report */
/** `project` is a name in the totals. `folder` is one of the prompt index, on `machine`.
 * @typedef {{days: number, tool: string, project: string, folder: string, machine: string}} Filter */
/** `runsOut` is for a limit with nothing left before its reset. `outlook` says that or how much is left, and `notes` are the other facts.
 * @typedef {{name: string, window: string, used: number, even: number | null, runsOut: boolean, outlook: string, notes: string[]}} Limit */

const SAVED = ["claude", "codex"];
/** The tools whose usage is saved, in words. */
export const SAVED_TOOLS = SAVED.map(toolName).join(" and ");
const REFRESH_LIMIT = 600_000;

/** @param {Tokens} n */
export const input = (n) => n.input + n.cache_read + n.cache_write;
/** @param {Tokens} n */
export const tokens = (n) => input(n) + n.output;

/** A count in at most four characters and a unit, such as 1.24B. @param {number} n */
export function compact(n) {
  let unit = 0;
  while (unit < 4 && Number(n.toPrecision(3)) >= 1000) {
    n /= 1000;
    unit++;
  }
  return Number(n.toPrecision(3)) + ["", "K", "M", "B", "T"][unit];
}

/** @param {number} part @param {number} all */
export function percent(part, all) {
  const value = all ? part * 100 / all : 0;
  return (value > 0 && value < 1 ? "<1" : Math.round(value)) + "%";
}

/** @param {number} now @param {number} before */
export function change(now, before) {
  if (!before) return now ? "New" : "–";
  if (now >= before * 10) return Math.round(now / before) + "×";
  const value = Math.round((now - before) * 100 / before);
  return value ? (value > 0 ? "+" : "−") + Math.abs(value) + "%" : "Same";
}

/** A day of a report, such as "2026-12-25", as "25 Dec". @param {string} date */
export const dayLabel = (date) => day(Date.parse(date + "T12:00"), Date.now());

/** An error whose text is for the user. */
class Problem extends Error {}

/** @param {unknown} error */
const reason = (error) => error instanceof Problem ? error.message : "The Insights helper cannot run.";

/** @param {string} text */
const sentence = (text) => text && text[0].toUpperCase() + text.slice(1).replace(/\.?$/, ".");

/** @param {string[]} args @param {number} [timeout] */
async function helper(args, timeout) {
  const r = await exec("python3", ["-I", helperPath(appHome(), "insights"), ...args], { timeout });
  if (r.code !== 0) throw new Problem(r.stderr.trim().split("\n").pop() || "The Insights helper failed.");
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Problem("The Insights helper gave no numbers.");
  }
}

/** @param {string[]} args @returns {Promise<Report>} */
async function readReport(args) {
  const data = await helper(["report", ...args]);
  if (data?.version !== 1) throw new Problem("Insights and its helper have different versions. Update both with the Workbench installer.");
  return data;
}

export class Usage {
  /** @type {Filter} */
  filter = { days: 30, tool: "", project: "", folder: "", machine: "" };
  /** The numbers of `filter`, or null until they are read. @type {Report | null} */
  report = null;
  /** Facts that no filter changes, from the last report. @type {Pick<Report, "projects" | "folders" | "first_day" | "refreshed">} */
  known = { projects: [], folders: {}, first_day: null, refreshed: null };
  /** The project of a chosen folder. The totals have no single folders. */
  name = "";
  /** Why the totals cannot answer `filter`. */
  gap = "";
  error = "";
  refreshError = "";
  loading = false;
  refreshing = false;
  closed = false;
  /** @type {symbol} */
  request = null;
  /** @type {(cx: Context) => void} */
  onLoad;

  /** Show the saved numbers, then refresh them once. @param {Context} cx */
  open(cx) {
    cx.spawn(async (cx) => {
      await this.read(cx);
      this.refresh(cx);
    });
  }

  close() {
    this.closed = true;
    this.request = null;
  }

  /** @param {Context} cx @param {Filter} filter */
  show(cx, filter) {
    if (JSON.stringify(filter) === JSON.stringify(this.filter)) return;
    this.filter = filter;
    this.report = null;
    this.gap = "";
    cx.spawn((cx) => this.read(cx));
  }

  /** @param {Context} cx */
  async read(cx) {
    if (this.closed) return;
    const request = this.request = Symbol();
    const { tool, folder, machine } = this.filter;
    this.loading = true;
    this.error = "";
    try {
      let report = null, gap = "", project = "";
      if (tool && !SAVED.includes(tool)) gap = `Usage is saved for ${SAVED_TOOLS} only.`;
      else if (machine) gap = `This project is on ${machine}. Usage is saved for this Mac only.`;
      else {
        report = await this.query(this.filter.project);
        if (this.request !== request) return;
        const { projects, folders = {}, first_day, refreshed } = report;
        this.known = { projects, folders, first_day, refreshed };
        if (folder) {
          project = Object.keys(folders).find((name) => folders[name].includes(folder)) ?? "";
          if (project) report = await this.query(project);
          else {
            report = null;
            gap = "No usage is saved for this folder in this period.";
          }
        }
      }
      if (this.request !== request) return;
      this.report = report;
      this.gap = gap;
      this.name = project;
    } catch (error) {
      if (this.request !== request) return;
      this.error = reason(error);
    }
    this.loading = false;
    this.onLoad?.(cx);
    cx.notify();
  }

  /** @param {string} project */
  async query(project) {
    const { days, tool } = this.filter;
    let period = ["--days", String(days)];
    if (!days) {
      // The helper has no period for all dates. Its time zone can have another day than this Mac.
      const { first_day: first, period: { to: last } } = await readReport(["--days", "1"]);
      period = ["--from", first && first < last ? first : last, "--to", last];
    }
    // A project name can start with a dash.
    return readReport([...period, ...(tool ? ["--tool", tool] : []), ...(project ? ["--project=" + project] : [])]);
  }

  /** @param {Context} cx */
  refresh(cx) {
    if (this.refreshing || this.closed) return;
    this.refreshing = true;
    this.refreshError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await helper(["refresh"], REFRESH_LIMIT);
        await this.read(cx);
      } catch (error) {
        this.refreshError = reason(error);
      }
      this.refreshing = false;
      if (!this.closed) cx.notify();
    });
  }
}

/** One window of an account: its use, where even use would be, and what happens next.
 * @param {string} name @param {string} window @param {number} length @param {{used: number | null, resets: number | null}} usage @param {number | null} saved @param {number} now
 * @returns {Limit | null} */
function limit(name, window, length, { used, resets }, saved, now) {
  if (used == null) return null;
  /** @param {number} time */
  const passed = (time) => Math.min(1, Math.max(0, 1 - (resets - time) / length));
  const notes = [];
  let even = null, runsOut = false, outlook = "";
  if (resets == null) notes.push("Reset time not known");
  else if (resets <= now) notes.push("Reset since the last check");
  else {
    even = passed(now) * 100;
    // The percent is from the last check, so compare it with the time of that check.
    const checked = Math.min(now, saved ?? now), then = passed(checked);
    const end = used > 0 ? checked + (100 - used) * then * length / used : Infinity;
    // The first part of a window says little about the rest.
    runsOut = used >= 100 || then >= 0.1 && end < resets;
    if (used >= 100) outlook = "Nothing left";
    else if (runsOut) outlook = end <= now ? "Can be used up now" : "Runs out in about " + ahead(end, now);
    else outlook = used > then * 100 - 5 ? "On pace" : "Room left";
    notes.push("Resets " + (resets - now < DAY ? "in " : "") + resetText(resets, now));
  }
  if (saved == null) notes.push("Check time not known");
  else if (now - saved > 900) notes.push("Checked " + ago(saved * 1000, now * 1000));
  return { name, window, used, even, runsOut, outlook, notes };
}

/** In the form of `resetText`, because both are in one row. @param {number} time @param {number} now */
function ahead(time, now) {
  const hours = Math.max(1, Math.round((time - now) / 3600));
  return hours < 36 ? hours + "h" : Math.round(hours / 24) + " days";
}

/** The saved limits, in the order of workbench. @param {string} tsv @param {string} tool @param {number} now */
export function limitRows(tsv, tool, now) {
  /** @type {Limit[]} */
  const rows = [];
  let checked = 0;
  /** @type {Set<string>} */
  const seen = new Set();
  for (const a of accounts(tsv)) {
    if (tool && a.tool !== tool) continue;
    seen.add(a.tool + ":" + a.id);
    // Two homes of one account have the same limits.
    if (a.shares && seen.has(a.tool + ":" + a.shares)) continue;
    const base = a.id === a.tool + "-default" ? toolName(a.tool) : accountName(a.tool, a.id);
    for (const part of a.pools.length ? a.pools : [{ label: "", ...a }]) {
      const name = [base, part.label].filter(Boolean).join(" · ");
      const found = [limit(name, "5 hours", 5 * 3600, part.fiveHour, a.saved, now), limit(name, "week", 7 * DAY, part.week, a.saved, now)]
        .filter((row) => row);
      if (found.length) checked = Math.max(checked, a.saved ?? 0);
      rows.push(...found);
    }
  }
  return { rows, checked };
}

export class Limits {
  /** @type {string | null} */
  tsv = null;
  /** Why the last read failed. */
  error = "";
  loading = false;

  /** @param {Context} cx */
  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        // The Accounts dialog reads them in the same way. Without --refresh, no account is asked.
        const r = await exec(workbenchPath(appHome()), ["--list", "accounts"]);
        if (r.code !== 0) throw new Problem(sentence(r.stderr.trim().split("\n").pop().replace(/^workbench: /, "")) || "Workbench gave no reason.");
        this.tsv = r.stdout;
        this.error = "";
      } catch (error) {
        this.error = error instanceof Problem ? error.message : "Workbench cannot run.";
      }
      this.loading = false;
      cx.notify();
    });
  }
}

const PAGE = 100;
/** @param {Pick<Session, "tool" | "profile" | "id">} s */
export const sessionKey = (s) => JSON.stringify([s.tool, s.profile, s.id]);

/** Finds the sessions of a report in the search index by their exact IDs. */
export class SessionLinks {
  /** @type {Map<string, Selection>} */
  found = new Map();
  /** @type {"" | "loading" | "ready" | "failed"} */
  state = "";
  /** @type {symbol} */
  request = null;

  close() {
    this.request = null;
  }

  /** @param {Context} cx @param {Session[]} sessions @param {number} days */
  load(cx, sessions, days) {
    const request = this.request = Symbol();
    if (!this.found.size) this.state = "loading";
    cx.spawn(async (cx) => {
      try {
        const found = await this.find(sessions, days, () => this.request === request);
        if (this.request !== request) return;
        this.found = found;
        this.state = "ready";
      } catch {
        if (this.request !== request) return;
        this.found = new Map();
        this.state = "failed";
      }
      cx.notify();
    });
  }

  /** @param {Session[]} sessions @param {number} days @param {() => boolean} current */
  async find(sessions, days, current) {
    const wanted = new Set(sessions.map(sessionKey));
    // The index can lack a session, so never look further back than the oldest one.
    const oldest = Math.min(...sessions.map((session) => Date.parse(session.last)));
    days ||= Number.isFinite(oldest) ? Math.max(1, Math.ceil((Date.now() - oldest) / 86400_000)) : 0;
    /** @type {Map<string, Selection>} */
    const found = new Map();
    let offset = 0, more = wanted.size > 0;
    while (more && found.size < wanted.size && current()) {
      // The index and the totals can date a session one day apart.
      const data = await request("", { op: "query", q: days ? `after:${days + 2}d` : "", sort: "recent", offset, limit: PAGE });
      if (!Array.isArray(data.rows)) throw Error("Invalid search reply");
      for (const row of data.rows) {
        const key = sessionKey(row);
        if (!wanted.has(key) || !row.sessionRevision) continue;
        const { tool, profile, id, cwd, name, time, sessionRevision } = row;
        found.set(key, { machine: "", sourceKey: row.key, key: "look-" + row.key, tool, profile, id, cwd, name, time, sessionRevision });
      }
      offset += data.rows.length;
      more = data.more && data.rows.length > 0;
    }
    return found;
  }
}
