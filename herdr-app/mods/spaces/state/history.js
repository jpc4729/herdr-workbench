// Follow live sessions, resolve their IDs and resume saved or recently closed sessions.
import { agents, notify, setShared, shared } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { goToSaved } from "../../../shared/sessions/search/resume.js";
import { endedSessions, missingOf } from "../data/sessions.js";
import {
  liveSessions, trackSessions, toolTerminals, isCertain, closedRecord, closedHit, addClosed, dropLive, closedIn, historyKey,
} from "../model/closed.js";
import { closedStore, markReopened, saveClosed } from "./closed.js";
import { Recovery, localReady } from "./recovery.js";
import { terminalList } from "./sidebar.js";
import { warnToast } from "./toasts.js";

/** @import { Context } from "gpui-kit" */
/** @import { Followed, Found } from "../data/sessions.js" */
/** @import { Item, Terminal } from "../model/sidebar.js" */
/** @import { Closed, Tracked } from "../model/closed.js" */
/** @import { Session } from "../../../shared/sessions/request.js" */
/** @typedef {Parameters<typeof closedIn>[1]} HistoryScope */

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

// A closed session is kept once it is saved and its process ended: these
// waits, in ms, before each look.
const CLOSE_LOOKS = [2_000, 5_000, 10_000];
/** In ms: a reopen whose checks take longer says so once. The first read of a long history can take minutes. */
const REOPEN_SLOW = 1_500;
const REOPEN_WAIT = 20_000; // all looks, with the time that they take
// In ms: this often the live sessions are asked for their ID again, because a tool can save a session some time after its start.
export const IDS_EVERY = 60_000;

export class SessionHistory {
  closed = false;
  /** @type {{keys: Set<string>, result: Promise<Map<string, Session>>}} */
  look = null;
  /** The live sessions by terminal, as trackSessions gives them, null before the first render. @type {Map<string, Tracked>} */
  tracked = null;
  recovery = new Recovery((...found) => this.identify(...found));
  /** When each removed account lost its records. @type {Map<string, number>} */
  forgotten = new Map();
  /** Sessions awaiting confirmation of their close. @type {Map<string, {snap: Tracked, closedAt: number}>} */
  closing = new Map();
  /** Only a repo or checkout menu shows recently closed sessions. @type {{scope: HistoryScope, records: Closed[]}} */
  history = null;
  /** The folders of the open menu's closed sessions that are gone. @type {Set<string>} */
  missing = new Set();

  /** @param {string} copyId */
  constructor(copyId) {
    this.copyId = copyId;
  }

  close() {
    this.closed = true;
    this.recovery.close();
  }

