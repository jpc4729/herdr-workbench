// A search in the sessions of all machines. Each view owns one. The helper joins live and saved sessions on one
// machine. Only machine-qualified hits cross between the sidebar and popup.
import { checking, machines } from "herdr";
import { machineReady, request } from "../request.js";
import { closedTimes, liveByMachine } from "./known.js";
import { openHits, order, processKey, statusKey, totals } from "./model.js";
import { refreshIndex } from "./refresh.js";
import { changed, goTo } from "./resume.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit, Live } from "../request.js" */
/** @import { Cursor, Detail, Message, Status } from "./model.js" */
/** @typedef {{hit: Hit, acting: boolean, error: string}} Picked */

const PAGE = 30;
const EDIT_DELAY = 120;
/** @param {unknown} error */
const reason = (error) => error instanceof Error ? error.message : "Session history is unavailable.";

/** @param {string} machine @param {string} layout */
function source(machine, layout) {
  return {
    machine, layout, live: /** @type {Live[]} */ ([]), closed: /** @type {ReturnType<typeof closedTimes>} */ (undefined), rows: /** @type {Hit[]} */ ([]), counts: totals(), more: false,
    request: /** @type {symbol} */ (null), revision: "", refreshing: false, error: "", warnings: /** @type {string[]} */ ([]),
    updates: /** @type {string[]} */ ([]),
  };
}
/** @typedef {ReturnType<typeof source>} Source */

export class SessionSearch {
  /** @type {symbol} */
  pending = null;
  /** The result that `resume` starts, or why it could not. @type {Picked | null} */
  picked = null;

  // `recent`: for the list of recent sessions, the helper also gets the close times.
  /** @param {{recent?: boolean}} [options] */
  constructor({ recent = false } = {}) {
    this.recent = recent;
    /** @type {Map<string, Source>} */
    this.sources = new Map();
    /** @type {Detail | null} */
    this.detail = null;
    this.active = false;
    this.query = "";
    /** @type {Status} */
    this.status = "all";
    this.sort = "best";
    this.limit = PAGE;
    this.selected = "";
    this.merge();
  }

  close() {
    this.active = false;
    this.pending = null;
    this.picked = null;
    this.detail = null;
    this.selected = "";
    this.sources.clear();
    this.merge();
  }

  /** @param {Context} cx @param {string} [query] @param {Status} [status] @param {string} [sort]
   * @param {{limit: number, selected: string}} [restore] */
  open(cx, query = "", status = "all", sort = "best", restore) {
    this.close();
    if (checking()) return;
    this.active = true;
    this.query = query;
    this.status = status;
    this.sort = sort;
    this.limit = restore?.limit ?? PAGE;
    this.selected = restore?.selected ?? "";
    this.sync(cx);
  }

  /** @param {Context} cx @param {string} query @param {Status} [status] @param {string} [sort] */
  update(cx, query, status = this.status, sort = this.sort) {
    if (!this.active && checking()) return;
    if (this.active && query === this.query && status === this.status && sort === this.sort) return;
    if (query !== this.query || status !== this.status) this.selected = "";
    this.picked = null;
    const editing = !this.active || status === this.status && sort === this.sort;
    this.active = true;
    this.query = query;
    this.status = status;
    this.sort = sort;
    this.limit = PAGE;
    for (const s of this.sources.values()) {
      s.request = null;
      s.error = "";
      s.rows = [];
      s.more = false;
      s.counts = totals();
      s.warnings = [];
    }
    if (!editing) return this.sync(cx, "query");
    // Retire old rows and replies now. Only the latest edit starts helpers,
    // without waiting for a previous request or a slow machine to finish.
    const pending = this.pending = Symbol();
    this.merge();
    cx.spawn(async (cx) => {
      await cx.sleep(EDIT_DELAY);
      if (this.pending !== pending) return;
      this.sync(cx, "query");
      cx.notify();
    });
  }

