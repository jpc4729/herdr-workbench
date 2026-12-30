// The Mac's vitals in the bar at the left edge: CPU, RAM and the free disk space, each a name over a value. A
// value turns to the blocked color at high use, and the tooltip has the exact numbers.
// One cheap command reads them every 15 s while the window shows, and only a
// visible change redraws; the data is in model.js. A click, or a
// command of the palette, opens a second copy of this mod: the dialog with the top
// processes, which is in dialog.js.

import { View, div } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { exec, props, theme, window, checking } from "herdr";
import { ProcessDialog, openProcesses } from "./dialog.js";
import { SCRIPT, parse, parts, tip } from "./model.js";

/** @import { Color, Context } from "gpui-kit" */

const EVERY = 15_000;
const TIMEOUT = 5000;

export default class Vitals extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {ProcessDialog | null} */
    this.dialog = props()?.overlay ? new ProcessDialog(cx) : null;
    if (this.dialog) return;
    this.vitals = null;
    this.error = null;
    this.running = false;
    /** @type {{ look: string, vitals: ReturnType<typeof parse> }} */
    this.drawn = { look: "", vitals: this.vitals };
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
  }

  close() {
    this.dialog?.close();
  }

  // What the bar shows, to compare with what is drawn.
  look() {
    return this.vitals ? JSON.stringify(parts(this.vitals)) : this.error ?? "";
  }

  // Reads the vitals again, unless a read is still running or the window is hidden.
  /** @param {Context} cx */
  refresh(cx) {
    if (this.running || window()?.visible === false) return;
    this.running = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", SCRIPT], { timeout: TIMEOUT });
        this.vitals = r.code === 0 ? parse(r.stdout) : null;
        this.error = this.vitals ? null : `The vitals command failed: ${r.code === 0 ? "unexpected output" : r.stderr.trim() || `exit ${r.code}`}`;
      } catch (e) {
        this.vitals = null;
        const message = e && typeof e === "object" && "message" in e ? e.message : null;
        this.error = `The vitals command failed: ${message ?? e}`;
      } finally {
        this.running = false;
      }
      if (this.look() !== this.drawn.look) cx.notify();
    });
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.dialog) return this.dialog.render(cx);
    const t = /** @type {Record<string, Color>} */ (theme());
    this.drawn = { look: this.look(), vitals: this.vitals };
    const name = this.vitals ? tip(this.vitals) : this.error ?? "Reading CPU, RAM and disk";
    const more = `${name}\nClick to see the top processes`;
    return Button.new("workbench-vitals").size_full().flex().flex_col().items_center().justify_center().gap(5).rounded(4).cursor_pointer()
      .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent)).hover((s) => s.bg(t.hover))
      .tooltip(more).accessibility_label(more).on_click(() => { openProcesses(); })
      // The tooltip's exact numbers can be older than the last read.
      .on_hover((over, cx) => { if (over && this.vitals !== this.drawn.vitals) cx.notify(); })
      .children(this.vitals ? parts(this.vitals).map(({ label, value, warn }) => v_flex().items_center().text_color(warn ? t.blocked : t.muted)
        .child(div().text_size(11).line_height("13px").text_color(t.dim).child(label))
        .child(div().text_size(12).line_height("13px").child(value))) : [div().text_size(12).text_color(t.dim).child(this.error ? "–" : "")]);
  }
}
