// The dialog with the top processes, which a click on the vitals line or a command opens. It reads
// them only while it is open. To end one, it asks first. It can force the end only if
// the process ignored the normal signal.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, openOverlay, props, settings, theme, window } from "herdr";
import { Filter } from "../../shared/filter.js";
import { Lines } from "../../shared/lines.js";
import { overlaySize, popupSize } from "../../shared/popup.js";
import { LIST, keyOf, memoryText, processes, signalArgs, signalError, sorted } from "./processes.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Process, Sort } from "./processes.js" */

const EVERY = 3000;
const TIMEOUT = 5000;
const PATIENCE = 4000; // for a program to end after the signal
const PAUSE = 400; // before Enter can answer, so that the Enter that asked does not
const MOST = 100; // rows
const SIZE = { width: 580, height: 520 }; // also in mod.json, for the command
const DANGER_INK = "#ffffff"; // as in workbench-confirm

export const openProcesses = () => openOverlay({ mod: "workbench-vitals", kind: "dialog", ...popupSize(SIZE.width, SIZE.height) });

/** @param {string} id @param {string} text @param {string} said @param {Record<string, Color>} t */
const button = (id, text, said, t) => Button.new(id).flex().flex_none().items_center().h(24).px(9).rounded(6).text_size(12).cursor_pointer().bg(t.raised).text_color(t.foreground)
  .border_1().border_color("#00000000").tooltip(said).accessibility_label(said).hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).child(text);