  // Resume pending closes at their original time, including the cutoff for removed accounts.
  /** @param {SessionHistory} previous */
  inherit(previous) {
    this.forgotten = previous.forgotten;
    this.closing = new Map(previous.closing);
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
    return closedStore(now).filter((r) => !reopening(r, now) && !unknown.has(`${r.tool}:${r.id}`));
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

  // One look for all the closes of this tick. A close after it started waits
  // for a new one.
  /** The saved session of `key` once it ended. @param {string} key @param {import("gpui-kit").AsyncContext} cx */
  async endedOf(key, cx) {
    if (!this.look) {
      const keys = new Set();
      const result = cx.sleep(0).then(() => {
        this.look = null;
        return this.closed ? new Map() : endedSessions(keys);
      });
      this.look = { keys, result };
    }
    this.look.keys.add(key);
    return (await this.look.result).get(key);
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
    this.recovery.follow(tracked, raw, cx);
    if (first) for (const { snap, closedAt } of this.closing.values()) this.confirmClosed(snap, cx, closedAt);
    for (const snap of gone) if (historyKey(snap)) this.confirmClosed(snap, cx);
  }

  /** Asks for the IDs of all live sessions. @param {Context} cx @param {Terminal[]} [ts] */
  lookAgain(cx, ts = terminalList()) {
    if (localReady()) this.recovery.follow(this.tracked, new Map(ts.map((t) => [t.address, t])), cx, true);
  }

  /** Takes what a look found. One that finds nothing withdraws an earlier ID, and the arguments of the program prove no other one. @param {Map<string, Followed>} batch @param {Map<string, Found>} sessions @param {Context} cx */
  identify(batch, sessions, cx) {
    for (const [terminal, { generation }] of batch) {
      const s = this.tracked.get(terminal), found = sessions.get(terminal);
      if (s?.generation !== generation || this.recovery.pending.has(terminal)) continue; // the next look sees its new state
      // A terminal can have no PID or creation time at first.
      const same = found && (!s.pid || s.pid === found.pid) && (!s.created || s.created === found.created_ms);
      Object.assign(s, { id: same ? found.id : null, profile: same ? found.profile : null, idAt: Date.now() });
    }
    this.removeLive(cx);
  }

  /** @param {Context} cx */
  removeLive(cx) {
    const now = Date.now();
    const list = closedStore(now);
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

  // Keeps the closed session `snap` once it is saved and ended, unless it is
  // live again here by then. One that is never saved, such as one with no
  // prompt, or never told apart from another (see isCertain), is not kept.
  /** @param {Tracked} snap @param {Context} cx @param {number} [closedAt] */
  confirmClosed(snap, cx, closedAt = Date.now()) {
    // A later close can finish its look first. Order by the close event.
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
      let row;
      try { row = await this.endedOf(historyKey(snap), cx); } catch { continue; }
      if (this.closed) return;
      if (!localReady() || !row) continue;
      // The look can outlive a resume, its ID lookup or the local layout.
      const now = Date.now();
      const live = [...this.tracked.values()];
      const list = closedStore(now);
      if (!isCertain(snap, [...live, ...toolTerminals(terminalList(), this.tracked)])) continue;
      const record = closedRecord(row, snap, closedAt);
      // The index has the account until its removal ends.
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
    saveClosed(closedStore(now).filter((r) => r.profile !== account));
    cx.notify();
  }

  // Resumes the closed session `r` after the checks of any saved session. Its
  // record stays, marked and offered by no copy, until the session is live
  // again or closes again. The mark comes before the checks, so that a second
  // click or run skips it, and leaves if one of them refuses.
  /** @param {Closed} r @param {Context | import("gpui-kit").AsyncContext} cx @param {boolean} [told] the user knows that it takes a moment */
  reopen(r, cx, told = false) {
    const now = Date.now(), key = historyKey(r);
    if (closedStore(now).some((x) => x.at === r.at && historyKey(x) === key && reopening(x, now))) return;
    markReopened(r, this.copyId, now);
    cx.notify();
    let checks = !told;
    cx.spawn(async (cx) => {
      await cx.sleep(REOPEN_SLOW);
      if (checks) notify({ title: `“${r.title}” opens soon`, body: "Workbench still reads your sessions.", level: "info", timeout: 4_000 });
    });
    cx.spawn(async (cx) => {
      try {
        if (!(await missingOf([r.folder])).size) return (await goToSaved(closedHit(r)))();
        warnToast(`Cannot reopen “${r.title}”: folder removed`, r.folder);
      } catch (e) {
        notify({ title: `Cannot reopen “${r.title}”`, body: errorText(e), level: "error" });
      } finally {
        checks = false;
      }
      markReopened(r, null, null);
      cx.notify();
    });
  }

  // The palette's "Agents: Reopen last closed session": resumes the newest
  // closed session.
  /** @param {Context} cx */
  reopenLast(cx) {
    if (!this.claimReopen()) return;
    const r = this.availableClosed(Date.now())[0];
    if (!r) return notify({ title: "No recently closed session", body: "Claude Code, Codex and Antigravity sessions that you closed in the last 7 days show here.", level: "info" });
    this.reopen(r, cx);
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
        if (r) return this.reopen(r, cx, waited > 1_500);
        if (waited >= 1_500 && !this.closing.has(terminal)) break; // nothing keeps it
        if (waited === 1_500) notify({ title: "The session reopens once it is saved", body: "This can take some seconds.", level: "info", timeout: 4_000 });
        await cx.sleep(500);
      }
      warnToast("This session cannot reopen from here", "Choose “Resume a session…” in the menu of its folder.");
    });
  }
}
