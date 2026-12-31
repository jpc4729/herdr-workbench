// Each view owns a search. The helper joins live and saved sessions on one
// machine. Only machine-qualified hits cross between the sidebar and popup.
import { agents, appHome, checking, exec, machines, panes, run, shared, spaces, terminals } from "herdr";
import { claudeCommand } from "./profiles.js";
import { managedId, projects, workbenchPath } from "../paths.js";
import { childTitle, clean, givenName, isChild, sessionName } from "./live/place.js";
import { projectList } from "../window/layout/views.js";

/** @import { Context } from "gpui-kit" */
/** @import { Titled } from "./live/place.js" */
/** @typedef {{tool: string, profile: string, id: string, name: string, time: number, cwd: string}} Session */
/** @typedef {Session & {terminal: string, state: string, pid: number, terminalPid: number, created: number}} Live */
/** @typedef {Session & {key: string, role: "name" | "user" | "assistant", nameMatch?: boolean, excerpt: string, at: number, count: number, terminal?: string, state?: string, closed?: number, gone?: boolean}} Match */
/** @typedef {Match & {machine: string, sourceKey: string, process: string, anchor?: string, byte?: number, sessionRevision?: string, turn?: string, savedTime?: number}} Hit */
/** @typedef {{at: number, role: string, text: string}} Message */
/** @typedef {{offset: number, byte: number, reverse: boolean}} Cursor */
/** @typedef {{hit: Hit, acting: boolean, error: string}} Picked */
/** @typedef {{hit: Hit, messages: Message[], prompts: boolean, cursor?: Cursor, prev?: Cursor, next?: Cursor, loading: boolean, acting: boolean, error: string}} Detail */

export const SORTS = new Map([["best", "Best match"], ["recent", "Most recent"], ["oldest", "Oldest"], ["name", "Name"]]);
// Of the list of recent sessions, which has only those that are not open.
export const RECENT_SORTS = new Map([["closed", "Last closed"], ["best", "Best match"], ["name", "Name"]]);
/** @param {string} current @param {Map<string, string>} [sorts] */
export function nextSort(current, sorts = SORTS) {
  const order = [...sorts.keys()];
  return order[(order.indexOf(current) + 1) % order.length];
}
/** The checkout of a session as Spaces names it. One that is not open there has only its folder. @param {Hit} hit */
export function searchCheckout({ cwd, machine }) {
  for (const { name, places } of projectList()) for (const { path, on, branch } of places) {
    if (branch && (on ?? "") === (machine ?? "") && `${cwd}/`.startsWith(`${path}/`)) return `${name} › ${branch}`;
  }
  return cwd.split("/").filter(Boolean).slice(-2).join(" › ");
}

// The filter for the sessions in `folder`, a path or the key of a repo.
/** @param {string} folder */
export function folderFilter(folder) {
  const src = projects(appHome());
  const part = `${folder.startsWith(src) ? folder.slice(src.length) : folder}/`;
  return `repo:${/\s/.test(part) ? `"${part}"` : part} `;
}

// Shared: the sessions that closed on this computer in the last days. Spaces writes them.
export const CLOSED_KEY = "workbench-spaces.closed";
// When each of them closed, by its key in the index.
function closedTimes() {
  const list = shared(CLOSED_KEY);
  return Object.fromEntries((Array.isArray(list) ? list : []).map(({ profile, id, at }) => [`${profile}:${id}`, at]));
}
// When a session closed, else its last message. It can go on elsewhere after its terminal closed.
/** @param {Hit} hit */
export const lastOpen = (hit) => Math.max(hit.closed ?? 0, hit.time);

