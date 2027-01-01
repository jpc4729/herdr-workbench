// The frame of Overview, Usage and Work: one or two columns, and where they are scrolled.
import { h_flex, ScrollHandle } from "gpui-base";
import { overview } from "./overview.js";
import { Column, OUT } from "./parts.js";
import { usage } from "./usage.js";
import { work } from "./work.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "../../history/model/pages.js" */
/** @import { Filters } from "../../state/filters.js" */
/** @import { UI } from "../../view/ui.js" */
/** @import { Limits } from "../state/limits.js" */
/** @import { SessionLinks } from "../state/links.js" */
/** @import { Usage } from "../state/usage.js" */
/** @typedef {"overview" | "usage" | "work"} Place */
/** What the pages show and what their controls do. `refresh` reads all numbers again.
 * @typedef {{usage: Usage, filters: Filters, limits: Limits, links: SessionLinks, go: (cx: Context, place: Place) => void, openSession: (cx: Context, row: Selection) => void, openAccounts: (cx: Context) => void, refresh: (cx: Context) => void}} Source */

const PAGES = { overview, usage, work };
/** In px: from which width there are two columns, and from which width the edges are wide, as in the header. */
const TWO_COLUMNS = 900, ROOMY = 960;
const SIDE = 300, GAP = 48;

export class Reports {
  main = ScrollHandle.new();
  side = ScrollHandle.new();

  /** @param {UI} ui @param {Source} source */
  constructor(ui, source) {
    this.ui = ui;
    this.source = source;
  }

  /** Another page or other numbers, from the start. */
  top() {
    this.source.usage.shorten();
    this.main.scroll_to_item(0);
    this.side.scroll_to_item(0);
  }

  /** @param {Place} place @param {number} width */
  render(place, width) {
    const wide = width >= TWO_COLUMNS, pad = width >= ROOMY ? 20 : 12;
    const main = new Column(this.main), aside = wide ? new Column(this.side) : main;
    PAGES[place]({ ui: this.ui, source: this.source, main, aside, below: !wide, width: width - 2 * pad - (wide ? SIDE + GAP : 0) });
    return h_flex().items_stretch().flex_1().min_h(0).min_w(0).px(pad - OUT).gap(GAP - 2 * OUT)
      .child(main.render("report")).when(wide, (el) => el.child(aside.render("report-side", SIDE)));
  }
}
