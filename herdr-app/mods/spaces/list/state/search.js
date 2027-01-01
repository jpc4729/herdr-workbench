// The search field of the Sessions view and its list of results: the query, the selected result, the keys,
// and the way back to the list from a session that Insights opened. ../view/search.js draws them.
import { InputState, ScrollHandle } from "gpui-base";
import { followTyping } from "../../../../shared/ui/keyboard.js";
import { TWO_LINES } from "../../../../shared/ui/look.js";
import { SessionSearch } from "../../../../shared/sessions/search/search.js";
import { ListViewport } from "./viewport.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { SessionFilter } from "../../model/waiting.js" */
/** @typedef {{query: string, sort: SessionSearch["sort"], status: SessionFilter, limit: number, selected: string, first: string, y: number}} ReaderSearch */

export class SidebarSearch {
  // `filter()` is the filter of the live list, `listed()` whether the Sessions view shows, `read(hit)` opens
  // the reader of a session, and `menu(hit, cx)` the menu of a result.
  /** @param {{filter: () => SessionFilter, listed: () => boolean, read: (hit: Hit) => void, menu: (hit: Hit, cx: Context) => void}} list */
  constructor(list) {
    this.list = list;
    this.results = new SessionSearch();
    this.scroll = ScrollHandle.new();
    this.viewport = new ListViewport(TWO_LINES);
    this.focused = false; // whether the field has the keyboard
    this.query = this.input();
    /** @type {ReaderSearch | null} */
    this.reader = null; // the search from which the last session was opened
    /** @type {ReaderSearch | null} */
    this.insights = null; // the same, once Insights shows that session
    /** @type {ReaderSearch & {current: number, height: number} | null} */
    this.restoring = null; // the search whose scroll position the next complete results restore
  }

  // Keep the live list's filter and scroll untouched until the query clears.
  input() {
    const input = InputState.new({ placeholder: "Search sessions" });
    followTyping(input, (typing) => { this.focused = typing; });
    input.on("change", (_e, cx) => {
      const query = input.value().trim();
      if (!query) this.results.close();
      else {
        if (!this.results.active || this.results.query !== query) this.viewport.revealAgain();
        this.results.update(cx, query, this.filter());
      }
      cx.notify();
    });
    input.on("submit", (_e, cx) => {
      if (this.chosen) this.readHit(this.chosen, cx);
    });
    return input;
  }

  get chosen() {
    return this.results.rows.find((hit) => hit.key === this.results.selected);
  }

  /** @param {Context} cx @param {boolean} [refocus] */
  clear = (cx, refocus = true) => {
    this.results.close();
    this.query.set_value("");
    if (refocus) this.query.focus();
    cx.notify();
  };

  /** Its button goes away, and GPUI would drop the keyboard. @param {Context} cx */
  retry(cx) {
    this.query.focus();
    this.results.retry(cx);
  }

  // The filter of the results, else the one of the live list, which a new search starts with.
  filter = () => this.results.active ? this.results.status : this.list.filter();

  /** @param {SessionFilter} filter @param {Context} cx */
  chooseFilter(filter, cx) {
    if (filter !== this.results.status) this.viewport.revealAgain();
    this.results.update(cx, this.results.query, filter);
  }

  // A result can leave between the draw and the click.
  /** @param {Hit} hit */
  current(hit) {
    return this.list.listed() && this.query.value().trim() === this.results.query && this.results.rows.includes(hit);
  }

  /** Shows an open session or resumes a saved one. @param {Hit} hit @param {Context} cx */
  showHit(hit, cx) {
    if (!this.current(hit)) return;
    this.results.select(hit.key);
    this.results.clearFailure();
    this.results.resume(cx, hit, (cx) => cx.notify());
    cx.notify();
  }

  /** @param {Hit} hit @param {Context} cx */
  readHit(hit, cx) {
    if (!this.current(hit)) return;
    this.results.select(hit.key);
    const { sort, status, limit, selected } = this.results;
    const y = this.scroll.offset().y;
    const first = this.results.rows[this.rowAt(y)]?.key;
    this.reader = { query: this.query.value(), sort, status, limit, selected, first, y };
    this.list.read(hit);
    cx.notify();
  }

  // Opening another reader beside Insights must not replace its return point.
  remember() {
    this.insights = this.reader;
    this.reader = null;
  }

  // Shows the remembered search again. The view must show already.
  /** @param {Context} cx */
  goBack(cx) {
    const saved = this.insights;
    this.insights = null;
    this.results.open(cx, saved.query.trim(), saved.status, saved.sort, saved);
    this.restoring = { ...saved, current: this.scroll.offset().y, height: this.scroll.viewport_size().height };
    this.query.set_value(saved.query);
    this.query.focus();
  }

  // Another query, selection, order or filter ends the restore.
  checkRestore() {
    const { restoring, results } = this;
    if (restoring && (!results.active || results.query !== restoring.query.trim() || results.selected !== restoring.selected
      || results.sort !== restoring.sort || results.status !== restoring.status)) this.restoring = null;
  }

  /** The index of the result at `y`. Those with an excerpt are higher. @param {number} y */
  rowAt(y) {
    const tops = this.viewport.tops ?? [0], at = tops.findIndex((top) => top > y);
    return Math.max(0, (at < 0 ? tops.length : at) - 1);
  }

  // A plain scroll handle only reveals a child. Keep its position if the
  // list stayed put. Otherwise reveal the far edge of the saved viewport.
  /** @param {number} activeAt */
  restoreRow(activeAt) {
    const { first, y, height, current } = this.restoring;
    this.restoring = null;
    const rows = this.results.rows;
    const top = rows.findIndex((hit) => hit.key === first);
    if (top < 0) return activeAt;
    const start = this.viewport.tops[top];
    if (current === y && top === this.rowAt(y)) return -1;
    if (current > start) return top;
    return Math.max(top, Math.min(this.rowAt(start + height - 1), rows.length - 1));
  }

  /** @param {Context} cx */
  more = (cx) => {
    this.results.next(cx);
    cx.notify();
  };

  /** @param {KeyEvent} e @param {Context} cx */
  key = (e, cx) => {
    const key = e.keystroke, hit = this.chosen;
    if (key === "escape" && this.query.value()) this.clear(cx);
    else if ((key === "down" || key === "up") && this.results.rows.length) {
      const { rows, selected } = this.results;
      const next = rows.findIndex((hit) => hit.key === selected) + (key === "down" ? 1 : -1);
      if (next === rows.length && this.results.more) this.results.next(cx);
      else this.results.select(rows[Math.max(0, Math.min(next, rows.length - 1))].key);
      cx.notify();
    } else if ((key === "menu" || key === "shift-f10") && hit) this.list.menu(hit, cx);
    else if (key === "cmd-enter" && hit) { if (!e.is_held) this.showHit(hit, cx); }
    else return;
    cx.stop_propagation();
  };
}
