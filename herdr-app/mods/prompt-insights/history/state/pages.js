// The prompts and sessions of each machine: what is asked for, the page that shows, and what is chosen in it.
import { machines } from "herdr";
import { canAnalyze } from "../../../../shared/sessions/request.js";
import { refreshIndex } from "../../../../shared/sessions/search/refresh.js";
import { ALL, hostName } from "../../model.js";
import { begin, merge } from "../data/pages.js";
import { PAGE_SIZE, empty, rowKey } from "../model/pages.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { PageError, Row, Scope, Selection, Stream, Summary, View } from "../model/pages.js" */
/** One machine. `first` is its first page. @typedef {{machine: string, layout: string, refreshing?: boolean, warnings: string[], summary?: Summary, error?: string, first?: ReturnType<typeof begin>}} Host */

/** @param {PageError} error */
const reason = ({ machine, message }) => `${hostName(machine)} · ${message}`;

export class Pages {
  /** @type {View} */
  view = "prompts";
  /** What the list shows, or null before the first list. @type {Scope | null} */
  scope = null;
  /** The end of its period. */
  until = 0;
  /** @type {Selection | null} */
  selected = null;
  unavailable = false;
  /** @type {Map<string, Host>} */
  hosts = new Map();
  generation = 0;
  pageIndex = 0;
  target = 0;
  retryStep = false;

  /** @param {(cx: Context, machine: string) => void} changed the history of a machine is another one now */
  constructor(changed) {
    this.changed = changed;
    this.clear();
  }

  clear() {
    this.generation++;
    this.loading = this.more = false;
    this.pageIndex = this.target = 0;
    this.pageError = "";
    /** @type {Row[]} */
    this.rows = [];
    /** @type {Stream[]} */
    this.streams = [];
    /** @type {Stream[][]} */
    this.bookmarks = [];
    for (const host of this.hosts.values()) host.summary = undefined;
    this.sum();
  }

  /** A new list. What a search found can be chosen in it, also outside of each page. @param {Context} cx @param {Omit<Scope, "q">} scope @param {Omit<Hit, "excerpt">} [hit] */
  init(cx, scope, hit) {
    this.select(null);
    this.hosts.clear();
    this.clear();
    this.view = "prompts";
    this.scope = { ...scope, q: "" };
    this.until = Date.now();
    if (canAnalyze(hit)) {
      const { machine, sourceKey, sessionRevision, tool, profile, id, name, cwd, role, turn, at, anchor, byte } = hit;
      this.view = role === "user" ? "prompts" : "sessions";
      // Only its saved identity, never the terminal or the live time.
      this.selected = {
        key: rowKey(machine, sourceKey, sessionRevision, this.view, at),
        machine, sourceKey, sessionRevision, tool, profile, id, name, cwd, time: hit.savedTime ?? hit.time,
        ...(role === "name" ? {} : { role, turn, at, anchor, byte }),
      };
    }
    this.sync(cx);
  }

  get dates() {
    const { days } = this.scope;
    return days ? { from: this.until - days * 86400000, to: this.until } : {};
  }

  get criteria() {
    const { tool, q, folders } = this.scope;
    return { tool, q, projects: folders, ...this.dates };
  }

  /** @param {Selection} row */
  outsideScope(row) {
    const { machine, tool, folders, days } = this.scope, { from, to } = this.dates;
    if (days && !row.time) return "undated";
    if (days && (row.time < from || row.time >= to)) return "dates";
    if (machine !== ALL && machine !== row.machine || tool && tool !== row.tool || folders.length && !folders.includes(row.cwd)) return "filters";
    return "";
  }

  /** @param {Selection | null} row */
  select(row) {
    this.selected = row;
    this.unavailable = !!row && this.hosts.get(row.machine)?.layout !== "ready";
  }

  /** @param {Context} cx @param {View} view */
  setView(cx, view) {
    this.select(null);
    if (this.view === view) return;
    this.view = view;
    this.clear();
    this.load(cx);
  }

  /** @param {Context} cx @param {Partial<Scope>} patch */
  filter(cx, patch) {
    const scope = { ...this.scope, ...patch };
    if (JSON.stringify(scope) === JSON.stringify(this.scope)) return;
    if (scope.days !== this.scope.days) this.until = Date.now();
    this.scope = scope;
    this.select(null);
    this.clear();
    if (!this.sync(cx)) this.load(cx);
  }

  /** Follows the machines of Herdr. Whether one came, went or changed. @param {Context} cx */
  sync(cx) {
    if (!this.scope) return false;
    const { machine } = this.scope;
    const layouts = new Map(machines().map((m) => [m.name ?? "", m.layout]));
    if (this.selected && layouts.get(this.selected.machine) !== "ready") this.unavailable = true;
    const names = machine === ALL ? new Set([...layouts.keys(), ...this.hosts.keys()]) : new Set([machine]);
    let changed = false;
    for (const name of this.hosts.keys()) if (!names.has(name)) changed = this.hosts.delete(name);
    for (const name of names) {
      const layout = layouts.get(name) ?? "unavailable";
      if (this.hosts.get(name)?.layout === layout) continue;
      /** @type {Host} */
      const host = { machine: name, layout, warnings: [] };
      this.hosts.set(name, host);
      changed = true;
      if (layout === "ready") this.refresh(cx, host);
    }
    if (changed) {
      this.rows = this.rows.filter((r) => this.hosts.get(r.machine)?.layout === "ready");
      this.bookmarks = [];
      this.more = false;
      this.sum();
      this.load(cx);
    }
    return changed;
  }

