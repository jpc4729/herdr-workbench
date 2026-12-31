// The history of prompts: its four lists, the search in them and what is open. What it does is here, and view/page.js draws it.
import { InputState, ScrollHandle } from "gpui-base";
import { returnToSearch } from "../../../shared/window/insights.js";
import { grouped } from "../data/streams.js";
import { Patterns } from "../view/patterns.js";
import { Detail } from "./detail.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "../../../shared/sessions/request.js" */
/** @import { Insights, Pattern, Row, Selection, View as Section } from "../data/metrics.js" */
/** @import { UI } from "../view/ui.js" */
/** @import { Filters } from "./filters.js" */
/** @typedef {Exclude<Section, "overview">} List */
/** What a search opened, and how it goes on when the user comes back. @typedef {{ caller: "popup" | "sidebar", restore: Record<string, unknown>, target: Selection | null }} Entry */
/** `toWork` shows the section Work again, with the keyboard on the session, and `indexed` runs after the search index of this computer changed. @typedef {{ model: Insights, filters: Filters, toWork: (row: Selection, cx: Context) => void, indexed: (cx: Context) => void }} Source */

/** @type {Record<List, string>} */
export const LISTS = { prompts: "Prompts", sessions: "Sessions", patterns: "Patterns", recommendations: "Recommendations" };
/** @param {string} name @returns {name is List} */
export const isList = (name) => Object.hasOwn(LISTS, name);

const PAUSE = 300; // ms after the last key

export class History {
  detail = new Detail();
  patterns = new Patterns();
  scroll = ScrollHandle.new();
  /** One field for each list, because the text in an empty one cannot change. */
  queries = /** @type {Record<List, InputState>} */ (Object.fromEntries(Object.entries(LISTS).map(([list, name]) =>
    [list, InputState.new({ placeholder: `Search ${name.toLowerCase()}` })])));
  /** @type {Entry | null} */
  entry = null;
  /** The session that Work opened. Back returns to its row. @type {Selection | null} */
  visit = null;
  /** The control that opened the page about missing history, or "" while it is closed. */
  gaps = "";
  closed = false;

  /** @param {UI} ui @param {Source} source */
  constructor(ui, { model, filters, toWork, indexed }) {
    this.ui = ui;
    this.model = model;
    this.filters = filters;
    this.toWork = toWork;
    model.onHistoryChange = (cx, machine) => {
      if (machine === this.detail.row?.machine) this.detail.verify(cx);
      if (!machine) indexed(cx);
    };
    for (const input of Object.values(this.queries)) {
      input.on("change", (_e, cx) => {
        const text = input.value();
        cx.timer.after(PAUSE, (cx) => { if (!this.closed && input === this.query && text === input.value()) this.search(cx); });
        cx.notify();
      });
      input.on("submit", (_e, cx) => this.search(cx));
    }
  }

  close() {
    this.closed = true;
    this.entry = this.visit = null;
    this.detail.close();
    this.patterns.close();
    this.scroll.release();
    for (const input of Object.values(this.queries)) input.release();
  }

  get list() {
    return /** @type {List} */ (isList(this.model.view) ? this.model.view : "prompts");
  }

  get query() {
    return this.queries[this.list];
  }

  get grouped() {
    return grouped(this.model.view);
  }

  /** The rows of the prompts or sessions in view, also those of an open pattern. */
  get rows() {
    return this.model.pattern ? this.model.examples : this.model.rows;
  }

  /** The list does not have what the field says yet. */
  get pending() {
    return this.query.value() !== this.model.scope.q;
  }

  /** The result that a search opened cannot be shown. */
  get failedHit() {
    return !!this.entry && (!this.entry.target || this.entry.target === this.model.selected && !!this.detail.failed);
  }

  get canBrowse() {
    return !this.model.unavailable && !this.failedHit;
  }

  /** Whether Back has somewhere to go. */
  get inside() {
    return !!(this.gaps || this.entry || this.model.selected || this.model.pattern);
  }

  /** What changed since the last frame can end what is open. @param {Context} cx */
  settle(cx) {
    const { model: m, detail, patterns } = this;
    m.sync(cx);
    if (m.unavailable && detail.row) detail.close();
    // Refresh can invalidate a pattern or replace the selected turn while its reader is open.
    if (!m.unavailable && this.grouped && m.selected && !m.evidenceLoading && (m.patternError || !m.examples.some((row) => row.key === m.selected.key))) this.deselect();
    if (!this.closed && (!m.pattern || m.unavailable || m.patternError || m.pattern.feedback === "dismissed")) patterns.clearRule();
  }

