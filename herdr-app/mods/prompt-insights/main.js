// The Insights tab: its four sections, the filters that they share, and how it opens, closes and goes back.
import { View, div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, run, setShared, settings, shared } from "herdr";
import { insightsOpened } from "../../shared/insights.js";
import { ago } from "../../shared/time.js";
import { spacer } from "../../shared/ui/button.js";
import { ICON } from "../../shared/ui/icon.js";
import { SMALL, TEXT } from "../../shared/ui/look.js";
import { total } from "../../shared/ui/status.js";
import { Filters, hostName } from "./history/filters.js";
import { incomplete } from "./history/gaps.js";
import { History, isList } from "./history/history.js";
import { historyBars, historyBody } from "./history/page.js";
import { Insights } from "./metrics.js";
import { Picker } from "./picker.js";
import { Reports } from "./reports.js";
import { UI } from "./ui.js";
import { Limits, SAVED_TOOLS, SessionLinks, Usage } from "./usage.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Hit } from "../../shared/sessions/search.js" */
/** @import { Bar, Frame } from "./history/page.js" */
/** @import { Selection } from "./metrics.js" */
/** What openInsights shares. Only an opening from a search has a caller. @typedef {{ caller?: string, hit?: Omit<Hit, "excerpt">, restore?: Record<string, unknown> }} Opening */
/** @typedef {keyof typeof PLACES} Place */

