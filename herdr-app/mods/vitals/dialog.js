// The dialog with the top processes, which a click on the vitals or a command opens. It reads
// them only while it is open. To end one, it asks first. It can force the end only if
// the process did not close when asked. table.js draws its parts.
import { v_flex } from "gpui-base";
import { checking, closeOverlay, exec, openOverlay, props, settings, theme, window } from "herdr";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { Filter } from "../../shared/ui/lists/filter.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { badge } from "../../shared/ui/layout/panel.js";
import { overlaySize, popupSize } from "../../shared/ui/layout/popup.js";
import { parts } from "./model.js";
import { LIST, keyOf, processes, signalArgs, signalError, sorted } from "./processes.js";
import { TIMEOUT, readVitals } from "./read.js";
import { SIDE, heading, message, note, question, row, totals, unread } from "./table.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Reading } from "./model.js" */
/** @import { Process, Sort } from "./processes.js" */

const EVERY = 3000;
const PATIENCE = 4000; // for a program to close after it was asked
const PAUSE = 400; // before Enter can answer, so that the Enter that asked does not
const MOST = 100; // rows
const SIZE = { width: 580, height: 560 }; // also in mod.json, for the command
const SHORT = 360; // a dialog below this height has no room for the totals

export const openProcesses = () => openOverlay({ mod: "workbench-vitals", kind: "dialog", ...popupSize(SIZE.width, SIZE.height) });

/** What explains a warning: memory if only the RAM has one. @param {Reading} vitals @returns {Sort} */
function firstSort(vitals) {
  const warns = parts(vitals).filter(({ warn }) => warn).map(({ key }) => key);
  return warns.includes("ram") && !warns.includes("cpu") ? "memory" : "cpu";
}

/** @param {Process} a @param {Process} b */
const sameProcess = (a, b) => a.pid === b.pid && a.start === b.start && a.uid === b.uid && a.comm === b.comm
  && a.block === b.block && a.cpu === b.cpu && a.memory === b.memory;

/** @param {Reading | null} a @param {Reading | null} b */
const sameTotals = (a, b) => a === b || (a && b && a.cpu === b.cpu && a.cores === b.cores
  && a.ram.used === b.ram.used && a.ram.total === b.ram.total && a.disk.free === b.disk.free && a.disk.total === b.disk.total);