  /** From a search, with the default filters. @param {Context} cx @param {{ caller: Entry["caller"], hit?: Omit<Hit, "excerpt">, restore?: Record<string, unknown> }} opening */
  enter(cx, { caller, hit, restore }) {
    this.detail.close();
    this.visit = null;
    this.gaps = "";
    for (const input of Object.values(this.queries)) input.set_value("");
    this.model.init(cx, hit ?? null);
    const target = this.model.selected;
    this.entry = { caller, restore, target };
    if (target && !this.model.unavailable) this.detail.open(cx, target, this.model.view);
    this.ui.focused = "back";
  }

  /** @param {Context} cx @param {List} list */
  show(cx, list) {
    const text = this.query.value();
    this.gaps = "";
    this.deselect();
    if (this.model.pattern) this.model.choosePattern(cx, null);
    this.model.setView(cx, list);
    this.query.set_value(text);
    this.search(cx);
    this.ui.focus("views");
    this.scroll.scroll_to_item(0);
  }

  /** @param {Context} cx @param {Selection} row of Work */
  openSession(cx, row) {
    this.show(cx, "sessions");
    this.entry = null;
    this.visit = row;
    this.model.select(row);
    if (!this.model.unavailable) this.detail.open(cx, row, "sessions");
    this.ui.focus("back");
  }

  /** @param {Context} cx */
  search(cx) {
    const q = this.query.value();
    if (q !== this.model.scope.q) {
      this.deselect();
      this.model.filter(cx, { q });
      this.scroll.scroll_to_item(0);
    }
    cx.notify();
  }

  /** @param {Context} cx */
  clearSearch(cx) {
    this.query.set_value("");
    this.ui.focus("query");
    this.search(cx);
  }

  deselect() {
    if (!this.model.selected) return;
    this.detail.close();
    this.model.select(null);
  }

  /** @param {Context} cx @param {Row} row */
  inspect(cx, row) {
    const m = this.model;
    if (m.unavailable || this.pending || !this.rows.includes(row)) return;
    this.deselect();
    m.select(row);
    this.detail.open(cx, row, m.view === "prompts" || m.pattern ? "prompts" : "sessions");
    this.ui.focus("back");
  }

  /** @param {Context} cx @param {Pattern} pattern */
  openPattern(cx, pattern) {
    if (this.pending || !this.model.patterns.includes(pattern)) return;
    this.deselect();
    this.patterns.open(cx, this.model, pattern);
    this.ui.focus("back");
  }

  /** @param {Context} cx @param {number} delta */
  page(cx, delta) {
    this.deselect();
    this.model.page(cx, delta);
    this.ui.focus("views");
    this.scroll.scroll_to_item(0);
  }

  /** What is missing in the history. @param {string} opener */
  showGaps(opener) {
    this.gaps = opener;
    this.ui.focus("back");
  }

  /** One step out. @param {Context} cx */
  back(cx) {
    const { model: m, ui } = this;
    if (this.gaps) {
      const { gaps } = this;
      this.gaps = "";
      ui.focus(gaps);
    } else if (ui.focused === "query" && this.query.value() && this.canBrowse) this.clearSearch(cx);
    else if (m.selected && this.canBrowse && this.detail.back(cx, ui)) return;
    else if (m.pattern && (!m.selected || m.unavailable)) this.leavePattern(cx);
    else if (this.entry && (!m.selected || m.selected === this.entry.target)) this.toSearch();
    else if (m.selected) this.leaveRow(cx);
  }

  /** @param {Context} cx */
  leavePattern(cx) {
    const { model: m, ui, patterns } = this;
    if (!m.unavailable && !m.patternError && patterns.alternate) return patterns.toggle(ui, m);
    const { key } = m.pattern;
    this.deselect();
    m.choosePattern(cx, null);
    ui.focus(m.patterns.some((pattern) => pattern.key === key) ? `pattern-${key}` : "views");
  }

  toSearch() {
    const { caller, restore } = this.entry;
    this.entry = null;
    this.deselect();
    this.ui.focus("views");
    returnToSearch(caller, restore);
  }

  /** @param {Context} cx */
  leaveRow(cx) {
    const { model: m, ui } = this, row = m.selected, { failed } = this.detail;
    this.deselect();
    if (row === this.visit) {
      this.visit = null;
      return this.toWork(row, cx);
    }
    if (m.pattern && failed) m.pageExamples(cx, 0);
    ui.focus(this.rows.some(({ key }) => key === row.key) ? `row-${row.key}` : "views");
  }
}