  get refreshing() {
    return [...this.hosts.values()].some((h) => h.refreshing || h.layout === "loading");
  }

  get warnings() {
    const notes = [];
    for (const h of this.hosts.values()) {
      const items = [...h.warnings, h.error];
      if (h.layout === "unavailable") items.push("This machine is offline.");
      if (h.summary?.coverage.stale) items.push("Some of the saved history is out of date.");
      for (const note of new Set(items)) if (note) notes.push(`${hostName(h.machine)} · ${note}`);
    }
    if (this.pageError) notes.push(this.pageError);
    return notes;
  }

  sum() {
    const { counts, coverage, tools } = empty();
    this.known = false;
    for (const { summary } of this.hosts.values()) {
      if (!summary) continue;
      this.known = true;
      counts.prompts += summary.counts.prompts;
      counts.sessions += summary.counts.sessions;
      counts.projects += summary.counts.projects;
      coverage.stale += summary.coverage.stale;
      coverage.unordered += summary.coverage.unordered;
      coverage.titleOnly += summary.coverage.titleOnly;
      coverage.withoutReplies += summary.coverage.withoutReplies;
      for (const [tool, item] of Object.entries(summary.tools)) {
        const total = tools[tool] ??= { prompts: 0, sessions: 0 };
        total.prompts += item.prompts;
        total.sessions += item.sessions;
      }
    }
    this.counts = counts;
    this.coverage = coverage;
    this.tools = tools;
  }

  /** @param {Context} cx @param {Host} host */
  refresh(cx, host) {
    if (host.refreshing) return;
    host.refreshing = true;
    host.warnings = [];
    cx.spawn(async (cx) => {
      try {
        await refreshIndex(host.machine, () => this.hosts.get(host.machine) === host, (warnings) => {
          host.warnings.push(...warnings);
          this.changed(cx, host.machine); // also with no changes, because another search can commit them first
          host.first = undefined;
          this.mergePages(cx);
          cx.notify();
        });
      } catch { host.warnings.push("Cannot refresh the history, so it may be out of date."); }
      host.refreshing = false;
      cx.notify();
    });
  }

  /** @param {Context} cx @param {1 | -1} delta */
  page(cx, delta) {
    if (this.loading || (delta < 0 ? !this.pageIndex : !this.more)) return;
    this.select(null);
    this.load(cx, this.pageIndex + delta, true);
  }

  /** @param {Context} cx */
  retry(cx) {
    if (!this.pageError) return this.refreshAll(cx);
    if (this.selected) this.changed(cx, this.selected.machine);
    this.load(cx, this.target, this.retryStep);
  }

  /** @param {Context} cx */
  refreshAll(cx) {
    if (this.loading) return;
    this.until = Date.now();
    for (const host of this.hosts.values()) if (host.layout === "ready") this.refresh(cx, host);
    this.load(cx);
  }

  /** @param {Context} cx @param {number} [target] @param {boolean} [step] @param {boolean} [restarted] */
  load(cx, target = this.target, step = false, restarted = false) {
    const start = step && (target > this.pageIndex ? this.streams : this.bookmarks.at(-2));
    if (!start) for (const host of this.hosts.values()) host.first = undefined;
    this.mergePages(cx, target, start, restarted);
  }

  /** A page is speculative until the merge succeeds. Each page has a bookmark with the positions where it starts. @param {Context} cx @param {number} [target] @param {Stream[] | false} [start] @param {boolean} [restarted] */
  mergePages(cx, target = this.target, start, restarted = false) {
    const generation = ++this.generation;
    const current = () => this.generation === generation;
    const query = { op: "insights", view: this.view, limit: PAGE_SIZE, ...this.criteria };
    const hosts = [...this.hosts.values()].filter((h) => h.layout === "ready");
    this.target = target;
    this.loading = true;
    this.pageError = "";
    cx.spawn(async (cx) => {
      const forward = target > this.pageIndex;
      const bookmarks = start ? this.bookmarks.slice(0, forward ? undefined : -2) : [];
      const streams = start ? start.map((s) => ({ ...s })) : [];
      let index = start ? target : 0, page;
      try {
        // Share both pending and completed first pages across refresh stages.
        // The merge advances each stream, so give it a private cursor and skip.
        const results = start ? [] : await Promise.all(hosts.map((host) => host.first ??= begin(host.machine, query)));
        for (const { stream, summary } of results) if (summary && stream.rows.length) streams.push({ ...stream });
        for (;; index++) {
          bookmarks.push(streams.map(({ machine, cursor, revision, skip }) => ({ machine, cursor, revision, skip })));
          page = await merge(streams, query, current, !start);
          if (!current()) return;
          if (page.blocked || index >= target || !streams.length) break;
        }
        results.forEach(({ summary, error }, i) => Object.assign(hosts[i], { summary, error }));
        this.sum();
        this.rows = page.rows;
        this.bookmarks = bookmarks;
        this.streams = streams;
        this.target = this.pageIndex = index;
        this.pageError = page.blocked ? reason(page.blocked) : "";
        this.retryStep = false;
        this.more = !page.blocked && !!streams.length;
      } catch (error) {
        if (!current()) return;
        const failure = /** @type {PageError} */ (error), changed = failure.code === "changed";
        if (changed) {
          this.clear();
          if (!restarted) return this.load(cx, target, false, true);
          this.target = target;
        }
        this.pageError = reason(failure);
        this.retryStep = !!start && !changed;
      }
      this.loading = false;
      cx.notify();
    });
  }
}
