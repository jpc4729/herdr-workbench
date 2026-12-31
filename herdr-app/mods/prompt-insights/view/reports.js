// The frame of Overview, Usage and Work: one or two columns, and what the user chose in them. pages/ draws each page.
import { h_flex, ScrollHandle } from "gpui-base";
import { overview } from "../pages/overview.js";
import { Column, OUT } from "../pages/view/parts.js";
import { usage } from "../pages/usage.js";
import { work } from "../pages/work.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "../data/metrics.js" */
/** @import { Breakdown } from "../pages/usage.js" */
/** @import { Group } from "../pages/work.js" */
/** @import { UI } from "./ui.js" */
/** @import { Limits, SessionLinks, Usage } from "../data/usage.js" */
/** @typedef {"overview" | "usage" | "work"} Place */
/** What the pages show and what their controls do. `refresh` reads all numbers again.
 * @typedef {{usage: Usage, limits: Limits, links: SessionLinks, go: (cx: Context, place: Place) => void, openSession: (cx: Context, row: Selection) => void, openAccounts: (cx: Context) => void, refresh: (cx: Context) => void}} Source */

const PAGES = { overview, usage, work };
/** In px: from which width there are two columns, and from which width the edges are wide, as in the header. */
const TWO_COLUMNS = 900, ROOMY = 960;
const SIDE = 300, GAP = 48;

export class Reports {
  main = ScrollHandle.new();
  side = ScrollHandle.new();
  /** @type {Breakdown} */
  breakdown = "project";
  /** @type {Group} */
  workBy = "project";
  /** The lists that show all rows. @type {Set<string>} */
  open = new Set();

  /** @param {UI} ui @param {Source} source */
  constructor(ui, source) {
    this.ui = ui;
    this.source = source;
  }

  close() {
    this.main.release();
    this.side.release();
  }

  top() {
    this.open.clear();
    this.main.scroll_to_item(0);
    this.side.scroll_to_item(0);
  }

  /** @param {Place} place @param {number} width */
  render(place, width) {
    const wide = width >= TWO_COLUMNS, pad = width >= ROOMY ? 20 : 12;
    const main = new Column(this.main), aside = wide ? new Column(this.side) : main;
    PAGES[place]({ ui: this.ui, source: this.source, view: this, main, aside, below: !wide, width: width - 2 * pad - (wide ? SIDE + GAP : 0) });
    return h_flex().items_stretch().flex_1().min_h(0).min_w(0).px(pad - OUT).gap(GAP - 2 * OUT)
      .child(main.render("report")).when(wide, (el) => el.child(aside.render("report-side", SIDE)));
  }
}