// Older helpers and live-only titles remain searchable. A saved session can
// also have a terminal, so check the source identity, not the pane status.
/** @param {Omit<Hit, "excerpt">} [hit] */
export function canAnalyze(hit) {
  if (!hit || typeof hit.machine !== "string" || typeof hit.sourceKey !== "string" || !hit.sourceKey
    || hit.sourceKey.startsWith("live:") || typeof hit.sessionRevision !== "string" || !hit.sessionRevision) return false;
  if (hit.role === "name") return hit.turn === undefined && hit.anchor === undefined && hit.byte === undefined;
  return (hit.role === "user" || hit.role === "assistant")
    && Number.isSafeInteger(hit.at) && hit.at >= 0
    && (hit.byte === undefined || Number.isSafeInteger(hit.byte) && hit.byte >= 0)
    && typeof hit.turn === "string" && hit.turn.length > 0 && typeof hit.anchor === "string" && hit.anchor.length > 0;
}

const PAGE = 30;
const EDIT_DELAY = 120;
/** @param {Hit} hit */
const rank = (hit) => hit.nameMatch || hit.role === "name" ? 0 : hit.role === "user" ? 1 : 2;
const totals = () => ({ all: 0, running: 0, blocked: 0, completed: 0, idle: 0 });
/** @typedef {keyof ReturnType<typeof totals>} Status */
/** @param {unknown} error */
const reason = (error) => error instanceof Error ? error.message : "Session history is unavailable.";

/** @param {string} machine */
const ready = (machine) => machines().some((m) => (m.name ?? "") === machine && m.layout === "ready");

// A machine's exec starts in its own home. Never send the local home path to it.
/** @param {string} machine @param {{op: string} & Record<string, unknown>} input */
export async function request(machine, input) {
  if (!ready(machine)) throw new Error("Machine offline.");
  const cmd = machine ? "workbench-search" : workbenchPath(appHome()) + "-search";
  let data;
  try {
    const result = await exec(cmd, [JSON.stringify(input)], {
      on: machine || null, timeout: input.op === "refresh" ? 600_000 : 30_000,
    });
    if (result.code === 0) data = JSON.parse(result.stdout);
  } catch {
    // An exec error may quote the private argument. Never display it.
  }
  if (!data || typeof data !== "object") throw new Error("Session history is unavailable.");
  if (data.error) throw Object.assign(new Error(data.error), { code: data.code });
  return data;
}

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Only send a known resume ID. A prompt or a different tool's arguments
// must never be part of a lookup. Codex's argv alone cannot prove its home.
/** @param {string} tool @param {{pid?: number, name?: string, argv?: string[]}} fg */
function resumed(tool, fg) {
  const flags = { codex: ["resume"], agy: ["--conversation"], grok: ["--resume", "-r"] }[tool];
  const args = fg?.argv;
  if (!Array.isArray(flags) || !fg.pid || (fg.name && fg.name !== tool) || args?.[0]?.split("/").pop() !== tool) return "";
  if (args.includes("--fork-session")) return ""; // That ID is of the original.
  const i = args.findIndex((arg) => arg === "--" || flags.includes(arg));
  const id = i >= 0 && args[i] !== "--" ? args[i + 1] : "";
  return UUID.test(id) ? id : "";
}

// As the states of Sessions: a result is done until the user reads it, and idle after that.
function liveByMachine() {
  const reports = new Map(agents().map((a) => [a.address, a]));
  const all = panes(), visible = new Map(all.map((p) => [p.terminal, p]));
  const places = spaces(), running = /** @type {(ReturnType<typeof terminals>[number] & Titled)[]} */ (terminals());
  /** @type {Map<string, Live[]>} */
  const groups = new Map();
  for (const t of running) {
    const terminal = t.address;
    if (!terminal || t.state !== "live" || t.program?.shell) continue;
    const pane = visible.get(terminal), agent = reports.get(terminal);
    const program = pane?.program ?? agent?.program ?? t.program;
    const key = program?.key;
    if (!key || program.shell || (!program.agent && !agent && !["claude", "codex", "antigravity", "agy", "grok"].includes(key))) continue;
    const tool = key === "antigravity" ? "agy" : key;
    const status = pane ? pane.status : agent?.status ?? (t.status === "error" ? "blocked" : t.status);
    const state = status === "blocked" ? "blocked" : status === "working" ? "running"
      : status === "done" ? "completed" : "idle";
    // As the row in Spaces and Agents, but a session without a name of its own keeps that of its terminal.
    const child = !pane || isChild(terminal, running, all);
    const shown = child ? childTitle({ ...t, program }, pane) : givenName(pane, places, all) || sessionName({ ...pane, program }, places, all).live;
    const machine = t.machine || (terminal.includes("/") ? terminal.split("/")[0] : "");
    if (!groups.has(machine)) groups.set(machine, []);
    groups.get(machine).push({
      terminal, tool, state, profile: "", id: resumed(tool, t.foreground ?? {}),
      name: clean(shown || t.name) || program.name || tool,
      cwd: pane?.cwd || t.cwd || "", time: agent?.since ?? t.created_ms ?? 0,
      pid: t.foreground?.pid ?? 0, terminalPid: t.pid ?? 0, created: t.created_ms ?? 0,
    });
  }
  return groups;
}

