// The dialog with the top processes, which a click on the vitals or a command opens. To end one, it asks first.
import { v_flex } from "gpui-base";
import { checking, closeOverlay, props, theme } from "herdr";
import { dialogFrame, dialogTitle } from "../../../../shared/ui/layout/dialog.js";
import { Filter } from "../../../../shared/ui/lists/filter.js";
import { Lines } from "../../../../shared/ui/lists/lines.js";
import { badge } from "../../../../shared/ui/layout/panel.js";
import { overlaySize } from "../../../../shared/ui/layout/popup.js";
import { keyOf } from "../model.js";
import { ProcessList } from "../state/processes.js";
import { SIDE, heading, message, note, nothing, question, row, totals } from "./parts.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Process } from "../model.js" */

const MOST = 100; // rows
export const SIZE = { width: 580, height: 560 }; // also in mod.json, for the command
const SHORT = 360; // a dialog below this height has no room for the totals

export class ProcessDialog {
  /** @param {Context} cx */
  constructor(cx) {
    this.opened = overlaySize(SIZE);
    this.handle = cx.focus_handle();
    this.list = new ProcessList();
    this.lines = new Lines();
    this.filter = new Filter({ name: "processes", lines: this.lines, back: () => this.handle.focus() });
    if (checking()) return;
    this.handle.focus();
    this.list.start(cx);
  }

  /** @param {Process} process @param {Context} cx */
  ask(process, cx) {
    if (!this.list.ask(process)) return;
    this.lines.choose(keyOf(process)); // its row stays in view above the question
    this.handle.focus(); // Enter and Escape are for the question now
    cx.notify();
  }

  /** @param {Context} cx */
  cancel(cx) {
    this.list.cancel();
    this.handle.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  end(cx) {
    this.handle.focus();
    this.list.end(cx);
  }

  /** Whether the question used the key. @param {KeyEvent} event @param {Context} cx */
  answer({ key, is_held }, cx) {
    if (key === "escape") this.cancel(cx);
    // Enter that is held since the list must not answer. A button that has the keyboard presses itself.
    else if (key !== "enter" || !this.handle.is_focused()) return false;
    else if (!is_held && this.list.answerable) this.end(cx);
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
    if (this.list.asking ? this.answer(event, cx) : this.move(event, cx)) cx.stop_propagation();
  }

  /** @param {Theme} t @returns {Line[]} */
  rows(t) {
    const { all, failed, asking } = this.list;
    if (!all) return [nothing(failed, t)];
    const found = this.filter.query() ? all.filter(({ name, pid, comm }) => this.filter.matches(name, `${pid}`, comm)) : all;
    if (!found.length) return [note(this.filter.nothing(), t)];
    const asked = asking && keyOf(asking);
    const rows = found.slice(0, MOST).map((process) => row(process, this.list.state(process), asked, (cx) => this.ask(process, cx), t));
    return found.length > MOST ? [...rows, note(`And ${found.length - MOST} more. Use the filter to find one.`, t)] : rows;
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { width, height } = overlaySize(this.opened), { all, asking, sort, failed, vitals } = this.list;
    this.list.drawn();
    const focused = !asking && !checking() && (this.filter.typing || this.handle.is_focused());
    const old = failed && all ? "Cannot read the processes, so this list is old. Trying again…" : "", said = this.list.said || old;
    return dialogFrame("processes", t, { tight: width < 390 }).max_w(width).max_h(height).overflow_hidden()
      .accessibility_label("Processes").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(dialogTitle("Processes", () => closeOverlay(props().overlay), t, { extras: [...all ? [badge(`${all.length} processes`, t)] : [], this.filter.button(t)] }))
      .when(height >= SHORT, (el) => el.child(totals(vitals, t)))
      .when(this.filter.open, (el) => el.child(this.filter.field(t, "dialog")))
      .child(v_flex().flex_1().min_h(0).gap(4)
        .child(heading(sort ?? "cpu", (sort, cx) => this.list.order(sort, cx), t))
        // The color of a row covers the space beside its text.
        .child(v_flex().flex_1().min_h(0).mx(-SIDE).child(this.lines.draw("processes-list", this.rows(t), focused, cx))))
      .when(Boolean(said), (el) => el.child(message(said, !this.list.said, t)))
      .when(Boolean(asking), (el) => el.child(question(asking, this.list.state(asking) === "stuck", { cancel: (cx) => this.cancel(cx), end: (cx) => this.end(cx) }, t)));
  }
}
