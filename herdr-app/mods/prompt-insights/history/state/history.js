// The history of prompts: its two lists, the search in them and what is open.
import { InputState, ScrollHandle } from "gpui-base";
import { returnToSearch } from "../../../../shared/window/insights.js";
import { Detail } from "./detail.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { Filters } from "../../state/filters.js" */
/** @import { Row, Scope, Selection, View } from "../model/pages.js" */
/** @import { Pages } from "./pages.js" */
/** What a search opened, and how it goes on when the user comes back. @typedef {{ caller: "popup" | "sidebar", restore: Record<string, unknown>, target: Selection | null }} Entry */
/** `focus` gives a control the keyboard. `toWork` shows the section Work again, with the keyboard on the session, and `indexed` runs after the search index of this computer changed. @typedef {{ focus: (id: string) => void, pages: Pages, filters: Filters, toWork: (row: Selection, cx: Context) => void, indexed: (cx: Context) => void }} Source */

/** @type {Record<View, string>} */
export const LISTS = { prompts: "Prompts", sessions: "Sessions" };
/** @param {string} name @returns {name is View} */
export const isList = (name) => Object.hasOwn(LISTS, name);

const PAUSE = 300; // ms after the last key

export class History {
  scroll = ScrollHandle.new();
  /** One field for each list, because the text in an empty one cannot change. */
  queries = /** @type {Record<View, InputState>} */ (Object.fromEntries(Object.entries(LISTS).map(([list, name]) =>
    [list, InputState.new({ placeholder: `Search ${name.toLowerCase()}` })])));
  /** @type {Entry | null} */
  entry = null;
  /** The session that Work opened. Back returns to its row. @type {Selection | null} */
  visit = null;
  /** The control that opened the page about missing history, or "" while it is closed. */
  gaps = "";

  /** @param {Source} source */
  constructor({ focus, pages, filters, toWork, indexed }) {
    this.focus = focus;
    this.pages = pages;
    this.filters = filters;
    this.toWork = toWork;
    this.detail = new Detail(focus);
    this.indexed = indexed;
    for (const input of Object.values(this.queries)) {
      input.on("change", (_e, cx) => {
        const text = input.value();
        cx.timer.after(PAUSE, (cx) => { if (text === this.query.value()) this.search(cx); });
        cx.notify();
      });
      input.on("submit", (_e, cx) => this.search(cx));
    }
  }

  get list() {
    return this.pages.view;
  }

  get query() {
    return this.queries[this.list];
  }

  /** The list does not have what the field says yet. */
  get pending() {
    return this.query.value() !== this.pages.scope.q;
  }

  /** The result that a search opened cannot be shown. */
  get failedHit() {
    return !!this.entry && (!this.entry.target || this.entry.target === this.pages.selected && !!this.detail.failed);
  }

  get canBrowse() {
    return !this.pages.unavailable && !this.failedHit;
  }

  /** Whether Back has somewhere to go. */
  get inside() {
    return !!(this.gaps || this.entry || this.pages.selected);
  }

  /** The history of a machine is another one now. @param {Context} cx @param {string} machine */
  changed(cx, machine) {
    if (machine === this.detail.row?.machine) this.detail.verify(cx);
    if (!machine) this.indexed(cx);
  }

  /** Only the selected row is open, and only while its machine is there. @param {Context} cx */
  settle(cx) {
    const { pages, detail } = this;
    pages.sync(cx);
    if (detail.row && (pages.unavailable || detail.row !== pages.selected)) detail.close();
  }

  /** From a search. @param {Context} cx @param {{ caller: Entry["caller"], hit?: Omit<Hit, "excerpt">, restore?: Record<string, unknown> }} opening */
  enter(cx, { caller, hit, restore }) {
    this.gaps = "";
    for (const input of Object.values(this.queries)) input.set_value("");
    this.pages.init(cx, this.filters.scope, hit);
    const target = this.pages.selected;
    this.entry = { caller, restore, target };
    if (target) this.open(cx, target);
    else this.focus("back");
  }

  /** @param {Context} cx @param {View} list */
  show(cx, list) {
    const text = this.query.value();
    this.gaps = "";
    if (this.failedHit) this.entry = null; // it would stand in place of the list
    this.pages.setView(cx, list);
    this.query.set_value(text);
    this.search(cx);
    this.focus("views");
  }

  /** @param {Context} cx @param {Selection} row of Work */
  openSession(cx, row) {
    this.show(cx, "sessions");
    this.visit = row;
    this.open(cx, row);
  }

  /** @param {Context} cx @param {Selection} row */
  open(cx, row) {
    this.pages.select(row);
    this.detail.open(cx, row, this.list);
    this.focus("back");
  }

  /** @param {Context} cx */
  search(cx) {
    this.filter(cx, { q: this.query.value() });
    cx.notify();
  }

  /** @param {Context} cx @param {Partial<Scope>} patch */
  filter(cx, patch) {
    this.pages.filter(cx, patch);
    this.scroll.scroll_to_item(0);
  }

  /** @param {Context} cx */
  clearSearch(cx) {
    this.query.set_value("");
    this.focus("query");
    this.search(cx);
  }

  /** A press can come before the list changed. @param {Context} cx @param {Row} row */
  inspect(cx, row) {
    if (!this.pending && this.pages.rows.includes(row)) this.open(cx, row);
  }

  /** @param {Context} cx @param {1 | -1} delta */
  page(cx, delta) {
    this.pages.page(cx, delta);
    this.focus("views");
    this.scroll.scroll_to_item(0);
  }

  /** What is missing in the history, in place of the open prompt. @param {string} opener */
  showGaps(opener) {
    this.detail.resetCopy();
    this.gaps = opener;
  }

  /** One step out. @param {Context} cx @param {string} focused the control with the keyboard */
  back(cx, focused) {
    const { selected } = this.pages;
    if (this.gaps) {
      const { gaps } = this;
      this.gaps = "";
      this.focus(gaps);
    } else if (focused === "query" && this.query.value() && this.canBrowse) this.clearSearch(cx);
    else if (selected && this.canBrowse && this.detail.back()) return;
    else if (this.entry && (!selected || selected === this.entry.target)) this.toSearch();
    else if (selected) this.leaveRow(cx);
  }

  toSearch() {
    const { caller, restore } = this.entry;
    this.entry = null;
    this.pages.select(null);
    this.focus("views"); // now, because the next draw could take the keyboard from the search
    returnToSearch(caller, restore);
  }

  /** @param {Context} cx */
  leaveRow(cx) {
    const { selected: row } = this.pages;
    this.pages.select(null);
    if (row === this.visit) this.toWork(row, cx);
    else this.focus(`row-${row.key}`);
  }
}