/** @param {Live} s */
const processKey = (s) => s && JSON.stringify([s.tool, s.terminal, s.pid, s.terminalPid, s.created, s.cwd, s.id, s.pid ? null : [s.time, s.name]]);

// A new title alone waits for the running query, so frequent changes cannot starve it.
/** @param {Live[]} live */
const statusKey = (live) => JSON.stringify(live.map((s) => [processKey(s), s.state]));

/** @param {Hit} hit @param {Session} target */
const sameSession = (hit, target) => target && target.tool === hit.tool && (!hit.profile || target.profile === hit.profile) && target.id === hit.id;
const changed = () => new Error("The session changed. Search again.");

// Remote installations have their own absolute path. Only the managed
// launcher can resume a saved chat, even when a stale helper answers.
/** @param {Hit} hit @param {unknown} argv */
function validResume(hit, argv) {
  if (!Array.isArray(argv) || argv.length !== 5 || typeof argv[0] !== "string") return false;
  const [launcher, flag, account, action, id] = argv;
  const expected = hit.machine
    ? /^\/(?:[^/\x00-\x1f]+\/)+bin\/workbench$/.test(launcher) && !launcher.split("/").some(part => part === "." || part === "..")
    : launcher === workbenchPath(appHome());
  return expected && flag === "--account-helper" && action === "recover" && typeof id === "string" && id === hit.id && UUID.test(id)
    && account === hit.profile && managedId(hit.tool, account);
}

// Never turn a focus into a resume, or resume in a different folder or
// account. The helper validates the source and checks the tool's busy lock.
/** @param {Hit} hit */
async function action(hit) {
  const { machine, terminal, tool } = hit;
  const candidates = () => (liveByMachine().get(machine) ?? []).filter((s) => s.tool === tool);
  const live = candidates();
  if (terminal) {
    const current = () => candidates().find((s) => s.terminal === terminal);
    const active = live.find((s) => s.terminal === terminal);
    if (!active || !hit.process || processKey(active) !== hit.process) throw changed();
    if (hit.id) {
      const data = await request(machine, { op: "identify", live: [active] });
      const now = data.live?.[0];
      // A row with no profile stands for its terminal, whose session may be unknown.
      const same = sameSession(hit, now) || (!hit.profile && now && !now.id);
      if (!same || processKey(current()) !== hit.process) throw changed();
    }
    return () => run(panes().some((p) => p.terminal === terminal) ? "pane.focus" : "terminal.peek", { terminal });
  }
  if (!hit.id || !hit.profile || !hit.cwd?.startsWith("/")) throw changed();
  if (live.length) {
    const data = await request(machine, { op: "identify", live });
    if (!Array.isArray(data.live) || data.live.some(/** @param {Live} s */ (s) => sameSession(hit, s))) throw changed();
  }
  const { row, argv } = await request(machine, { op: "validate", key: hit.sourceKey });
  if (!sameSession(hit, row) || row.key !== hit.sourceKey || row.cwd !== hit.cwd || row.terminal
    || !validResume(hit, argv)) throw changed();
  const command = !machine && tool === "claude" ? await claudeCommand(hit.profile, hit.id) : null;
  if (candidates().map(processKey).join() !== live.map(processKey).join()) throw changed();
  return () => run("space.new", { machine, folder: hit.cwd, argv: command ?? argv });
}

