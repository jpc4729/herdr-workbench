// A list that scrolls, with one keyboard behavior in all tabs and panels.
import { div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { RowViewport } from "../repo-spaces/viewport.js";

/** @import { Context, Element } from "gpui-kit" */
/** A place for the arrow keys. `press` is what Enter does there. @typedef {{ id: string, press?: (cx: Context) => void }} Stop */
/** One line of a list. `draw` gets the ID of the stop that the keys chose, and `height` is in px, if it is known. @typedef {{ draw: (chosen: string) => Element, stops?: Stop[], height?: number }} Line */

export const UNIT = 20; // the px of one row of a RowViewport, for lines of different heights
const PAGE = 10; // the stops of a screen, if no height is known

/** The place of the last item that starts at or before `at`, or 0. @template T @param {T[]} items in their order @param {number} at @param {(item: T) => number} start */
export function placeOf(items, at, start) {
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
 * order. If all heights are known, only the lines on screen are drawn. Then give the same `lines` again
 * until one changes, because a session can have thousands.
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
    /** Where each line starts, and the end of the last one. Empty if a height is not known. @type {number[]} */
    this.tops = [];
    /** Where to scroll in the next frame: the line of a stop, or the number of a line. @type {string | number | null} */
    this.target = null;
    this.shown = 0;
  }

  release() {
    this.viewport.pause();
    this.scroll.release();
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

  /** Scroll by a screen, or go on by some stops if no height is known. @param {-1 | 1} by @param {Context} cx */
  page(by, cx) {
    if (!this.tops.length) return this.moveTo(this.index() + by * PAGE, cx);
    const { height } = this.scroll.viewport_size(), top = this.scroll.offset().y;
    this.target = Math.min(this.lines.length - 1, this.lineAt(by < 0 ? top - height : top + 2 * height - 1));
    cx.notify();
  }

  /** @param {Line[]} lines */
  place(lines) {
    this.lines = lines;
    this.stops = lines.flatMap(({ stops = [] }, line) => stops.map((stop) => ({ ...stop, line })));
    this.tops = [];
    if (!lines.every(({ height }) => height)) return;
    let top = 0;
    for (const { height } of lines) {
      this.tops.push(top);
      top += height;
    }
    this.tops.push(top);
  }

  /** @param {string} id @param {Line[]} lines @param {boolean} focused @param {Context} cx */
  draw(id, lines, focused, cx) {
    if (lines !== this.lines) this.place(lines);
    this.chosen = this.stops[this.index()]?.id ?? "";
    const chosen = focused ? this.chosen : "", { scroll, viewport, tops, target } = this, moving = target !== null;
    const list = v_flex().id(id).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll);
    if (moving) this.shown = typeof target === "number" ? target : this.stops.find(({ id }) => id === target)?.line ?? 0;
    this.target = null;
    if (!tops.length) {
      if (moving) scroll.scroll_to_item(this.shown);
      return list.pb(12).children(lines.map(({ draw }) => draw(chosen)));
    }
    const height = tops.at(-1), rows = Math.ceil(height / UNIT), top = tops[this.shown] ?? 0;
    if (moving) scroll.scroll_to_item(0);
    if (moving || rows !== viewport.count) viewport.watch(scroll, cx);
    viewport.count = rows;
    const start = this.lineAt(viewport.first * UNIT), end = Math.min(lines.length, this.lineAt(viewport.end * UNIT) + 1);
    /** @param {Line} line @param {number} i */
    const placed = ({ draw, height }, i) => v_flex().absolute().left(0).right(0).top(tops[start + i]).h(height).child(draw(chosen));
    return watched(list.relative(), viewport, scroll)
      // Only a direct child can be scrolled to, and the shown line can be one that is not drawn yet.
      .child(div().absolute().left(0).top(top).w(1).h(lines[this.shown]?.height ?? 1))
      .child(div().relative().flex_none().h(height + 12).children(lines.slice(start, end).map(placed)));
  }
}
