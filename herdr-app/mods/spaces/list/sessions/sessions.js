// Follow live sessions, resolve their IDs and resume saved or recently closed sessions.
import { agents, appHome, checking, exec, machines, notify, run, setShared, shared, terminals } from "herdr";
import { errorText } from "../../../../shared/errors.js";
import { helperPath, workbenchRoot, workbenchPath } from "../../../../shared/paths.js";
import { CLOSED_KEY } from "../../../../shared/sessions/search.js";
import { resumeArgs, savedSessions, validOwner } from "../model.js";
import {
  liveSessions, trackSessions, toolTerminals, sessionIds, SESSION_IDS, closedRow, closedRecord, keptClosed,
  addClosed, dropLive, closedIn, historyKey,
} from "./closed.js";
import { withWarningIcon } from "../../toasts.js";

/** @import { Context } from "gpui-kit" */
/** @import { Closed, Tracked } from "./closed.js" */
/** @import { Item, Resume, Saved, Terminal } from "../model.js" */
/** @typedef {Parameters<typeof closedIn>[1]} HistoryScope */
/** @typedef {{tool: string, profile: string, id: string, pid: number, created_ms: number, folder: string}} Verification */

// Herdr exposes core terminal records without declaring their hc fields.
export const terminalList = () => /** @type {Terminal[]} */ (terminals());