  // Safe in render. A machine going offline invalidates outstanding replies
  // but keeps its last matching page and the selection until it reconnects.
  /** @param {Context} cx @param {"query" | "retry"} [action] */
  sync(cx, action) {
    if (!this.active || this.detail || (this.pending && !action)) return;
    this.pending = null;
    const groups = liveByMachine();
    const gone = new Set(this.sources.keys());
    let changed = Boolean(action);
    for (const { name, layout } of machines()) {
      const machine = name ?? "", live = groups.get(machine) ?? [];
      // A close can become known after the list opened.
      const closed = !this.recent ? undefined : machine ? {} : closedTimes();
      gone.delete(machine);
      let s = this.sources.get(machine);
      const moved = s?.layout !== layout;
      if (moved) {
        s = { ...(s ?? source(machine, layout)), layout, request: null, refreshing: false };
        this.sources.set(machine, s);
      } else if (!action && (layout !== "ready" || JSON.stringify([live, closed]) === JSON.stringify([s.live, s.closed])
        || (s.request && statusKey(live) === statusKey(s.live)))) continue;
      changed = true;
      if (layout !== "ready") continue;
      s.live = live;
      s.closed = closed;
      this.ask(cx, s);
      if (moved || action === "retry") this.refresh(cx, s);
    }
    for (const machine of gone) this.sources.delete(machine);
    if (changed || gone.size) this.merge();
  }

  /** @param {Context} cx @param {Source} s */
  refresh(cx, s) {
    if (s.refreshing) return;
    s.refreshing = true;
    s.updates = [];
    cx.spawn(async (cx) => {
      const current = () => this.sources.get(s.machine) === s;
      try {
        await refreshIndex(s.machine, current, (warnings) => {
          s.updates.push(...warnings);
          this.ask(cx, s); // also with no changes, because another window can commit them first
        });
      } catch (e) { s.updates.push(reason(e)); }
      if (!current()) return;
      s.refreshing = false;
      this.merge();
      cx.notify();
    });
  }

  /** @param {Context} cx @param {Source} s @param {boolean} [append] */
  ask(cx, s, append = false) {
    if (this.pending) return;
    const token = s.request = Symbol();
    const current = () => this.sources.get(s.machine) === s && s.request === token;
    const params = { op: "query", q: this.query, sort: this.sort, state: this.status === "all" ? undefined : this.status, live: s.live, closed: s.closed };
    s.error = "";
    cx.spawn(async (cx) => {
      if (!current()) return;
      const rows = append ? [...s.rows] : [];
      try {
        let data, revision = s.revision;
        do {
          data = await request(s.machine, { ...params, offset: rows.length, limit: PAGE });
          if (!current()) return;
          if (!data.counts || !Array.isArray(data.rows) || (!data.rows.length && data.more)) throw new Error("Incomplete search results.");
          if (rows.length && revision !== data.revision) {
            if (append) return this.ask(cx, s);
            throw new Error("Search results changed. Try again.");
          }
          revision = data.revision;
          for (const row of data.rows) {
            const process = processKey(s.live.find((l) => l.terminal === row.terminal));
            rows.push({ ...row, machine: s.machine, key: JSON.stringify([s.machine, row.key]), sourceKey: row.key, process });
          }
        } while (data.more && rows.length < this.limit);
        s.rows = rows;
        s.revision = revision;
        s.more = data.more;
        s.counts = data.counts;
        s.warnings = data.warnings ?? [];
      } catch (e) {
        if (!current()) return;
        s.error = reason(e);
      }
      s.request = null;
      this.merge();
      cx.notify();
    });
  }

  merge() {
    const sources = [...this.sources.values()];
    this.loading = !!this.pending || sources.some((s) => s.request);
    this.refreshing = sources.some((s) => s.refreshing || s.layout === "loading");
    this.warnings = sources.flatMap((s) => {
      const notes = s.layout === "unavailable" ? ["Machine offline."] : [...s.updates, ...s.warnings, s.error];
      // While this is the only computer, its name says nothing.
      return [...new Set(notes.filter(Boolean))].map((note) => s.machine || sources.length > 1 ? `${s.machine || "Local"} · ${note}` : note);
    });
    this.counts = totals();
    const known = sources.flatMap((s) => {
      const open = s.error && !s.rows.length && !this.recent ? openHits(s.live, s.machine, this.query) : null;
      for (const hit of open ?? []) for (const key of /** @type {Status[]} */ (["all", hit.state])) this.counts[key]++;
      if (open) return open.filter((hit) => this.status === "all" || hit.state === this.status);
      for (const key of /** @type {Status[]} */ (Object.keys(this.counts))) this.counts[key] += s.counts[key];
      return s.rows;
    });
    const unique = new Map(known.map((r) => [r.key, r]));
    const rows = [...unique.values()].sort((a, b) => order(this.sort, a, b));
    this.more = rows.length > this.limit || sources.some((s) => s.more && s.layout === "ready");
    this.rows = rows.slice(0, this.limit);
    if (!this.selected || (!this.loading && !this.rows.some((r) => r.key === this.selected))) this.selected = this.rows[0]?.key ?? "";
  }

