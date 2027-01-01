// Schedule sidebar reads only. Operation checks never wait behind this queue.
import { window } from "herdr";
import { trackedChanges } from "../../../../shared/git/checkout/refresh.js";
import { panelShown } from "../../../../shared/window/layout/panels.js";
import { dirtyOf } from "../data/git.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {"scan" | "explicit" | "config" | "files"} ReadKind */
/** @typedef {{next: number, statusAfter: number, after?: number, common?: string}} Scan */

const BACKGROUND = 2; // Each checkout starts up to three commands together.
const AT_ONCE = 6; // Leave room for explicit reads after operations.
const FALLBACK = 60_000; // Only while a watch or a Git read has failed.
const WATCH_DELAY = 200;
const SLOW_STATUS = 1_000;
const STATUS_BACKOFF = 120_000;

// Only the tracked-files scan backs off. Ref counts and operation checks
// stay live, and a refresh after an operation always checks the files.
/** @param {string} path @param {Scan} scan @param {boolean} previous @param {boolean} explicit */
export async function readStatus(path, scan, previous, explicit) {
  const start = Date.now();
  if (!explicit && start < scan.statusAfter) {
    scan.next = Math.min(scan.next, scan.statusAfter);
    return previous;
  }
  const known = explicit ? null : trackedChanges(path, scan.after);
  const dirty = known ?? await dirtyOf(path).catch(/** @returns {null} */ () => null);
  const end = Date.now();
  scan.statusAfter = end - start >= SLOW_STATUS ? end + STATUS_BACKOFF : 0;
  if (dirty === null) scan.next = Math.min(scan.next, end + FALLBACK);
  return dirty;
}

export class GitReads {
  /** @param {(path: string, scan: Scan, kind: ReadKind, cx: Context) => Promise<boolean>} read */
  constructor(read) {
    this.read = read;
    /** @type {Map<string, Scan>} */
    this.scans = new Map();
    /** @type {Map<string, ReadKind>} */
    this.pending = new Map();
    /** @type {Set<string>} */
    this.active = new Set();
    /** @type {Map<string, ReadKind>} */
    this.changed = new Map();
    this.redraw = false;
    this.closed = false;
  }

  close() {
    this.closed = true;
    this.scans.clear();
    this.pending.clear();
    this.changed.clear();
  }

  // A new entry also distinguishes a reopened checkout from an old read
  // that finished after the row was closed, even in the same millisecond.
  /** @param {Set<string>} shown */
  retain(shown) {
    for (const path of this.scans.keys()) if (!shown.has(path)) {
      this.scans.delete(path);
      this.pending.delete(path);
      this.changed.delete(path);
    }
  }

  /** A failed watch or read may need a retry even while the checkout is quiet. @param {string} path */
  retry(path) {
    const scan = this.scans.get(path);
    if (scan) scan.next = Math.min(scan.next, Date.now() + FALLBACK);
  }

  // The shown paths to queue now. One already pending a full read is not due.
  /** @param {Set<string>} shown @param {boolean} front */
  due(shown, front) {
    const now = Date.now();
    const due = [];
    for (const path of shown) {
      const scan = this.scans.get(path), pending = this.pending.get(path);
      if (pending && pending !== "config") continue;
      if (!scan || (front && !this.active.has(path) && scan.next <= now)) due.push(path);
    }
    return due;
  }

  // Whether a pending read could start now, as when the window shows again.
  waiting() {
    const visible = window()?.visible;
    return [...this.pending].some(([path, kind]) => this.startable(path, kind, visible));
  }

  /** @param {string} path @param {ReadKind} kind @param {boolean} visible */
  startable(path, kind, visible) {
    if (this.active.has(path) || this.active.size >= AT_ONCE) return false;
    return kind === "explicit" || (visible && this.active.size < BACKGROUND && (window()?.active !== false || this.scans.get(path)?.next === 0));
  }

  /** @param {Context} cx */
  flush(cx) {
    if (!this.redraw || this.closed) return;
    this.redraw = false;
    cx.notify();
  }

  // One short window combines changes across watches. A full read that
  // starts in the meantime consumes that path's changes as well.
  /** @param {string[]} paths @param {Context} cx @param {boolean} [files] */
  watch(paths, cx, files = false) {
    const waiting = this.changed.size;
    for (const path of paths) {
      const scan = this.scans.get(path);
      if (!scan) continue;
      scan.after = Date.now() + 1;
      if (!files || !this.changed.has(path)) this.changed.set(path, files ? "files" : "scan");
    }
    if (waiting || !this.changed.size) return;
    cx.spawn(async (cx) => {
      await cx.sleep(WATCH_DELAY);
      for (const [path, kind] of this.changed) this.enqueue(path, kind);
      this.changed.clear();
      if (window()?.visible && panelShown("spaces")) this.start(cx);
    });
  }

  /** @param {string} path @param {ReadKind} kind */
  enqueue(path, kind) {
    const pending = this.pending.get(path);
    if (!pending || kind === "explicit") this.pending.set(path, kind);
    else if (pending !== kind && pending !== "explicit") this.pending.set(path, "scan");
  }

  /** @param {string[]} paths @param {ReadKind} kind @param {Context} cx */
  queue(paths, kind, cx) {
    if (this.closed) return;
    // Put an operation's refresh ahead of pending background scans.
    const waiting = this.pending;
    if (kind === "explicit") this.pending = new Map();
    for (const path of paths) {
      if (!this.scans.has(path)) this.scans.set(path, { next: 0, statusAfter: 0 });
      this.enqueue(path, kind);
    }
    if (waiting !== this.pending) for (const [path, reason] of waiting) {
      if (!this.pending.has(path)) this.pending.set(path, reason);
    }
    this.start(cx);
  }

  // Keep each path pending until its task actually starts. Once active, a
  // new request reserves just one trailing read. Each slot refills on its own.
  /** @param {Context} cx */
  start(cx) {
    if (!this.pending.size) return;
    const visible = window()?.visible && panelShown("spaces");
    for (const [path, kind] of this.pending) {
      if (!this.startable(path, kind, visible)) continue;
      this.active.add(path);
      cx.spawn(async (cx) => {
        try {
          let kind = this.pending.get(path);
          if (!kind || (kind !== "explicit" && !window()?.visible)) return;
          this.pending.delete(path);
          const scan = this.scans.get(path);
          if (kind !== "config") {
            if (kind === "files" && this.changed.get(path) === "scan") kind = "scan";
            this.changed.delete(path);
            if (kind !== "files") scan.next = Date.now() + FALLBACK;
          }
          const changed = await this.read(path, scan, kind, cx);
          if (changed && this.scans.get(path) === scan) this.redraw = true;
        } finally {
          this.active.delete(path);
          this.start(cx);
          if (!this.active.size) this.flush(cx);
        }
      });
    }
  }
}
