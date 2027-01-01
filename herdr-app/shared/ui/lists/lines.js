// A list that scrolls, with one keyboard behavior in all tabs and panels.
import { div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { zoom } from "../look.js";
import { RowViewport } from "./viewport.js";

/** @import { Context, Element } from "gpui-kit" */
/** A place for the arrow keys. `press` is what Enter does there. @typedef {{ id: string, press?: (cx: Context) => void }} Stop */
/** One line of a list. `draw` gets the ID of the stop that the keys chose, and `height` is in px, if it is known. @typedef {{ draw: (chosen: string) => Element, stops?: Stop[], height?: number }} Line */

const UNIT = 20; // the px of one row of a RowViewport, for lines of different heights
const KEPT = 40; // the px of a screen that stay after Page Up and Page Down
const GUESS = 40; // the px of a line that no frame has measured

/** The place of the last item that starts at or before `at`, or 0. @template T @param {T[]} items in their order @param {number} at @param {(item: T) => number} start */
function placeOf(items, at, start) {
  let low = 0, high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (start(items[middle]) <= at) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

/** Keeps `viewport` right while the element scrolls. @template {Element} T @param {T} el @param {RowViewport} viewport @param {ScrollHandle} scroll @returns {T} */
export const watched = (el, viewport, scroll) => el.on_size_change((_size, cx) => viewport.watch(scroll, cx)).on_scroll_wheel((_e, cx) => viewport.watch(scroll, cx))
  .on_hover((over, cx) => {
    viewport.hovered = over;
    if (over) viewport.watch(scroll, cx);
  });

/**
 * A list that scrolls. The keys choose a stop by its ID, so the choice stays on it if the lines get another
 * order. Of the lines with a height, only the ones on screen are drawn. If all have one, give the same `lines`
 * again until one changes, because a list can have thousands.
 */
export class Lines {
  constructor() {
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport(UNIT);
    this.chosen = "";
    /** @type {Line[]} */
    this.lines = [];
    /** @type {(Stop & { line: number })[]} */
    this.stops = [];
    /** Where each line starts, and the end of the last one. @type {number[]} */
    this.tops = [];
    /** The measured height of each line without a known one, by its place. @type {number[]} */
    this.sizes = [];
    /** Where to scroll in the next frame: the line of a stop, the number of a line, or a place in px. @type {string | number | { top: number } | null} */
    this.target = null;
    /** The target of the last frame, until the lines before it are measured. @type {Lines["target"]} */
    this.aim = null;
    /** Where the last scroll went. @type {number | { top: number }} */
    this.shown = 0;
    this.moves = 0;
  }

  index() {
    return Math.max(0, this.stops.findIndex(({ id }) => id === this.chosen));
  }

  /** Choose a stop, also one that comes with the next frame. @param {string} id */
  choose(id) {
    this.chosen = this.target = id;
  }

  /** @param {string} key @param {boolean} focused whether the panel itself has the keyboard, and not a button in it @param {Context} cx */
  key(key, focused, cx) {
    if (key === "pageup" || key === "pagedown") {
      this.page(key === "pageup" ? -1 : 1, cx);
      return true;
    }
    const now = this.index(), last = this.stops.length - 1;
    if (key === "enter" || key === "space") {
      if (focused) this.stops[now]?.press?.(cx);
      return focused;
    }
    const to = { up: now - 1, down: now + 1, home: 0, end: last }[key];
    if (to === undefined) return false;
    this.moveTo(to, cx);
    return true;
  }

  /** Choose a stop by its place, or the nearest one. @param {number} to @param {Context} cx */
  moveTo(to, cx) {
    const stop = this.stops[Math.max(0, Math.min(this.stops.length - 1, to))];
    if (!stop) return;
    this.choose(stop.id);
    cx.notify();
  }

  /** @param {number} y */
  lineAt(y) {
    return placeOf(this.tops, y, (top) => top);
  }

  /** Scroll by a screen, also in a line that is higher than it. The choice stays. @param {-1 | 1} by @param {Context} cx */
  page(by, cx) {
    const { height } = this.scroll.viewport_size();
    this.target = { top: this.scroll.offset().y + by * Math.max(height / 2, height - KEPT) };
    cx.notify();
  }

  /** @param {Line[]} lines */
  place(lines) {
    this.lines = lines;
    this.stops = lines.flatMap(({ stops = [] }, line) => stops.map((stop) => ({ ...stop, line })));
    this.measure();
  }

  measure() {
    this.tops = [];
    let top = 0;
    for (const [i, { height }] of this.lines.entries()) {
      this.tops.push(top);
      top += height ?? this.sizes[i] ?? GUESS;
    }
    this.tops.push(top);
  }

  /** A line with no known height, which says how high it is after the frame. @param {number} i @param {string} chosen */
  measured(i, chosen) {
    return v_flex().id(`line-${i}`).flex_none().on_size_change(({ height }, cx) => {
      const size = height / zoom();
      if (size === this.sizes[i]) return;
      this.sizes[i] = size;
      this.measure();
      this.target ??= this.aim;
      cx.notify();
    }).child(this.lines[i].draw(chosen));
  }

  /** Lines with known heights, from `start` to before `end`: only those on screen. @param {number} start @param {number} end @param {string} chosen */
  part(start, end, chosen) {
    const { lines, tops, viewport } = this;
    const first = Math.max(start, this.lineAt(viewport.first * UNIT)), last = Math.min(end, this.lineAt(viewport.end * UNIT) + 1);
    return div().relative().flex_none().h(tops[end] - tops[start]).children(lines.slice(first, last).map(({ draw, height }, i) =>
      v_flex().absolute().left(0).right(0).top(tops[first + i] - tops[start]).h(height).child(draw(chosen))));
  }

  /** Scroll to the part from `top` to `end`. The scroll comes with the frame, so say now which lines to draw in it. @param {number} top @param {number} end */
  reveal(top, end) {
    const { scroll, viewport } = this, { height } = scroll.viewport_size(), { y } = scroll.offset();
    scroll.scroll_to_item(0);
    this.moves++;
    if (!height) return;
    const next = top < y ? top : Math.max(y, end - height);
    viewport.first = Math.max(0, Math.floor(next / UNIT) - 3);
    viewport.end = Math.ceil((next + height) / UNIT) + 3;
  }

  /** @param {string} id @param {Line[]} lines @param {boolean} focused @param {Context} cx */
  draw(id, lines, focused, cx) {
    if (lines !== this.lines) this.place(lines);
    this.chosen = this.stops[this.index()]?.id ?? "";
    const chosen = focused ? this.chosen : "", { scroll, viewport, tops, target } = this, moving = target !== null;
    const list = v_flex().id(id).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll);
    if (moving) this.shown = typeof target === "string" ? this.stops.find(({ id }) => id === target)?.line ?? 0 : target;
    this.target = null;
    this.aim = target;
    const { shown } = this, paged = typeof shown === "object", height = tops.at(-1), rows = Math.ceil(height / UNIT);
    // A line can stand for what belongs to the chosen one above it. Of a part higher than the list, the start shows.
    const top = paged ? Math.max(0, Math.min(shown.top, height - 1)) : tops[Math.min(shown, typeof target === "string" ? this.stops[this.index()]?.line ?? 0 : shown)] ?? 0;
    const end = Math.min(paged ? height : tops[shown + 1] ?? top + 1, top + (scroll.viewport_size().height || height));
    if (moving) this.reveal(top, end);
    viewport.shows(rows, false, scroll, cx);
    const parts = [];
    for (let i = 0, end = 0; i < lines.length; i = end) {
      while (lines[end]?.height) end++;
      if (end > i) parts.push(this.part(i, end, chosen));
      else parts.push(this.measured(end++, chosen));
    }
    return watched(list.relative(), viewport, scroll)
      // Only a direct child can be scrolled to, and the shown line can be one that is not drawn yet. As a new
      // element it reports its size after the frame, when the list has scrolled.
      .child(div().id(`shown-${this.moves}`).on_size_change((_size, cx) => viewport.watch(scroll, cx)).absolute().left(0).top(top).w(1).h(end - top))
      .children(parts).child(div().flex_none().h(12));
  }
}