/** Shared: the props of the last opening, until the tab takes them. */
const OPEN = "workbench-prompt-insights.open";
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
  model = new Insights();
  usage = new Usage();
  limits = new Limits();
  links = new SessionLinks();
  windowScroll = ScrollHandle.new();
  /** @type {Place} */
  place = "overview";
  /** The size of the tab, which comes after the first frame. */
  size = { width: 960, height: 640 };
  lastFocus = "";
  closed = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { model, usage, limits, links } = this, ui = this.ui = new UI(cx);
    this.picker = new Picker(cx, ui);
    this.filters = new Filters(ui, {
      model, usage, picker: this.picker, inHistory: () => this.place === "prompts",
      before: () => this.history.deselect(),
      after: () => {
        this.reports.top();
        this.history.scroll.scroll_to_item(0);
      },
    });
    this.history = new History(ui, { model, filters: this.filters, indexed: (cx) => this.look(cx), toWork: (row, cx) => {
      this.go(cx, "work");
      ui.focus(`look-${row.sourceKey}`);
    } });
    this.reports = new Reports(ui, {
      usage, limits, links, go: (cx, place) => this.go(cx, place), openSession: (cx, row) => {
        this.place = "prompts";
        this.history.openSession(cx, row);
      },
      openAccounts: () => run("workbench-spaces.accounts"), refresh: (cx) => this.refresh(cx),
    });
    ui.focused = "places";
    if (checking()) return;
    insightsOpened();
    ui.handle.focus();
    usage.onLoad = (cx) => {
      this.filters.sync(cx);
      this.look(cx);
    };
    if (!this.takeOpening(cx)) model.init(cx, undefined, "prompts");
    usage.open(cx);
    limits.load(cx);
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const command = await nextCommand();
        if (this.closed) break;
        this.command(command, cx);
        cx.notify();
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.picker.release();
    this.history.close();
    this.model.close();
    this.usage.close();
    this.links.close();
    this.reports.close();
  }

  /** @param {string} name @param {Context} cx */
  command(name, cx) {
    const { ui } = this;
    if (name === "back") this.back(cx);
    else if (name === "focus") {
      ui.keyboard = true;
      ui.focus(ui.focused);
    } else if (isList(name)) {
      this.picker.close(cx);
      this.place = "prompts";
      this.history.show(cx, name);
    } else if (isPlace(name)) this.go(cx, name);
  }

  // Take the last opening once, so that a restart does not repeat it. Only an
  // opening from a search has a caller, and it starts with the default filters.
  /** @param {Context} cx */
  takeOpening(cx) {
    const opening = /** @type {Opening | null} */ (shared(OPEN));
    if (!opening) return false;
    setShared(OPEN, null);
    const { caller, hit, restore } = opening;
    if (caller !== "popup" && caller !== "sidebar") return false;
    this.picker.close(cx);
    this.filters.reset();
    this.place = "prompts";
    this.history.enter(cx, { caller, hit, restore });
    this.usage.show(cx, this.filters.usage);
    return true;
  }

  /** The tab is open and the user opened Insights again. @param {Context} cx */
  reopen(cx) {
    if (this.closed || !shared(OPEN)) return;
    this.takeOpening(cx);
    this.ui.handle.focus();
    this.usage.open(cx);
    this.limits.load(cx);
    cx.notify();
  }

  /** @param {Context} cx @param {Place} place */
  go(cx, place) {
    this.picker.close(cx);
    if (place !== this.place) this.reports.top();
    this.place = place;
    this.look(cx);
    this.ui.focus("places");
  }

  /** Find the sessions of Work in the search index. @param {Context} cx */
  look(cx) {
    const { report, filter } = this.usage;
    if (!this.closed && this.place === "work" && report) this.links.load(cx, report.sessions, filter.days);
  }

  /** @param {Context} cx */
  refresh(cx) {
    this.model.refreshAll(cx);
    this.usage.refresh(cx);
    this.limits.load(cx);
  }

  /** @param {Context} cx */
  back(cx) {
    if (this.picker.open) this.picker.close(cx);
    else if (this.place === "prompts") this.history.back(cx);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (this.closed) return;
    const shown = this.ui.keyboard;
    this.ui.keyboard = true;
    if (e.key === "escape") {
      if (!e.is_held) this.back(cx);
    } else if (!this.ui.key(e, cx)) {
      if (!shown) cx.notify();
      return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Frame} frame */
  header({ width, narrow, edge }) {
    const { ui, place, picker } = this, busy = place === "prompts" ? this.model.loading || this.model.refreshing : this.usage.refreshing;
    const row = h_flex().h(HEADER).flex_none().items_center().gap(8).px(edge).border_b_1().border_color(ui.t.border);
    if (width < TABS) row.child(picker.button({ id: "places", text: PLACES[place], about: "Section",
      groups: () => [OPTIONS.map(([value, label]) => ({ label, chosen: value === place, run: (cx) => this.go(cx, value) }))] }));
    else row.child(ui.tabs({ id: "places", label: "Insights", options: OPTIONS, current: place, choose: (value, cx) => this.go(cx, value) }));
    return row.child(spacer()).child(this.filters.buttons(narrow))
      .when(place !== "prompts" || this.history.canBrowse, (el) => el.child(ui.iconButton("refresh", ICON.refresh, busy ? "Updating…" : "Refresh", (cx) => this.refresh(cx), { busy })));
  }

  /** What the numbers are from. */
  source() {
    const { model, usage } = this;
    if (this.place !== "prompts") {
      const { refreshed } = usage.known, unread = usage.report?.unread;
      return [usage.refreshing ? "Updating…" : refreshed ? `Updated ${ago(refreshed * 1000, Date.now())}` : "", unread ? `${total(unread, "file")} could not be read` : "", `${SAVED_TOOLS} on this Mac`];
    }
    // The list says that it loads.
    if (!model.known) return [];
    const hosts = [...model.hosts.values()], read = hosts.filter(({ summary }) => summary).length;
    return [model.loading || model.refreshing ? "Updating…" : "", hosts.length === 1 && read ? hostName(hosts[0].machine) : `${read} of ${total(hosts.length, "machine")}`];
  }

  /** @param {Frame} frame */
  footer({ width, edge }) {
    const { ui, history, model } = this, inHistory = this.place === "prompts", text = this.source().filter(Boolean).join(" · ");
    const missing = inHistory && history.canBrowse && !history.gaps ? incomplete(model) : "", rows = history.grouped ? model.patterns : model.rows;
    const keys = !inHistory || width < TABS ? [] : [...(rows.length && !model.selected && !model.pattern && !history.gaps ? ["↑↓ select", "↵ open"] : []), ...(history.inside ? ["Esc back"] : [])];
    return h_flex().flex_none().h(FOOTER).px(edge).items_center().gap(12).border_t_1().border_color(ui.t.border).text_size(SMALL).text_color(ui.t.muted)
      .child(h_flex().id("footer-status").role("status").min_w(0).flex_initial().child(div().min_w(0).truncate().tooltip(text).child(text)))
      .when(Boolean(missing), (el) => el.child(ui.link("incomplete", missing, () => history.showGaps("incomplete"), { tooltip: "What is missing" })))
      .child(spacer()).children(keys.map((key) => h_flex().flex_none().child(key)));
  }

  /** @param {Context} cx */
  render(cx) {
    const { ui, history, place, size: { width, height } } = this, previousInput = ui.controls.get(ui.focused)?.input;
    ui.begin();
    history.settle(cx);
    if (!this.closed && shared(OPEN)) cx.spawn(async (cx) => this.reopen(cx));
    const inHistory = place === "prompts", zoom = Number(settings().zoom) || 1, narrow = width < WIDE;
    /** @type {Frame} */
    const frame = { width, narrow, edge: narrow ? 12 : 20 };
    const header = this.header(frame), bars = inHistory ? historyBars(history, frame) : [];
    const above = ui.controls.has(ui.focused);
    const taken = bars.reduce((sum, bar) => sum + bar.height, HEADER + FOOTER);
    const page = v_flex().h(Math.max(inHistory ? HISTORY : REPORT, height - taken)).flex_none().min_w(0)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        ui.keyboard = false;
        cx.notify();
      })
      .child(inHistory ? historyBody(history, frame) : this.reports.render(place, width));
    const root = v_flex().id("workbench-prompt-insights").role("group").accessibility_label("Insights")
      .size_full().min_w(0).min_h(0).overflow_y_scrollbar().track_scroll(this.windowScroll)
      .on_size_change((size, cx) => {
        this.size = { width: size.width / zoom, height: size.height / zoom };
        cx.notify();
      })
      .track_focus(ui.handle).on_key_down((e, cx) => this.key(e, cx))
      .bg(ui.t.background).text_color(ui.t.foreground).text_size(TEXT)
      .child(header).children(bars.map(({ row }) => row)).child(page).child(this.footer(frame));
    this.keepFocus(cx, Boolean(previousInput));
    this.reveal(above ? 0 : 1 + bars.length);
    return root;
  }

  /** A control that is gone gives the keyboard to Back or to the tabs. @param {Context} cx @param {boolean} fromInput */
  keepFocus(cx, fromInput) {
    const { ui } = this;
    if (!ui.controls.has(ui.focused)) {
      const next = ui.focused = this.place !== "prompts" ? "places" : ui.controls.has("back") ? "back" : "views";
      cx.spawn(async (cx) => {
        if (this.closed) return;
        // A field that is gone took the keyboard with it.
        if (fromInput && ui.focused === next) ui.focus(next);
        cx.notify();
      });
    }
    ui.follow(cx);
  }

  /** A short tab scrolls as a whole. Show the part with the keyboard, but only when it moved. @param {number} part */
  reveal(part) {
    const { height } = this.size, at = `${height}:${this.ui.focused}`;
    if (height < LOW && this.lastFocus !== at) this.windowScroll.scroll_to_item(part);
    this.lastFocus = at;
  }
}
