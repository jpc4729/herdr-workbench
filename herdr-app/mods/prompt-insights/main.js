// The Insights tab: its four sections, the filters that they share, and how it opens, closes and goes back.
import { View, div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, run, setShared, shared } from "herdr";
import { REQUEST, insightsOpened } from "../../shared/window/insights.js";
import { ago } from "../../shared/time.js";
import { spacer } from "../../shared/ui/controls/button.js";
import { ICON } from "../../shared/ui/icon.js";
import { SMALL, TEXT, zoom } from "../../shared/ui/look.js";
import { total } from "../../shared/words.js";
import { incomplete } from "./history/model/gaps.js";
import { History, isList } from "./history/state/history.js";
import { Pages } from "./history/state/pages.js";
import { historyBars, historyBody } from "./history/view/history.js";
import { hostName } from "./model.js";
import { SAVED_TOOLS } from "./reports/model/numbers.js";
import { Limits } from "./reports/state/limits.js";
import { SessionLinks } from "./reports/state/links.js";
import { Usage } from "./reports/state/usage.js";
import { Reports } from "./reports/view/reports.js";
import { Filters } from "./state/filters.js";
import { filterButtons } from "./view/filters.js";
import { Picker } from "./view/picker.js";
import { UI } from "./view/ui.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Hit } from "../../shared/sessions/request.js" */
/** @import { Frame } from "./history/view/history.js" */
/** What openInsights shares. Only an opening from a search has a caller. @typedef {{ caller?: string, hit?: Omit<Hit, "excerpt">, restore?: Record<string, unknown> }} Opening */
/** @typedef {keyof typeof PLACES} Place */

const PLACES = { overview: "Overview", usage: "Usage", work: "Work", prompts: "History" };
/** @param {string} value @returns {value is Place} */
const isPlace = (value) => Object.hasOwn(PLACES, value);
const OPTIONS = /** @type {[Place, string][]} */ (Object.entries(PLACES));

/** In px: below the first there is one column, and below the second no room for the names of the sections. */
const WIDE = 960, TABS = 480;
const HEADER = 48, FOOTER = 32;
/** In px: the least height of a page. The reports scroll themselves, so they can be short. Below LOW, the tab scrolls as a whole. */
const HISTORY = 360, REPORT = 200, LOW = 570;