export class ProcessDialog {
  /** @param {Context} cx */
  constructor(cx) {
    this.opened = overlaySize(SIZE);
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "processes", lines: this.lines, back: () => this.handle.focus() });
    /** @type {Process[] | null} */
    this.all = null;
    this.failed = false;
    /** @type {Awaited<ReturnType<typeof readVitals>>} */
    this.vitals = { vitals: null, error: "" };
    /** What happened with the last request to end a process. */
    this.said = "";
    /** The order, null until the user or the first reading chooses it. @type {Sort | null} */
    this.sort = null;
    /** The process that the question is about. @type {Process | null} */
    this.asking = null;
    this.askedAt = this.drawnAt = 0;
    /** When a process was asked to close. @type {Map<string, number>} */
    this.ended = new Map();
    this.reading = this.sending = this.closed = false;
    if (checking()) return;
    this.handle.focus();
    this.read(cx);
    cx.timer.every(EVERY, (cx) => this.read(cx));
  }

  close() {
    this.closed = true;
    this.filter.release();
    this.lines.release();
    this.handle.release();
  }

  /** @returns {Promise<Process[] | null>} */
  async list() {
    try {
      const { code, stdout } = await exec("/bin/sh", ["-c", LIST], { timeout: TIMEOUT });
      return code === 0 ? processes(stdout, String(settings().core ?? "")) : null;
    } catch {
      return null;
    }
  }

  /** @param {Context} cx */
  read(cx) {
    if (this.reading || this.closed || window()?.visible === false) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      const [all, vitals] = await Promise.all([this.list(), readVitals()]);
      this.reading = false;
      if (this.closed) return;
      const changed = this.failed !== !all || this.vitals.error !== vitals.error || !sameTotals(this.vitals.vitals, vitals.vitals);
      this.vitals = vitals;
      this.sort ??= vitals.vitals ? firstSort(vitals.vitals) : "cpu"; // it never changes by itself
      this.failed = !all;
      const updated = all && this.keep(all);
      // "Ending…" can turn into "Force end…" even if ps returned the same list.
      const due = [...this.ended.values()].some((at) => this.drawnAt < at + PATIENCE && Date.now() >= at + PATIENCE);
      if ((changed || updated || due) && window()?.visible !== false) cx.notify();
    });
  }

  /** @param {Process[]} all */
  keep(all) {
    const now = new Set(all.map(keyOf));
    for (const key of this.ended.keys()) if (!now.has(key)) this.ended.delete(key);
    // The rows keep their places while the question is about one of them.
    if (this.asking && now.has(keyOf(this.asking))) return false;
    const next = sorted(all, this.sort);
    if (this.all?.length === next.length && next.every((process, i) => sameProcess(process, this.all[i]))) return false;
    this.all = next;
    if (this.asking) {
      this.said = `${this.asking.name} has already ended.`;
      this.asking = null;
    }
    return true;
  }

  /** @param {Sort} sort @param {Context} cx */
  order(sort, cx) {
    if (this.sort === sort) return;
    this.sort = sort;
    if (this.all) this.all = sorted(this.all, sort);
    cx.notify();
  }

  /** Whether a process did not close when asked, so that only force can end it. @param {Process} process */
  stuck(process) {
    const at = this.ended.get(keyOf(process));
    return at !== undefined && Date.now() - at >= PATIENCE;
  }

  /** @param {Process} process */
  state(process) {
    return this.stuck(process) ? "stuck" : this.ended.has(keyOf(process)) ? "ending" : "runs";
  }

  /** @param {Process} process @param {Context} cx */
  ask(process, cx) {
    if (process.block || this.sending || this.state(process) === "ending") return;
    this.asking = process;
    this.askedAt = Date.now();
    this.said = "";
    this.lines.choose(keyOf(process)); // its row stays in view above the question
    this.handle.focus(); // Enter and Escape are for the question now
    cx.notify();
  }

  /** @param {Context} cx */
  cancel(cx) {
    this.asking = null;
    this.handle.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  end(cx) {
    const { asking } = this;
    if (!asking || this.sending) return;
    const force = this.stuck(asking);
    this.sending = true;
    this.asking = null;
    this.handle.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      let said = "";
      try { said = signalError(await exec("/bin/sh", signalArgs(asking, force ? "KILL" : "TERM"), { timeout: TIMEOUT }), asking.name); }
      catch { said = `Cannot tell if ${asking.name} was asked to close. Look at the list.`; }
      this.sending = false;
      if (this.closed) return;
      if (!said) this.ended.set(keyOf(asking), Date.now());
      this.said = said;
      cx.notify();
      this.read(cx);
      // A list from before the request can still come first.
      await cx.sleep(500);
      this.read(cx);
    });
  }

  /** Whether the question used the key. @param {KeyEvent} event @param {Context} cx */
  answer({ key, is_held }, cx) {
    if (key === "escape") this.cancel(cx);
    // Enter that is held since the list must not answer. A button that has the keyboard presses itself.
    else if (key !== "enter" || !this.handle.is_focused()) return false;
    else if (!is_held && Date.now() - this.askedAt >= PAUSE) this.end(cx);
    return true;
  }

  /** Whether the list used the key. @param {KeyEvent} event @param {Context} cx */
  move(event, cx) {
    const { key } = event, focused = this.handle.is_focused(), used = this.filter.key(event, focused, cx);
    if (used) return used === "done";
    if (key !== "escape") return this.lines.key(key, focused, cx);
    closeOverlay(props().overlay);
    return true;
  }

  /** @param {KeyEvent} event @param {Context} cx */
  key(event, cx) {
    if (this.asking ? this.answer(event, cx) : this.move(event, cx)) cx.stop_propagation();
  }

  /** @param {Theme} t @returns {Line[]} */
  rows(t) {
    if (!this.all) return [unread(this.failed, t)];
    const found = this.filter.query() ? this.all.filter(({ name, pid, comm }) => this.filter.matches(name, `${pid}`, comm)) : this.all;
    if (!found.length) return [note(this.filter.nothing(), t)];
    const asked = this.asking && keyOf(this.asking);
    const rows = found.slice(0, MOST).map((process) => row(process, this.state(process), asked, (cx) => this.ask(process, cx), t));
    return found.length > MOST ? [...rows, note(`And ${found.length - MOST} more. Use the filter to find one.`, t)] : rows;
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { width, height } = overlaySize(this.opened), { all, asking, sort } = this;
    this.drawnAt = Date.now();
    const focused = !asking && !checking() && (this.filter.typing || this.handle.is_focused());
    const old = this.failed && all ? "Cannot read the processes, so this list is old. Trying again…" : "", said = this.said || old;
    return dialogFrame("processes", t, { tight: width < 390 }).max_w(width).max_h(height).overflow_hidden()
      .accessibility_label("Processes").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(dialogTitle("Processes", () => closeOverlay(props().overlay), t, { extras: [...all ? [badge(`${all.length} processes`, t)] : [], this.filter.button(t)] }))
      .when(height >= SHORT, (el) => el.child(totals(this.vitals, t)))
      .when(this.filter.open, (el) => el.child(this.filter.field(t, "dialog")))
      .child(v_flex().flex_1().min_h(0).gap(4)
        .child(heading(sort ?? "cpu", (sort, cx) => this.order(sort, cx), t))
        // The color of a row covers the space beside its text.
        .child(v_flex().flex_1().min_h(0).mx(-SIDE).child(this.lines.draw("processes-list", this.rows(t), focused, cx))))
      .when(Boolean(said), (el) => el.child(message(said, !this.said, t)))
      .when(Boolean(asking), (el) => el.child(question(asking, this.stuck(asking), { cancel: (cx) => this.cancel(cx), end: (cx) => this.end(cx) }, t)));
  }
}
