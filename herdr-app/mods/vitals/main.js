// CPU, RAM and free disk space in the bar. The Processes dialog has its own
// live readings while open. The bar samples only on activity.
import { View, div } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { agents, checking, focused, props, theme, window } from "herdr";
import { ICON, icon } from "../../shared/ui/icon.js";
import { SMALL, focusRing } from "../../shared/ui/look.js";
import { ProcessDialog, openProcesses } from "./dialog.js";
import { LABELS, parts, tip } from "./model.js";
import { readVitals } from "./read.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

const FRESH = 15_000;
const HOVER = 3_000;

/** @param {string} value */
const empty = (value) => LABELS.map((label) => ({ label, value, warn: false }));

export default class Vitals extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {ProcessDialog | null} */
    this.dialog = props()?.overlay ? new ProcessDialog(cx) : null;
    if (this.dialog) return;
    /** @type {ReturnType<typeof empty>} */
    this.shown = empty("");
    this.exact = "";
    this.drawn = "";
    this.error = "";
    this.running = this.closed = false;
    /** @type {boolean} */
    this.hovered = false;
    this.readAt = -Infinity;
    this.follow(cx);
  }

  close() {
    this.closed = true;
    this.dialog?.close();
  }

  // A redraw alone is not activity. The host also redraws on focus, visibility
  // and agent changes, even when the user navigates with the keyboard.
  /** @param {Context} cx */
  follow(cx) {
    if (checking()) return;
    const w = window(), active = w?.visible && w.active, terminal = focused()?.terminal;
    const returned = w?.visible && (!this.visible || (active && !this.active));
    const moved = this.terminal !== terminal;
    this.visible = w?.visible;
    this.active = active;
    this.terminal = terminal;
    if (!this.visible || this.running) return;
    if (returned || moved || (Date.now() - this.readAt >= FRESH && agents().some((a) => a.since > this.readAt))) this.refresh(cx);
  }

  /** @param {Context} cx @param {number} [age] */
  refresh(cx, age = FRESH) {
    const at = Date.now();
    if (this.running || this.closed || at - this.readAt < age || window()?.visible === false) return;
    this.running = true;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // leave render before starting a program
      if (this.closed || window()?.visible === false) {
        this.visible = this.running = false;
        return;
      }
      this.readAt = at;
      const { vitals, error } = await readVitals();
      this.running = false;
      if (this.closed) return;
      const shown = vitals ? parts(vitals) : this.exact ? this.shown : empty("–");
      const changed = error !== this.error || shown.some(({ value, warn }, i) => value !== this.shown[i].value || warn !== this.shown[i].warn);
      this.shown = shown;
      this.error = error;
      if (vitals) this.exact = tip(vitals);
      if ((changed || (this.hovered && this.exact !== this.drawn)) && window()?.visible !== false) cx.notify();
    });
  }

  /** @param {boolean} over @param {Context} cx */
  hover(over, cx) {
    if (this.hovered === over) return;
    this.hovered = over;
    if (!over) return;
    this.refresh(cx, this.error ? 0 : HOVER);
    if (!this.running && this.drawn !== this.exact) cx.notify();
  }

  tip() {
    if (!this.error) return this.exact || "Reading CPU, RAM and disk";
    const last = this.exact ? `\nLast reading\n${this.exact}` : "";
    return `Cannot read CPU, RAM and disk: ${this.error}. Hover to try again.${last}`;
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    this.follow(cx);
    const t = /** @type {Theme} */ (theme()), about = `${this.tip()}\nClick to see the top processes`;
    this.drawn = this.exact;
    const button = focusRing(Button.new("workbench-vitals"), t).w(36).h_full().flex().flex_col().flex_none().items_center().justify_center().gap(4).rounded(4).cursor_pointer()
      .text_size(SMALL).line_height("13px").hover((s) => s.bg(t.hover)).tooltip(about).accessibility_label(about).on_click(() => { openProcesses(); })
      .on_hover((over, cx) => this.hover(over, cx))
      .when(Boolean(this.error), (el) => el.child(icon(ICON.warning).text_color(t.blocked)))
      .children(this.shown.map(({ label, value, warn }) => v_flex().items_center().text_color(warn ? t.blocked : t.muted).child(div().text_color(t.muted).child(label)).child(div().h(13).child(value))));
    return v_flex().size_full().items_center().child(button)
      .on_window_mouse_up("left", (_, cx) => { if (!this.hovered) this.refresh(cx); });
  }
}
