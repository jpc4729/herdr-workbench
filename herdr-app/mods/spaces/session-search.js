// The search field of the Sessions view and its list of results: the query, the selected result, the keys,
// and the way back to the list from a session that Insights opened. main.js draws them.
import { InputState, ScrollHandle } from "gpui-base";
import { SessionSearch } from "../../shared/search.js";
import { HIT_HEIGHT } from "../../shared/layout.js";
import { RowViewport } from "../../shared/viewport.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Hit } from "../../shared/search.js" */
/** @import { SessionFilter } from "./rows.js" */
/** @typedef {{query: string, sort: SessionSearch["sort"], status: SessionFilter, limit: number, selected: string, first: string, y: number}} ReaderSearch */

export class SidebarSearch {
  // `filter()` is the filter of the live list, `listed()` whether the Sessions view shows, `read(hit)` opens
  // the reader of a session, and `menu(key, cx)` the menu of the result with that key.
  /** @param {{filter: () => SessionFilter, listed: () => boolean, read: (hit: Hit) => void, menu: (key: string, cx: Context) => void}} view */
  constructor(view) {
    this.view = view;
    this.results = new SessionSearch();
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport(HIT_HEIGHT);
    this.focused = false; // whether the field has the keyboard
    this.query = this.input();
    /** @type {ReaderSearch | null} */
    this.reader = null; // the search from which the last session was opened
    /** @type {ReaderSearch | null} */
    this.insights = null; // the same, once Insights shows that session
    /** @type {ReaderSearch & {current: number, height: number} | null} */
    this.restoring = null; // the search whose scroll position the next complete results restore
  }

  close() {
    this.results.close();
    this.query.release();
    this.viewport.pause();
    this.scroll.release();
  }

  // Keep the live list's filter and scroll untouched until the query clears.
  input() {
    const input = InputState.new({ placeholder: "Search sessions" });
    input.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    input.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    input.on("change", (_e, cx) => {
      const query = input.value().trim();
      if (!query) this.results.close();
      else {
        if (!this.results.active || this.results.query !== query) this.viewport.revealed = null;
        this.results.update(cx, query, this.filter());
      }
      cx.notify();
    });
    input.on("submit", (_e, cx) => {
      const hit = this.results.rows.find((hit) => hit.key === this.results.selected);
      if (hit) this.readHit(hit, cx);
    });
    return input;
  }

  /** @param {Context} cx @param {boolean} [refocus] */
  clear = (cx, refocus = true) => {
    this.results.close();
    this.query.set_value("");
    if (refocus) this.query.focus();
    cx.notify();
  };

  // The filter of the results, else the one of the live list, which a new search starts with.
  filter = () => this.results.active ? this.results.status : this.view.filter();

  /** @param {SessionFilter} filter @param {Context} cx */
  chooseFilter(filter, cx) {
    if (filter !== this.results.status) this.viewport.revealed = null;
    this.results.update(cx, this.results.query, filter);
  }

  /** @param {Hit} hit @param {Context} cx */
  readHit(hit, cx) {
    if (!this.view.listed() || this.query.value().trim() !== this.results.query ||
      !this.results.rows.includes(hit)) return;
    this.results.selected = hit.key;
    const { sort, status, limit, selected } = this.results;
    const y = this.scroll.offset().y;
    const first = this.results.rows[Math.floor(y / HIT_HEIGHT)]?.key;
    this.reader = { query: this.query.value(), sort, status, limit, selected, first, y };
    this.view.read(hit);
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

  // A plain scroll handle only reveals a child. Keep its position if the
  // list stayed put. Otherwise reveal the far edge of the saved viewport.
  /** @param {number} activeAt */
  restoreRow(activeAt) {
    const { first, y, height, current } = this.restoring;
    this.restoring = null;
    const rows = this.results.rows;
    const top = rows.findIndex((hit) => hit.key === first);
    if (top < 0) return activeAt;
    if (current === y && top === Math.floor(y / HIT_HEIGHT)) return -1;
    if (current > top * HIT_HEIGHT) return top;
    return Math.min(top + Math.max(0, Math.ceil(height / HIT_HEIGHT) - 1), rows.length - 1);
  }

  /** @param {Context} cx */
  more = (cx) => {
    this.results.next(cx);
    cx.notify();
  };

  /** @param {KeyEvent} e @param {Context} cx */
  key = (e, cx) => {
    const key = e.keystroke;
    if (key === "escape" && this.query.value()) this.clear(cx);
    else if ((key === "down" || key === "up") && this.results.rows.length) {
      const { rows, selected } = this.results;
      const next = rows.findIndex((hit) => hit.key === selected) + (key === "down" ? 1 : -1);
      if (next === rows.length && this.results.more) this.results.next(cx);
      else this.results.selected = rows[Math.max(0, Math.min(next, rows.length - 1))].key;
      cx.notify();
    } else if ((key === "menu" || key === "shift-f10") && this.results.selected) this.view.menu(this.results.selected, cx);
    else return;
    cx.stop_propagation();
  };
}