/** @param {string} a @param {string} b */
const compare = (a, b) => a === b ? 0 : a < b ? -1 : 1;
// The helper sorts names with to_ascii_lowercase, so fold only ASCII here too.
/** @param {string} name */
const lower = (name) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** @param {string} sort @param {Hit} a @param {Hit} b */
function order(sort, a, b) {
  const first = sort === "name" ? compare(lower(a.name), lower(b.name))
    : sort === "best" ? rank(a) - rank(b) : sort === "closed" ? lastOpen(b) - lastOpen(a) : 0;
  return first || (sort === "oldest" ? a.time - b.time : b.time - a.time)
    || compare(a.sourceKey, b.sourceKey) || compare(a.machine, b.machine);
}

// While the history cannot be read, the titles of the open sessions are still known. A filter such as "tool:" needs the history.
/** @param {Live[]} live @param {string} machine @param {string} query @returns {Hit[]} */
function openHits(live, machine, query) {
  const words = lower(query.replaceAll('"', "")).split(/\s+/).filter(Boolean);
  if (words.some((word) => /^-?\w+:/.test(word))) return [];
  return live.filter(({ name }) => words.every((word) => lower(name).includes(word))).map((s) => {
    const { terminal, tool, name, cwd, time, state } = s, sourceKey = `live:${terminal}`;
    // Without an ID, a jump to it needs no history either.
    return { key: JSON.stringify([machine, sourceKey]), sourceKey, machine, terminal, tool, name, cwd, time, state, id: "", profile: "", role: "name", excerpt: "", at: 0, count: 0, process: processKey(s) };
  });
}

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
      this.fetch(cx, s);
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
      for (const stage of ["main", "exports"]) {
        if (!current()) return;
        try {
          const data = await request(s.machine, { op: "refresh", stage });
          if (!current()) return;
          s.updates.push(...(data.warnings ?? []));
          // Another window can commit first, leaving this refresh with no changes.
          this.fetch(cx, s);
          if (!data.more) break;
        } catch (e) {
          if (!current()) return;
          s.updates.push(reason(e));
          break;
        }
      }
      s.refreshing = false;
      this.merge();
      cx.notify();
    });
  }

  /** @param {Context} cx @param {Source} s @param {boolean} [append] */
  fetch(cx, s, append = false) {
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
            if (append) return this.fetch(cx, s);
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
      for (const key of /** @type {Status[]} */ (Object.keys(this.counts))) this.counts[key] += s.counts[key] ?? 0; // an older helper on another computer does not count the idle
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
    for (const s of this.sources.values()) if (s.layout === "ready" && s.more) this.fetch(cx, s, true);
    this.merge();
  }

  /** @param {Context} cx */
  retry(cx) {
    if (this.detail) return this.read(cx, this.detail.hit, this.detail.prompts, this.detail.cursor);
    this.clearFailure();
    this.sync(cx, "retry");
  }

  // Forgets why a result could not resume. One that still starts goes on.
  clearFailure() {
    if (!this.picked?.acting) this.picked = null;
  }

  /** @param {Context} cx @param {Hit} hit @param {boolean} [prompts] @param {Cursor} [cursor] */
  read(cx, hit, prompts = false, cursor) {
    if (checking()) return;
    const loading = !hit.terminal || Boolean(hit.id && hit.profile);
    /** @type {Detail} */
    const detail = { hit, messages: [], prompts, cursor, loading, acting: false, error: "" };
    this.detail = detail;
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
    cx.spawn(async (cx) => {
      if (!current()) return;
      try {
        const perform = await action(d.hit);
        if (!current()) return;
        if (!ready(d.hit.machine)) throw new Error("Machine offline.");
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