export default class PromptInsights extends View {
  pages = new Pages((cx, machine) => this.history.changed(cx, machine));
  usage = new Usage((cx) => this.counted(cx));
  filters = new Filters(this.usage, (cx) => this.filtered(cx));
  limits = new Limits();
  links = new SessionLinks();
  windowScroll = ScrollHandle.new();
  /** @type {Place} */
  place = "overview";
  /** The size of the tab, which comes after the first frame. */
  size = { width: 960, height: 640 };
  lastFocus = "";

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { pages, usage, filters, limits, links } = this, ui = this.ui = new UI(cx);
    this.picker = new Picker(cx, ui);
    this.history = new History({ focus: (id) => ui.focus(id), pages, filters, indexed: (cx) => this.look(cx), toWork: (row, cx) => {
      this.show("work");
      this.look(cx);
      ui.focus(`look-${row.sourceKey}`);
    } });
    this.reports = new Reports(ui, {
      usage, filters, limits, links, go: (cx, place) => this.go(cx, place), openSession: (cx, row) => {
        this.show("prompts");
        this.history.openSession(cx, row);
      },
      openAccounts: () => run("workbench-spaces.accounts"), refresh: (cx) => this.refresh(cx),
    });
    if (checking()) return;
    insightsOpened();
    if (!this.takeOpening(cx)) pages.init(cx, filters.scope);
    this.opened(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  /** @param {string} name @param {Context} cx */
  command(name, cx) {
    if (name === "back") this.back(cx);
    else if (name === "focus") this.ui.enter();
    else if (isList(name)) {
      this.picker.close(cx);
      this.show("prompts");
      this.history.show(cx, name);
    } else if (isPlace(name)) this.go(cx, name);
  }

  /** Take the last opening once, so that a restart does not repeat it. Only an opening from a search has a caller, and it starts with the default filters. @param {Context} cx */
  takeOpening(cx) {
    const opening = /** @type {Opening | null} */ (shared(REQUEST));
    if (!opening) return false;
    setShared(REQUEST, null);
    const { caller, hit, restore } = opening;
    if (caller !== "popup" && caller !== "sidebar") return false;
    this.picker.close(cx);
    this.filters.reset();
    this.show("prompts");
    this.history.enter(cx, { caller, hit, restore });
    return true;
  }

  /** The user opened Insights, or opened it again. @param {Context} cx */
  opened(cx) {
    this.ui.handle.focus();
    this.usage.open(cx, this.filters.totals);
    this.limits.load(cx);
  }

  /** The tab is there already. Each draw before this asks for it. @param {Context} cx */
  reopen(cx) {
    if (!shared(REQUEST)) return;
    this.takeOpening(cx);
    this.opened(cx);
  }

  /** The user chose another filter. @param {Context} cx */
  filtered(cx) {
    this.history.filter(cx, this.filters.scope);
    cx.spawn((cx) => this.usage.show(cx, this.filters.totals));
    this.reports.top();
  }

  /** A report came, which can have another folder of the project. The list would close an open prompt, so then it waits for the next report. @param {Context} cx */
  counted(cx) {
    this.filters.sync();
    if (!this.pages.selected) this.pages.filter(cx, this.filters.scope);
    this.look(cx);
  }

  /** @param {Context} cx @param {Place} place */
  go(cx, place) {
    this.picker.close(cx);
    if (place !== this.place) this.reports.top();
    this.show(place);
    this.look(cx);
  }

  /** Each change of the section. What only the last one waits for ends. @param {Place} place */
  show(place) {
    if (place !== "prompts") this.history.detail.resetCopy();
    if (place !== "work") this.links.cancel();
    this.place = place;
  }

  /** Find the sessions of Work in the search index. @param {Context} cx */
  look(cx) {
    const { report } = this.usage;
    if (this.place === "work" && report) this.links.load(cx, report.sessions, this.filters.days);
  }

  /** @param {Context} cx */
  refresh(cx) {
    this.pages.refreshAll(cx);
    this.usage.refresh(cx);
    this.limits.load(cx);
  }

  /** @param {Context} cx */
  back(cx) {
    if (this.picker.open) this.picker.close(cx);
    else if (this.place === "prompts") this.history.back(cx, this.ui.focused);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    const { ui } = this, shown = ui.keyboard, used = ui.key(e, cx), escape = e.key === "escape";
    if (escape && !e.is_held) this.back(cx);
    if (used || escape) cx.stop_propagation();
    if (used || escape || !shown) cx.notify();
  }

  /** @param {Frame} frame */
  header({ width, narrow, edge }) {
    const { ui, place, picker, pages } = this, inHistory = place === "prompts", busy = inHistory ? pages.loading || pages.refreshing : this.usage.refreshing;
    const row = h_flex().h(HEADER).flex_none().items_center().gap(8).px(edge).border_b_1().border_color(ui.t.border);
    if (width < TABS) row.child(picker.button({ id: "places", text: PLACES[place], about: `Section\n${PLACES[place]}`,
      groups: () => [OPTIONS.map(([value, label]) => ({ label, chosen: value === place, run: (cx) => this.go(cx, value) }))] }));
    else row.child(ui.tabs({ id: "places", label: "Insights", options: OPTIONS, current: place, choose: (value, cx) => this.go(cx, value) }));
    return row.child(spacer()).child(filterButtons(picker, this.filters, { narrow, rows: inHistory ? pages.rows : null }))
      .when(!inHistory || this.history.canBrowse, (el) => el.child(ui.iconButton("refresh", ICON.refresh, busy ? "Updating…" : "Refresh", (cx) => this.refresh(cx), busy)));
  }

  /** What the numbers are from. */
  source() {
    const { pages, usage } = this;
    if (this.place !== "prompts") {
      const { refreshed } = usage.known, unread = usage.report?.unread;
      return [usage.refreshing ? "Updating…" : refreshed ? `Updated ${ago(refreshed * 1000, Date.now())}` : "", unread ? `${total(unread, "file")} could not be read` : "", `${SAVED_TOOLS} on this Mac`];
    }
    // The list says that it loads.
    if (!pages.known) return [];
    const hosts = [...pages.hosts.values()], read = hosts.filter(({ summary }) => summary).length;
    return [pages.loading || pages.refreshing ? "Updating…" : "", hosts.length === 1 && read ? hostName(hosts[0].machine) : `${read} of ${total(hosts.length, "machine")}`];
  }

  /** @param {Frame} frame */
  footer({ width, edge }) {
    const { ui, history, pages } = this, inHistory = this.place === "prompts", text = this.source().filter(Boolean).join(" · ");
    const missing = inHistory && history.canBrowse && !history.gaps ? incomplete(pages) : "";
    const keys = !inHistory || width < TABS ? [] : [...(pages.rows.length && !pages.selected && !history.gaps ? ["↑↓ select", "↵ open"] : []), ...(history.inside ? ["Esc back"] : [])];
    return h_flex().flex_none().h(FOOTER).px(edge).items_center().gap(12).border_t_1().border_color(ui.t.border).text_size(SMALL).text_color(ui.t.muted)
      .child(h_flex().id("footer-status").role("status").min_w(0).flex_initial().child(div().min_w(0).truncate().tooltip(text).child(text)))
      .when(Boolean(missing), (el) => el.child(ui.link("incomplete", missing, () => history.showGaps("incomplete"), { tooltip: "What is missing" })))
      .child(spacer()).children(keys.map((key) => h_flex().flex_none().child(key)));
  }

  /** @param {Context} cx */
  render(cx) {
    const { ui, history, place, size: { width, height } } = this;
    ui.begin();
    history.settle(cx);
    if (shared(REQUEST)) cx.timer.after(0, (cx) => this.reopen(cx));
    const inHistory = place === "prompts", narrow = width < WIDE;
    /** @type {Frame} */
    const frame = { width, narrow, edge: narrow ? 12 : 20 };
    const header = this.header(frame), bars = inHistory ? historyBars(ui, history, frame) : [];
    const above = ui.controls.has(ui.focused);
    const taken = bars.reduce((sum, bar) => sum + bar.height, HEADER + FOOTER);
    const page = ui.pointed("", v_flex().h(Math.max(inHistory ? HISTORY : REPORT, height - taken)).flex_none().min_w(0))
      .child(inHistory ? historyBody(ui, history, frame) : this.reports.render(place, width));
    const root = v_flex().id("workbench-prompt-insights").role("group").accessibility_label("Insights")
      .size_full().min_w(0).min_h(0).overflow_y_scrollbar().track_scroll(this.windowScroll)
      .on_size_change((size, cx) => {
        this.size = { width: size.width / zoom(), height: size.height / zoom() };
        cx.notify();
      })
      .track_focus(ui.handle).on_key_down((e, cx) => this.key(e, cx))
      .bg(ui.t.background).text_color(ui.t.foreground).text_size(TEXT)
      .child(header).children(bars.map(({ row }) => row)).child(page).child(this.footer(frame));
    ui.end(cx, !inHistory ? "places" : ui.controls.has("back") ? "back" : "views");
    this.reveal(above ? 0 : 1 + bars.length);
    return root;
  }

  /** A short tab scrolls as a whole. Show the part with the keyboard, but only when it moved. @param {number} part */
  reveal(part) {
    const { height } = this.size, at = `${height}:${this.ui.focused}`;
    if (height < LOW && this.lastFocus !== at) this.windowScroll.scroll_to_item(part);
    this.lastFocus = at;
  }
}