// The private batch uses the same rows as workbench --list sessions, in
// newest-first order within each exact folder. A folder can have no rows.
/** @param {Set<string>} paths */
async function listSessions(paths) {
  const r = await exec(workbenchPath(appHome()), ["--sessions-batch", ...paths]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  /** @type {Map<string, Saved[]>} */
  const lists = new Map();
  for (const row of savedSessions(r.stdout)) {
    if (!lists.has(row.folder)) lists.set(row.folder, []);
    lists.get(row.folder).push(row);
  }
  return lists;
}

// Resumes the recently closed session `s` in `folder` in a new space.
/** @param {string} folder @param {Resume} s */
const resumeSaved = (folder, s) => run("space.new", { folder, machine: "", argv: resumeArgs(s, workbenchPath(appHome())) });

// The recently closed sessions, as keptClosed and addClosed keep them.
// They are shared: Herdr keeps a localStorage for each mod and its props, so the bar and the list have
// different ones. Each change starts from what the shared one holds now.
/** @returns {Closed[]} */
function closedStore() {
  const list = shared(CLOSED_KEY);
  return Array.isArray(list) ? list : [];
}
/** @param {Closed[]} list */
const saveClosed = (list) => { setShared(CLOSED_KEY, list); };

/** Adds the records that an earlier version kept in the localStorage of the list. Only the list can read them. @param {Map<string, number>} forgotten when each removed account lost its records */
export function moveClosed(forgotten) {
  const saved = localStorage.getItem(CLOSED_KEY);
  if (saved == null) return;
  const now = Date.now();
  /** @type {Closed[]} */
  let old = [];
  try { old = keptClosed(JSON.parse(saved), now).filter((r) => !(forgotten.get(r.profile) >= r.at)); } catch {}
  const list = closedStore(), known = new Set(list.map(historyKey));
  saveClosed(old.reverse().filter((r) => !known.has(historyKey(r))).reduce((all, r) => addClosed(all, r, now), list));
  localStorage.removeItem(CLOSED_KEY);
}

// Marks the stored `record` as resumed by the copy `by`
// at `at`, or drops the mark when `at` is null. A new close of the session
// writes a new record, with no mark.
/** @param {Closed} record @param {string} by @param {number} at */
function markReopened(record, by, at) {
  const key = historyKey(record);
  saveClosed(keptClosed(closedStore(), Date.now()).map((r) => {
    if (r.at !== record.at || historyKey(r) !== key) return r;
    const { reopened: _, ...rest } = r;
    return at === null ? rest : { ...rest, reopened: { by, at } };
  }));
}

// Every shown copy gets the palette's command: the copy that claimed a run
// in REOPEN_KEY this recently (ms) answers it, and the others do nothing.
const REOPEN_KEY = "workbench-spaces.reopen";
const REOPEN_CLAIM = 2_000;
// A resumed session's record leaves once it is live again. One whose resume
// never went live this long (ms) after its mark is offered again: several
// IDS_EVERY looks, so a live one whose ID came late is not offered twice.
const REOPEN_HIDE = 300_000;
/** @param {Closed} r @param {number} now */
const reopening = (r, now) => Boolean(r.reopened) && now - r.reopened.at < REOPEN_HIDE;

// A closed session is kept once workbench lists it, which it does only after
// its Claude process ended: these waits, in ms, before each look.
const CLOSE_LOOKS = [2_000, 5_000, 10_000];
const REOPEN_WAIT = 20_000; // all looks, with the time that they take
// Live sessions look up their session ID again this often, besides a Claude's after each change of its state.
export const IDS_EVERY = 60_000;
const REPORTS = 2_000; // gather state changes and the rest of a restoring layout
const localReady = () => !checking() && machines().some((m) => m.name == null && m.layout === "ready");

// Older terminal records can lack a PID or creation time. When available,
// both must still match the process the helper identified.
/** @param {Tracked} s @param {Verification} v */
function verifiedFor(s, v) {
  return v?.tool === s.tool && validOwner(s.tool === "claude" ? "r" : s.tool === "codex" ? "x" : "a", v.tool, v.profile)
    && typeof v.id === "string" && v.id && typeof v.folder === "string" && v.folder.startsWith("/")
    && Number.isSafeInteger(v.pid) && v.pid > 0 && (!s.pid || s.pid === v.pid)
    && Number.isSafeInteger(v.created_ms) && v.created_ms > 0 && (!s.created || s.created === v.created_ms);
}

// The folders among `folders` that are gone.
/** @param {string[]} folders */
async function missingOf(folders) {
  const r = await exec("zsh", ["-fc", 'for d; do [[ -d $d ]] || print -r -- "$d"; done', "zsh", ...folders]);
  return new Set(r.stdout.split("\n").filter(Boolean));
}

export class SessionHistory {
  /** @param {string} copyId */
  constructor(copyId) {
    this.copyId = copyId;
    this.opened = Date.now();
    this.closed = false;
    /** @type {{paths: Set<string>, result: Promise<Map<string, Saved[]>>}} */
    this.listing = null;
    /** @type {Map<string, Tracked>} */
    this.tracked = null; // the live sessions by terminal, as trackSessions gives them, null before the first render
    this.resolving = false; // whether a lookup of their session IDs runs
    /** @type {Map<string, Tracked | null>} */
    this.recoverable = new Map(); // last observed local root agents, even before they have an ID
    /** @type {Map<string, Tracked | null>} */
    this.pending = new Map(); // latest recovery request per terminal, null for a close
    /** @type {Map<string, Tracked | null> | null} */
    this.writing = null;
    this.saving = false;
    this.gathering = false;
    this.retried = false;
    this.warned = false;
    /** @type {Map<string, number>} */
    this.forgotten = new Map(); // when each removed account lost its records
    /** @type {Map<string, {snap: Tracked, closedAt: number}>} */
    this.closing = new Map(); // sessions awaiting confirmation of their close
    /** @type {{scope: HistoryScope, records: Closed[]}} */
    this.history = null; // only a repo or checkout menu shows recently closed sessions
    /** @type {Set<string>} */
    this.missing = new Set(); // the folders of the open menu's closed sessions that are gone
  }

  // Resume pending closes at their original time, including the cutoff for
  // removed accounts. For live probes only the addresses carry over.
  /** @param {SessionHistory} previous */
  inherit(previous) {
    this.forgotten = previous.forgotten;
    this.closing = new Map(previous.closing);
    for (const batch of [previous.recoverable, previous.writing, previous.pending]) {
      if (batch) for (const terminal of batch.keys()) this.recoverable.set(terminal, null);
    }
  }

  /** @param {Item[]} items @param {Context} cx @param {Terminal[]} [ts] @param {import("herdr").AgentInfo[]} [reports] */
  refresh(items, cx, ts, reports) {
    this.followClosed(items, cx, ts, reports);
    if (this.history) this.showHistory(this.history.scope, cx);
  }

  // A resume argument can omit the account. Hide possible
  // matches while it runs. Only a known owner can retire a stored record.
  /** @param {number} now */
  availableClosed(now) {
    const unknown = new Set();
    for (const s of this.tracked?.values() ?? []) {
      if (s.possible && !s.profile) unknown.add(`${s.tool}:${s.possible}`);
    }
    return keptClosed(closedStore(), now).filter((r) => !reopening(r, now) && !unknown.has(`${r.tool}:${r.id}`));
  }

  // Replace the records on each open or redraw so a click keeps the snapshot
  // its row showed. Reuse the folder check while the menu and folders match.
  /** @param {HistoryScope | null} scope @param {Context | null} cx */
  showHistory(scope, cx) {
    if (!scope) {
      this.history = null;
      return;
    }
    const now = Date.now();
    const records = closedIn(this.availableClosed(now), scope);
    const last = this.history;
    if (last?.scope === scope && last.records.length === records.length && records.every((r, i) => r.folder === last.records[i].folder)) {
      last.records = records;
      return;
    }
    const history = { scope, records };
    this.history = history;
    this.missing = new Set();
    if (!records.length) return;
    cx.spawn(async (cx) => {
      // If the check fails, leave the items on. Resume reports the error.
      let missing;
      try { missing = await missingOf(records.map((r) => r.folder)); } catch { return; }
      if (this.history !== history) return;
      this.missing = missing;
      cx.notify();
    });
  }

  // Collect the close checks due on this tick.
  // Detach the batch before I/O so later requests see a fresh listing.
  /** @param {string} path @param {Context} cx */
  async sessionsOf(path, cx) {
    if (!this.listing) {
      const paths = new Set();
      const result = cx.sleep(0).then(() => {
        this.listing = null;
        return this.closed ? new Map() : listSessions(paths);
      });
      this.listing = { paths, result };
    }
    this.listing.paths.add(path);
    return (await this.listing.result).get(path) ?? [];
  }

  // Follows the live Claude, Codex and agy sessions of the sidebar's `items`
  // and starts to keep each one whose terminal no longer runs it in any
  // space; a Claude only with its session ID. Only once this computer's
  // layout is ready: before, its spaces look empty.
  /** @param {Item[]} items @param {Context} cx @param {Terminal[]} [ts] @param {import("herdr").AgentInfo[]} [reports] */
  followClosed(items, cx, ts, reports) {
    if (!localReady()) return;
    const since = new Map((reports ?? agents()).map((a) => [a.address, a.since]));
    ts ??= terminalList();
    const raw = new Map(ts.map((t) => [t.address, t]));
    const first = !this.tracked;
    const { tracked, gone } = trackSessions(this.tracked, liveSessions(items, since), raw);
    this.tracked = tracked;
    this.snapshot(cx, raw);
    if (first) for (const { snap, closedAt } of this.closing.values()) this.confirmClosed(snap, cx, closedAt);
    for (const snap of gone) if (snap.id && (snap.home || snap.profile)) this.confirmClosed(snap, cx);
    this.resolveIds(cx);
  }

  // The helper checks keep and the foreground again with hc. Pass only
  // terminal and tool, never a guessed ID from Recently closed. A pane may
  // briefly disappear while moving, even though its agent is still live.
  /** @param {Context} cx @param {Map<string, Terminal>} raw @param {boolean} [all] */
  snapshot(cx, raw, all = false) {
    if (!this.tracked || (!this.tracked.size && !this.recoverable.size && !this.pending.size)) return;
    if (!appHome().endsWith("/herdr-app")) return;
    // Give failed addresses one dedicated retry. A persistent failure must
    // leave the following timer free to check the other terminals again.
    const retry = all && this.warned && this.pending.size > 0 && !this.retried;
    if (all) this.retried = retry;
    // Herdr can restore existing terminals a few at a time. Probe the first set
    // immediately. A new terminal or foreground cannot wait for the next batch.
    const restoring = this.recoverable.size && Date.now() - this.opened < REPORTS;
    let changed = false, urgent = all || (this.saving && this.pending.size > 0 && !this.gathering);
    for (const [terminal, s] of this.tracked) {
      const t = raw.get(terminal);
      if (!t || t.machine || t.parent || t.keep === false || t.state !== "live") continue;
      const last = this.recoverable.get(terminal);
      if ((!all || retry) && last?.generation === s.generation) continue;
      urgent ||= last ? last.tool !== s.tool || last.pid !== s.pid || last.created !== s.created
        : !restoring || this.recoverable.has(terminal) || s.created >= this.opened;
      this.recoverable.set(terminal, s);
      this.pending.set(terminal, s);
      changed = true;
    }
    for (const terminal of this.recoverable.keys()) {
      const t = raw.get(terminal);
      if (this.tracked.has(terminal) || (t?.state === "live" && !t.program?.shell)) continue;
      this.recoverable.delete(terminal);
      this.pending.set(terminal, null);
      urgent = true;
    }
    if (!this.pending.size) return;
    if (urgent) return this.flush(cx);
    if (this.gathering || (!changed && this.warned)) return;
    if (changed) {
      const batch = this.pending;
      this.gathering = true;
      cx.spawn(async (cx) => {
        await cx.sleep(REPORTS);
        if (this.closed || batch !== this.pending) return; // a start or close took the batch
        this.flush(cx);
      });
      return;
    }
    this.flush(cx); // reconnected with a batch still waiting
  }

  /** @param {Context} cx */
  flush(cx) {
    this.gathering = false;
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try { await this.saveSnapshots(cx); } finally { this.writing = null; this.saving = false; }
    });
  }

  // Serialize batches. A change while one runs replaces any queued
  // request for that terminal. Coalesce bursts of agent state reports.
  /** @param {Context} cx */
  async saveSnapshots(cx) {
    while (!this.closed && this.pending.size && !this.gathering && localReady()) {
      const batch = this.writing = this.pending;
      this.pending = new Map();
      const args = [...batch].map(([terminal, s]) => `${terminal}:${s?.tool ?? "none"}`);
      let failed = new Set(batch.keys());
      try {
        const r = await exec("python3", ["-I", helperPath(appHome(), "recovery"), "snapshot", "--report", ...args]);
        if (this.closed) return;
        /** @type {{failed: string[], verified: Record<string, Verification>}} */
        const report = JSON.parse(r.stdout || "{}");
        if (r.code === 0) failed.clear();
        else if (Array.isArray(report?.failed) && report.failed.length && report.failed.every((t) => batch.has(t))) failed = new Set(report.failed);
        if (report?.verified && localReady()) this.acceptVerified(batch, failed, report.verified, cx);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `Recovery exited with ${r.code}`);
        this.warned = false;
        this.retried = false;
      } catch (e) {
        if (this.closed) return;
        // Retry with any newer changes, or on the ID timer if none.
        const queued = this.pending.size;
        for (const t of failed) if (!this.pending.has(t)) this.pending.set(t, batch.get(t));
        if (!this.warned) notify(withWarningIcon({ title: "Cannot save sessions for recovery", body: errorText(e), level: "warning" }));
        this.warned = true;
        if (!queued) return;
      }
    }
  }

  /** @param {Map<string, Tracked | null>} batch @param {Set<string>} failed @param {Record<string, Verification>} verified @param {Context} cx */
  acceptVerified(batch, failed, verified, cx) {
    const idAt = Date.now();
    let changed = false;
    for (const [terminal, request] of batch) {
      const s = this.tracked.get(terminal);
      if (!request || s?.generation !== request.generation || this.pending.has(terminal) || failed.has(terminal)) continue;
      const v = verified[terminal];
      if (!verifiedFor(s, v)) {
        // A successful probe can withdraw an earlier identity at the same PID.
        // Do not infer a replacement from the old argv or from the listing age.
        if (s.verification === "verified") {
          Object.assign(s, { verification: "withdrawn", id: null, profile: null, home: null, folder: null, idAt: null });
        }
        continue;
      }
      if (s.id !== v.id || s.profile !== v.profile) s.home = null;
      Object.assign(s, { verification: "verified", id: v.id, profile: v.profile, folder: v.folder, idAt });
      changed = true;
    }
    if (changed) this.removeLive(cx);
  }

  /** @param {Context} cx */
  removeLive(cx) {
    const now = Date.now();
    const list = keptClosed(closedStore(), now);
    const keys = new Set();
    for (const s of this.tracked.values()) {
      if (s.id && s.profile) keys.add(historyKey(s));
    }
    const kept = dropLive(list, keys);
    if (kept.length !== list.length) saveClosed(kept);
    if (!this.history) return;
    const { scope, records } = this.history;
    const next = closedIn(this.availableClosed(now), scope);
    if (records.length !== next.length || next.some((r, i) => historyKey(r) !== historyKey(records[i]))) cx.notify();
  }

  // Looks up the session ID of each tracked session not yet looked up since
  // its last change, or of every one when `all`, then drops the closed
  // records of the sessions that are live again. A session whose state
  // changed during the lookup is looked up again.
  /** @param {Context} cx @param {boolean} all @param {Terminal[]} [ts] @returns {void} */
  resolveIds(cx, all = false, ts) {
    if (!localReady()) return;
    if (all) {
      ts ??= terminalList();
      this.snapshot(cx, new Map(ts.map((t) => [t.address, t])), true);
    }
    if (this.resolving || !this.tracked?.size) return;
    // A Claude can switch IDs without changing PID, then close before the
    // recovery batch runs. Only an in-flight ID lookup can defer the next one.
    const asked = [...this.tracked.values()].filter((s) => s.tool === "claude" && (all || s.idAt == null && s.verification === "unknown"));
    if (!asked.length) return;
    const args = asked.flatMap(({ terminal, pid }) => [terminal, Number.isSafeInteger(pid) && pid > 0 ? String(pid) : ""]);
    this.resolving = true;
    cx.spawn(async (cx) => {
      const idAt = Date.now();
      let out;
      try { out = (await exec("zsh", ["-fc", SESSION_IDS, "zsh", workbenchRoot(appHome()), ...args])).stdout; } catch { out = ""; }
      if (this.closed) return;
      const ids = sessionIds(out);
      this.resolving = false;
      for (const { terminal, generation } of asked) {
        const s = this.tracked.get(terminal);
        if (s?.generation !== generation) continue;
        const match = ids.get(terminal);
        const profile = match?.profile ?? null;
        if (s.verification === "withdrawn" || (s.verification === "verified" && (s.id !== match?.id || s.profile !== profile))) continue;
        Object.assign(s, { id: null, home: null, folder: null, profile, idAt }, match);
      }
      if (localReady()) this.removeLive(cx);
      this.resolveIds(cx);
    });
  }

  // Keeps the closed session `snap` once workbench lists it as a saved
  // session of its folder (see closedRow), which for a Claude is once it
  // ended, unless it is live again here by then. One never listed, such as
  // one with no prompt, or never told apart from another, is not kept; nor
  // one without an ID while another terminal runs its tool there.
  /** @param {Tracked} snap @param {Context} cx @param {number} [closedAt] */
  confirmClosed(snap, cx, closedAt = Date.now()) {
    // A later close can finish its listing first. Order by the close event.
    const request = { snap, closedAt };
    this.closing.set(snap.terminal, request);
    cx.spawn(async (cx) => {
      try { await this.keepClosed(snap, closedAt, cx); } finally {
        // After a move between tabs, a second close of the terminal can wait too.
        if (this.closing.get(snap.terminal) === request) this.closing.delete(snap.terminal);
      }
    });
  }

  /** @param {Tracked} snap @param {number} closedAt @param {import("gpui-kit").AsyncContext} cx */
  async keepClosed(snap, closedAt, cx) {
    for (const wait of CLOSE_LOOKS) {
      await cx.sleep(wait);
      if (this.closed || this.forgotten.get(snap.profile) >= closedAt) return;
      if (!localReady()) continue;
      let rows;
      try { rows = await this.sessionsOf(snap.folder ?? snap.cwd, cx); } catch { continue; }
      if (this.closed) return;
      if (!localReady() || !rows.length) continue;
      // The listing can outlive a resume, its ID lookup or the local layout.
      const now = Date.now();
      const live = [...this.tracked.values()];
      const list = keptClosed(closedStore(), now);
      const row = closedRow(rows, snap, [...live, ...toolTerminals(terminalList(), this.tracked)]);
      if (!row) continue;
      const record = closedRecord(row, snap, closedAt);
      // workbench lists the account until its removal ends.
      if (this.forgotten.get(record.profile) >= closedAt) return;
      if (live.some((s) => s.tool === record.tool && s.id === record.id && (!s.profile || s.profile === record.profile))) return;
      if (list.some((r) => historyKey(r) === historyKey(record) && (r.at >= closedAt || reopening(r, now)))) return;
      saveClosed(addClosed(list, record, now));
      return cx.notify();
    }
  }

  // The account removal in Workbench sends the account that it removes.
  /** @param {string} account @param {Context} cx */
  forget(account, cx) {
    const now = Date.now();
    this.forgotten.set(account, now);
    saveClosed(keptClosed(closedStore(), now).filter((r) => r.profile !== account));
    cx.notify();
  }

  // Resumes the closed session `r`. Its
  // record stays, marked and offered by no copy, until the session is live
  // again or closes again.
  /** @param {Closed} r @param {Context} cx */
  reopen(r, cx) {
    markReopened(r, this.copyId, Date.now());
    resumeSaved(r.folder, r);
    cx.notify();
  }

  // The palette's "Agents: Reopen last closed session": resumes the newest
  // closed session, unless its folder is gone. It marks the record before
  // the folder check, so that a second run skips it, and drops the mark when
  // the folder is gone or the check fails.
  /** @param {Context} cx */
  reopenLast(cx) {
    if (!this.claimReopen()) return;
    const r = this.availableClosed(Date.now())[0];
    if (!r) return notify({ title: "No recently closed session", body: "Claude Code, Codex and Antigravity sessions that you closed in the last 7 days show here.", level: "info" });
    this.reopenChecked(r, cx);
  }

  // Whether this copy runs the command that every shown copy gets.
  claimReopen() {
    const now = Date.now(), by = this.copyId;
    const claim = /** @type {{by: string, at: number} | null} */ (shared(REOPEN_KEY));
    if (claim && claim.by !== by && now - claim.at < REOPEN_CLAIM) return false;
    setShared(REOPEN_KEY, { by, at: now });
    return true;
  }

  // "Reopen closed tab" means the session of that tab and no other. Its record
  // comes some seconds after the close. A terminal ID can come back after a
  // restart, so an older record with it is another session.
  /** @param {string} arg @param {Context} cx */
  reopenTerminal(arg, cx) {
    const { terminal, time } = /** @type {{terminal: string, time: number}} */ (JSON.parse(arg));
    if (!this.claimReopen()) return;
    cx.spawn(async (cx) => {
      for (let waited = 0; waited <= REOPEN_WAIT; waited += 500) {
        const r = this.availableClosed(Date.now()).find((x) => x.terminal === terminal && x.at >= time - 5_000);
        if (r) return this.reopenChecked(r, cx);
        if (waited >= 1_500 && !this.closing.has(terminal)) break; // nothing keeps it
        if (waited === 1_500) notify({ title: "The session reopens once it is saved", body: "This can take some seconds.", level: "info", timeout: 4_000 });
        await cx.sleep(500);
      }
      notify(withWarningIcon({ title: "This session cannot reopen from here", body: "Choose “Resume a session…” in the menu of its folder.", level: "warning" }));
    });
  }

  /** @param {Closed} r @param {Context | import("gpui-kit").AsyncContext} cx */
  reopenChecked(r, cx) {
    markReopened(r, this.copyId, Date.now());
    cx.spawn(async (cx) => {
      let gone = true;
      try {
        gone = (await missingOf([r.folder])).size > 0;
      } catch (e) {
        return notify({ title: `Cannot reopen “${r.title}”`, body: errorText(e), level: "error" });
      } finally {
        if (gone) markReopened(r, null, null);
      }
      if (gone) return notify(withWarningIcon({ title: `Cannot reopen “${r.title}”: folder removed`, body: r.folder, level: "warning" }));
      this.reopen(r, cx);
    });
  }
}
