// The strip of tabs, which scrolls: how wide each tab is, where it is, and which ones are out of view.
import { Background, PathBuilder, div } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { settings } from "herdr";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @typedef {"left" | "right"} End */
/** The tabs that are out of view at each end, the nearest first. `clear`: the shown tab is at that edge, where a fade would dim its name or its ×.
 * @typedef {{ left: string[], right: string[], clear?: Record<End, boolean> }} Edges */

const FADE = 36;
/** @type {Edges} */
const NONE = { left: [], right: [] };

export class Strip {
  scroll = ScrollHandle.new();
  /** @type {Map<string, number>} */
  widths = new Map();
  /** @type {string[]} */
  ids = [];
  /** The index of the shown tab, or -1. */
  at = -1;
  edges = NONE;
  /** What the last look was for. */
  shape = "";
  /** @type {{ cancel(): void } | null} */
  measuring = null;

  /** Takes the tabs of this render. True if another one shows, or at another place. @param {string[]} ids @param {number} at @param {number} rowWidth @param {Context} cx */
  sync(ids, at, rowWidth, cx) {
    const moved = ids[at] !== this.ids[this.at] || at !== this.at;
    this.ids = ids;
    this.at = at;
    if (moved) this.showTab();
    for (const id of this.widths.keys()) if (!ids.includes(id)) this.widths.delete(id);
    if (!ids.length) {
      this.measuring?.cancel();
      this.measuring = null;
      this.edges = NONE;
    }
    const shape = `${ids}|${ids[at]}|${rowWidth}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.measure(cx);
    }
    return moved;
  }

  /** @param {number} [at] */
  showTab(at = this.at) {
    if (at >= 0) this.scroll.scroll_to_item(at);
  }

  /** @param {string} id @param {number} width in the px of the window @param {Context} cx */
  sized(id, width, cx) {
    this.widths.set(id, width / (Number(settings().zoom) || 1));
    // A rename or a status on this or an earlier tab can push the shown one out.
    if (this.ids.indexOf(id) <= this.at) {
      this.showTab();
      cx.notify();
    }
    this.measure(cx);
  }

  /** The scroll position only settles after layout: look once things have moved. @param {Context} cx */
  measure(cx) {
    if (!this.ids.length || this.measuring) return;
    this.measuring = cx.timer.after(30, (cx) => {
      this.measuring = null;
      const next = this.look();
      if (JSON.stringify(next) === JSON.stringify(this.edges)) return;
      this.edges = next;
      cx.notify();
    });
  }

  /** @returns {Edges} */
  look() {
    const off = this.scroll.offset().x, view = this.scroll.viewport_size().width;
    if (view <= 0) return NONE;
    /** @type {Edges} */
    const edges = { left: [], right: [] };
    let x = 0;
    for (const [at, id] of this.ids.entries()) {
      const width = this.widths.get(id);
      if (width === undefined) return this.edges;
      if (x < off - 1) edges.left.unshift(id);
      else if (x + width > off + view + 1) edges.right.push(id);
      if (at === this.at) edges.clear = { left: x - off < FADE, right: off + view - x - width < FADE };
      x += width;
    }
    return edges;
  }

  /** The hidden tabs at this end that are still open. @param {End} end */
  hidden(end) {
    return this.edges[end].filter((id) => this.ids.includes(id));
  }

  /** Whether a fade says that the strip goes on at this end. @param {End} end */
  fades(end) {
    return this.hidden(end).length > 0 && !this.edges.clear?.[end];
  }

  /** From the start of the strip to a tab, or to the end of the last one without an ID, as it is scrolled. @param {string} [id] */
  placeOf(id) {
    const at = id === undefined ? this.ids.length : this.ids.indexOf(id), before = this.ids.slice(0, at).reduce((sum, other) => sum + (this.widths.get(other) ?? 0), 0);
    return Math.min(Math.max(0, before - this.scroll.offset().x), this.scroll.viewport_size().width);
  }
}

/** @param {End} end @param {Theme} t */
export function fade(end, t) {
  const box = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
  const colors = Background.linear_gradient(end === "left" ? 270 : 90, /** @type {Color} */ (`${t.chrome}00`), t.chrome);
  return div().absolute().top(0).h_full().w(FADE).when(end === "left", (el) => el.left(0)).when(end === "right", (el) => el.right(0))
    .child(window.paint_path(box, colors).absolute().top(0).left(0).size_full());
}
