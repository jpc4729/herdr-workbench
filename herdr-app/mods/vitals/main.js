// The Mac's vitals in the bar at the left edge: CPU, RAM and the free disk space, each a name over a value. A
// value turns to the blocked color at high use, and the tooltip has the exact numbers.
// One cheap command reads them every 15 s while the window shows, and only a
// visible change redraws; the data is in model.js. A click, or a
// command of the palette, opens a second copy of this mod: the dialog with the top
// processes, which is in dialog.js.

import { View, div } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { checking, props, theme, window } from "herdr";
import { ICON, icon } from "../../shared/ui/icon.js";
import { SMALL, focusRing } from "../../shared/ui/look.js";
import { ProcessDialog, openProcesses } from "./dialog.js";
import { LABELS, parts, tip } from "./model.js";
import { readVitals } from "./read.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Reading } from "./model.js" */

const EVERY = 15_000;

export default class Vitals extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {ProcessDialog | null} */
    this.dialog = props()?.overlay ? new ProcessDialog(cx) : null;
    if (this.dialog) return;
    /** @type {Reading | null} */
    this.vitals = null;
    this.error = "";
    this.running = false;
    /** @type {{ look: string, vitals: Reading | null }} */
    this.drawn = { look: "", vitals: null };
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
  }

  close() {
    this.dialog?.close();
  }

  // What the bar shows, to compare with what is drawn.
  look() {
    return this.vitals ? JSON.stringify(parts(this.vitals)) : this.error;
  }

  // Reads the vitals again, unless a read is still running or the window is hidden.
  /** @param {Context} cx */
  refresh(cx) {
    if (this.running || window()?.visible === false) return;
    this.running = true;
    cx.spawn(async (cx) => {
      ({ vitals: this.vitals, error: this.error } = await readVitals());
      this.running = false;
      if (this.look() !== this.drawn.look) cx.notify();
    });
  }

  tip() {
    if (this.vitals) return tip(this.vitals);
    return this.error ? `Cannot read CPU, RAM and disk: ${this.error}. Tries again every ${EVERY / 1000} s.` : "Reading CPU, RAM and disk";
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    const t = /** @type {Theme} */ (theme()), about = `${this.tip()}\nClick to see the top processes`;
    this.drawn = { look: this.look(), vitals: this.vitals };
    const shown = this.vitals ? parts(this.vitals) : LABELS.map((label) => ({ label, value: this.error ? "–" : "", warn: false }));
    const button = focusRing(Button.new("workbench-vitals"), t).w(36).h_full().flex().flex_col().flex_none().items_center().justify_center().gap(4).rounded(4).cursor_pointer()
      .text_size(SMALL).line_height("13px").hover((s) => s.bg(t.hover)).tooltip(about).accessibility_label(about).on_click(() => { openProcesses(); })
      // The tooltip's exact numbers can be older than the last read.
      .on_hover((over, cx) => { if (over && this.vitals !== this.drawn.vitals) cx.notify(); })
      .when(Boolean(this.error), (el) => el.child(icon(ICON.warning).text_color(t.blocked)))
      .children(shown.map(({ label, value, warn }) => v_flex().items_center().text_color(warn ? t.blocked : t.muted).child(div().text_color(t.muted).child(label)).child(div().h(13).child(value))));
    // Each button of the bar has space at its sides.
    return v_flex().size_full().items_center().child(button);
  }
}
