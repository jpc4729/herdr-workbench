// Where the pane is in its page: the room that it has, the stops of the keys, and the place where the user left each document.
import { ScrollHandle } from "gpui-base";
import { remember } from "../../../shared/storage/saved-sets.js";
import { zoom } from "../../../shared/ui/look.js";

/** @import { Context } from "gpui-kit" */
/** @import { Artifact } from "../model.js" */
/** @import { Page } from "./drawing.js" */

const LINE = 40; // the px of one step of the up and down keys, which is longer in a very long page

/** The same for each save of one document. @param {Artifact} artifact */
const keyOf = ({ owner: { tool, profile, id }, name }) => JSON.stringify([tool, profile, id, name]);

export class PageScroll {
  handle = ScrollHandle.new();
  /** In px of this mod. */
  room = { width: 0, height: 0 };
  /** @type {Map<string, number>} */
  places = new Map();
  /** The document of the shown page. */
  open = "";
  /** From the top of the page to each place that the keys scroll to. @type {number[]} */
  stops = [];

  /** @param {{ width: number, height: number }} size in px of the window @param {Context} cx */
  measure(size, cx) {
    const width = Math.floor(size.width / zoom()), height = Math.floor(size.height / zoom());
    if (width === this.room.width && height === this.room.height) return;
    this.room = { width, height };
    cx.notify();
  }

  /** How much larger the pane is than the drawing, until there is a new one. @param {Page} page */
  grown({ drawing }) {
    return this.room.width / drawing.width;
  }

  /** Call in `render`. A document that comes back is where the user left it. A new save of the shown one changes nothing. @param {Page | null} page @param {boolean} waits without a page: its document has no drawing yet */
  show(page, waits) {
    const last = page && Math.max(0, page.drawing.height * this.grown(page) - this.room.height), count = Math.min(500, Math.ceil(last / LINE));
    this.stops = page && this.room.height > 0 ? Array.from({ length: count + 1 }, (_, i) => count ? i * last / count : 0) : [];
    const { open, places } = this, now = page ? keyOf(page.artifact) : "";
    if (now === open || !page && waits) return;
    if (open) remember(places, open, this.handle.offset().y);
    this.open = now;
    if (now) this.goTo(places.get(now) ?? 0);
  }

  /** Go to the stop nearest to `top`, or some stops from it. @param {number} top @param {number} by */
  goTo(top, by = 0) {
    const { stops } = this, at = stops.reduce((best, one, i) => Math.abs(one - top) < Math.abs(stops[best] - top) ? i : best, 0);
    if (stops.length) this.handle.scroll_to_item(Math.max(0, Math.min(stops.length - 1, at + by)) + 1); // after the page itself
  }

  /** Whether the key scrolls. @param {string} key */
  key(key) {
    const step = this.stops[1] || LINE, page = Math.max(1, Math.floor(this.room.height / step) - 1), all = this.stops.length;
    const by = { up: -1, down: 1, pageup: -page, pagedown: page, space: page, home: -all, end: all }[key];
    if (by === undefined) return false;
    this.goTo(this.handle.offset().y, by);
    return true;
  }
}