  /** @param {Context} cx */
  next(cx) {
    if (this.loading || !this.more) return;
    this.limit += PAGE;
    for (const s of this.sources.values()) if (s.layout === "ready" && s.more) this.ask(cx, s, true);
    this.merge();
  }

  /** @param {Context} cx */
  retry(cx) {
    if (this.detail) return this.read(cx, this.detail.hit, this.detail.prompts, this.detail.cursor);
    this.clearFailure();
    this.sync(cx, "retry");
    cx.notify();
  }

  // Forgets why a result could not resume. One that still starts goes on.
  clearFailure() {
    if (!this.picked?.acting) this.picked = null;
  }

  /** @param {string} key of the result with the cursor */
  select(key) {
    this.selected = key;
  }

  /** Opens a result to read. One that still starts no longer does. @param {Context} cx @param {Hit} hit @param {boolean} [prompts] @param {Cursor} [cursor] */
  read(cx, hit, prompts = false, cursor) {
    this.picked = null;
    if (checking()) return;
    const loading = !hit.terminal || Boolean(hit.id && hit.profile);
    /** @type {Detail} */
    const detail = { hit, messages: [], prompts, cursor, loading, acting: false, error: "" };
    this.detail = detail;
    cx.notify();
    if (!loading) return;
    cx.spawn(async (cx) => {
      if (this.detail !== detail) return;
      try {
        const data = await request(hit.machine, {
          op: "read", key: hit.sourceKey, at: hit.at, anchor: hit.anchor, byte: hit.byte, prompts, limit: PAGE, cursor,
        });
        if (this.detail !== detail) return;
        // A reply has no exact anchor in the prompts-only view.
        const exact = !cursor && (hit.role === "user" || (!prompts && hit.role === "assistant"));
        if (!Array.isArray(data.messages) || !Number.isSafeInteger(data.offset)
          || (exact && !data.messages.some(/** @param {Message} m */ (m) => m.at === hit.at && m.role === hit.role))) throw changed();
        Object.assign(detail, { messages: data.messages, prev: data.prev, next: data.next });
      } catch (e) {
        if (this.detail !== detail) return;
        detail.error = reason(e);
      }
      detail.loading = false;
      cx.notify();
    });
  }

  /** @param {Context} cx @param {boolean} enabled */
  prompts(cx, enabled) {
    const d = this.detail;
    if (d && !d.acting && d.prompts !== enabled) this.read(cx, d.hit, enabled);
  }

  // Offsets count visible messages. Anchors always count the full transcript.
  /** @param {Context} cx @param {number} direction */
  page(cx, direction) {
    const d = this.detail;
    if (!d || d.loading || d.acting) return;
    const cursor = direction < 0 ? d.prev : d.next;
    if (cursor) this.read(cx, d.hit, d.prompts, cursor);
  }

  back() {
    this.detail = null;
  }

  /** @param {Context} cx @param {(cx: Context) => void} [onSuccess] */
  act(cx, onSuccess) {
    const d = this.detail;
    if (!d || d.loading || d.acting || d.error || d.hit.gone || checking()) return;
    this.perform(cx, d, () => this.detail === d, onSuccess);
  }

  // Resumes a result without its reader. Another query or a close stops it.
  /** @param {Context} cx @param {Hit} hit @param {(cx: Context) => void} [onSuccess] */
  resume(cx, hit, onSuccess) {
    if (this.detail || this.picked?.acting || hit.gone || checking()) return;
    const picked = this.picked = { hit, acting: false, error: "" };
    this.perform(cx, picked, () => this.picked === picked, onSuccess);
  }

  /** @param {Context} cx @param {Picked} d @param {() => boolean} current @param {(cx: Context) => void} [onSuccess] */
  perform(cx, d, current, onSuccess) {
    d.acting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      if (!current()) return;
      try {
        const perform = await goTo(d.hit);
        if (!current()) return;
        if (!machineReady(d.hit.machine)) throw new Error("Machine offline.");
        perform();
      } catch (e) {
        if (!current()) return;
        d.acting = false;
        d.error = reason(e);
        cx.notify();
        return;
      }
      d.acting = false;
      onSuccess?.(cx);
    });
  }
}