export class ProcessDialog {
  /** @param {Context} cx */
  constructor(cx) {
    this.opened = overlaySize(SIZE);
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "processes", lines: this.lines, back: () => this.handle.focus() });
    /** @type {Process[] | null} */
    this.all = null;
    this.error = "";
    /** What happened with the last signal. */
    this.said = "";
    /** @type {Sort} */
    this.sort = "cpu";
    /** The process that the question is about. @type {Process | null} */
    this.asking = null;
    this.askedAt = 0;
    /** When a process got the signal to end. @type {Map<string, number>} */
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

  /** @param {Context} cx */
  read(cx) {
    if (this.reading || this.closed || window()?.visible === false) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      /** @type {Process[] | null} */
      let all = null;
      try {
        const { code, stdout } = await exec("/bin/sh", ["-c", LIST], { timeout: TIMEOUT });
        if (code === 0) all = processes(stdout, String(settings().core ?? ""));
      } catch { /* The error below says it. */ }
      this.reading = false;
      if (this.closed) return;
      this.error = all ? "" : "The list of processes cannot be read.";
      if (all) this.keep(all);
      cx.notify();
    });
  }

  /** @param {Process[]} all */
  keep(all) {
    this.all = all;
    const now = new Set(all.map(keyOf));
    for (const key of this.ended.keys()) if (!now.has(key)) this.ended.delete(key);
    if (!this.asking || now.has(keyOf(this.asking))) return;
    this.said = `${this.asking.name} has already ended.`;
    this.asking = null;
  }

  /** Whether a process ignored the signal, so that only force can end it. @param {Process} process */
  stuck(process) {
    const at = this.ended.get(keyOf(process));
    return at !== undefined && Date.now() - at >= PATIENCE;
  }

  /** @param {Process} process @param {Context} cx */
  ask(process, cx) {
    if (process.block || this.sending || this.ended.has(keyOf(process)) && !this.stuck(process)) return;
    this.asking = process;
    this.askedAt = Date.now();
    this.said = "";
    this.handle.focus(); // Enter and Escape are for the question now
    cx.notify();
  }

  /** @param {Context} cx */
  end(cx) {
    const { asking } = this;
    if (!asking || this.sending) return;
    const force = this.stuck(asking);
    this.sending = true;
    this.asking = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let said = "";
      try { said = signalError(await exec("/bin/sh", signalArgs(asking, force ? "KILL" : "TERM"), { timeout: TIMEOUT }), asking.name); }
      catch { said = `The signal to ${asking.name} may not have arrived. Look at the list.`; }
      this.sending = false;
      if (this.closed) return;
      if (!said) this.ended.set(keyOf(asking), Date.now());
      this.said = said;
      cx.notify();
      this.read(cx);
      // A list from before the signal can still come first.
      await cx.sleep(500);
      this.read(cx);
    });
  }

  /** @param {KeyEvent} event @param {Context} cx */
  key(event, cx) {
    const { key } = event;
    if (this.asking) {
      if (key === "escape") this.asking = null;
      // Enter that is held since the list must not answer. A button that has the keyboard presses itself.
      else if (key !== "enter" || !this.handle.is_focused()) return;
      else if (!event.is_held && Date.now() - this.askedAt >= PAUSE) this.end(cx);
      cx.notify();
    } else {
      const focused = this.handle.is_focused(), used = this.filter.key(event, focused, cx);
      if (used === "text") return;
      if (!used) {
        if (key === "escape") closeOverlay(props().overlay);
        else if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
        else if (!this.lines.key(key, focused, cx)) return;
      }
    }
    cx.stop_propagation();
  }

  /** @param {Process} process @param {Record<string, Color>} t @returns {Line} */
  row(process, t) {
    const { pid, cpu, memory, name, comm, block } = process, key = keyOf(process), at = this.ended.has(key), stuck = this.stuck(process);
    /** @param {Context} cx */
    const press = (cx) => this.ask(process, cx);
    const numbers = `${cpu.toFixed(1)}% of a core, ${memoryText(memory)}`;
    const text = stuck ? "Force end…" : at ? "Ending…" : "End…", about = stuck ? `${name} did not end. End it without a chance to save.` : `End process ${pid}, ${name}`;
    return { height: 30, stops: [{ id: key, press: block ? undefined : press }], draw: (chosen) => h_flex().id(`process-${pid}`).role("list_item").h(28).mx(8).px(8).gap(10).items_center().rounded(6)
      .accessibility_label([name, `process ${pid}`, numbers, block].filter(Boolean).join(". ")).tooltip([comm, block].filter(Boolean).join("\n"))
      .hover((s) => s.bg(t.hover)).when(chosen === key, (el) => el.bg(t.selected))
      .child(div().flex_1().min_w(0).truncate().text_color(block ? t.muted : t.foreground).child(name))
      .child(div().w(56).flex_none().text_right().text_size(12).text_color(t.muted).child(`${pid}`))
      .child(div().w(56).flex_none().text_right().child(`${cpu.toFixed(1)}%`))
      .child(div().w(66).flex_none().text_right().child(memoryText(memory)))
      .child(h_flex().w(88).flex_none().justify_end().when(!block, (el) => el.child(at && !stuck ? div().text_size(12).text_color(t.muted).child(text) : button(`end-${pid}`, text, about, t).on_click((_e, cx) => press(cx))))) };
  }

  /** @param {Record<string, Color>} t @returns {Line[]} */
  list(t) {
    /** @param {string} text @returns {Line} */
    const note = (text) => ({ height: 30, draw: () => div().px(16).py(6).text_size(12).text_color(t.muted).child(text) });
    if (!this.all) return this.error ? [] : [note("Reading…")];
    const found = this.all.filter(({ name, pid, comm }) => this.filter.matches(name, `${pid}`, comm)), rows = sorted(found, this.sort).slice(0, MOST).map((process) => this.row(process, t));
    if (!rows.length) return [note(this.filter.nothing())];
    return found.length > MOST ? [...rows, note(`And ${found.length - MOST} more. Use the filter to find one.`)] : rows;
  }

  /** @param {Process} process @param {Record<string, Color>} t */
  question(process, t) {
    const { name, pid } = process, force = this.stuck(process), verb = force ? "Force end" : "End process";
    const detail = force ? "It did not end after the normal signal. It gets no chance to save, so you can lose work." : "It can save and close first. You can lose work that it does not save.";
    return v_flex().id("processes-question").role("alert").accessibility_label(`${verb}: ${name}, process ${pid}? ${detail}`).flex_none().px(16).py(12).gap(8).border_t_1().border_color(t.border).bg(t.raised)
      .child(div().font_medium().child(`${force ? "Force end" : "End"} ${name} (${pid})?`))
      .child(div().text_size(12).line_height("17px").text_color(t.muted).child(detail))
      .child(h_flex().justify_end().gap(8)
        .child(button("processes-cancel", "Cancel", "End nothing", t).bg(t.popover).on_click((_e, cx) => { this.asking = null; this.handle.focus(); cx.notify(); }))
        .child(button("processes-end", verb, `${verb}: ${name}`, t).bg(t.blocked).text_color(DANGER_INK).hover((s) => s.opacity(0.88)).on_click((_e, cx) => { this.handle.focus(); this.end(cx); })));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), { width, height } = overlaySize(this.opened);
    /** @param {Sort} id @param {string} text @param {string} said @param {number} w */
    const sort = (id, text, said, w) => Button.new(`sort-${id}`).selected(this.sort === id).w(w).flex_none().flex().justify_end().rounded(4).cursor_pointer().tooltip(said).accessibility_label(`${said}${this.sort === id ? ", selected" : ""}`)
      .text_color(this.sort === id ? t.foreground : t.muted).when(this.sort === id, (el) => el.font_semibold()).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
      .on_click((_e, cx) => { this.sort = id; cx.notify(); }).child(this.sort === id ? `${text} ↓` : text);
    const said = this.error || this.said;
    return v_flex().id("processes").size_full().max_w(width).max_h(height).min_h(0).overflow_hidden().rounded(8).bg(t.popover).text_color(t.foreground).text_size(13)
      .accessibility_label("Processes").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().flex_none().h(44).pl(16).pr(12).gap(8).items_center()
        .child(div().flex_none().text_size(14).font_semibold().child("Processes"))
        .child(div().flex_1().text_size(12).text_color(t.muted).child(this.all ? `${this.all.length}` : ""))
        .child(this.filter.button(t))
        .child(button("processes-close", "Close", "Close (Esc)", t).on_click(() => closeOverlay(props().overlay))))
      .when(this.filter.open, (el) => el.child(this.filter.field(t)))
      .child(h_flex().flex_none().px(16).pb(4).gap(10).text_size(12).text_color(t.muted)
        .child(div().flex_1().child("Name")).child(div().w(56).flex_none().text_right().child("ID"))
        .child(sort("cpu", "CPU", "Sort by CPU. 100% is one core", 56)).child(sort("memory", "Memory", "Sort by memory", 66)).child(div().w(88).flex_none()))
      .child(this.lines.draw("processes-list", this.list(t), !this.asking && !checking() && (this.filter.typing || this.handle.is_focused()), cx))
      .when(Boolean(said), (el) => el.child(div().id("processes-said").role("status").flex_none().px(16).py(8).text_size(12).text_color(t.muted).child(said)))
      .when(Boolean(this.asking), (el) => el.child(this.question(this.asking, t)));
  }
}
