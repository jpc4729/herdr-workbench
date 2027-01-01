// The numbers in the bar. It reads them only on activity: the user comes back or changes terminal, or an agent reports.
import { agents, checking, focused, window } from "herdr";
import { readVitals } from "../data/vitals.js";
import { LABELS, parts, tip } from "../model.js";

/** @import { Context } from "gpui-kit" */

const FRESH = 15_000;
const HOVER = 3_000;

/** @param {string} value */
const empty = (value) => LABELS.map((label) => ({ label, value, warn: false }));

export class Bar {
  shown = empty("");
  exact = ""; // the numbers of the tooltip
  drawn = ""; // and those of the last draw
  error = "";
  running = false;
  hovered = false;
  readAt = -Infinity;
  visible = false;
  active = false;
  /** @type {string | null | undefined} */
  terminal = undefined;

  // Each draw comes here, but a redraw alone is not activity. The host also redraws on focus, visibility
  // and agent changes, even when the user navigates with the keyboard.
  /** @param {Context} cx */
  follow(cx) {
    this.drawn = this.exact;
    if (checking()) return;
    const w = window(), visible = Boolean(w?.visible), active = visible && w.active, terminal = focused()?.terminal;
    const returned = visible && (!this.visible || (active && !this.active)), moved = this.terminal !== terminal;
    Object.assign(this, { visible, active, terminal });
    if (!visible || this.running) return;
    if (returned || moved || (Date.now() - this.readAt >= FRESH && agents().some((a) => a.since > this.readAt))) this.refresh(cx);
  }

  /** @param {Context} cx @param {number} [age] */
  refresh(cx, age = FRESH) {
    const at = Date.now();
    if (this.running || at - this.readAt < age || window()?.visible === false) return;
    this.running = true;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // leave render before starting a program
      if (window()?.visible === false) {
        this.visible = this.running = false;
        return;
      }
      this.readAt = at;
      const { vitals, error } = await readVitals();
      this.running = false;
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
}
