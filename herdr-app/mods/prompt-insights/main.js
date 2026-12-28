import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { checking, machines, nextCommand, setShared, settings, shared, spaces } from "herdr";
import { insightsOpened, returnToSearch } from "../repo-spaces/insights.js";
import { Insights, PAGE_SIZE, grouped } from "./metrics.js";
import { Detail } from "./detail.js";
import { Patterns } from "./patterns.js";
import { Review } from "./review.js";
import { reviewPanel } from "./review-panel.js";
import { Reports } from "./reports.js";
import { UI } from "./ui.js";
import { ago, Limits, SessionLinks, Usage } from "./usage.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Pattern, Row, Scope, Selection, View as Section } from "./metrics.js" */
/** A choice with a `host` is one folder there, not a project.
 * @typedef {{label: string, value: string, host?: string}} Choice */
/** @typedef {keyof typeof PLACES} Place */

/** Shared: the props of the last opening, until the tab takes them. */
const OPEN = "workbench-prompt-insights.open";
const PLACES = { overview: "Overview", usage: "Usage", work: "Work", prompts: "Prompts" };
/** @param {string} value @returns {value is Place} */
const isPlace = (value) => Object.hasOwn(PLACES, value);
/** @typedef {Exclude<Section, "overview">} List */
/** @type {Record<List, string>} */
const VIEWS = { prompts: "Prompts", sessions: "Sessions", patterns: "Patterns", recommendations: "Recommendations" };
/** @param {string} value @returns {value is List} */
const isView = (value) => Object.hasOwn(VIEWS, value);
const TOOLS = new Map([["claude", "Claude Code"], ["codex", "Codex"], ["grok", "Grok"], ["agy", "Antigravity CLI"]]);
const FILTERS = { days: "Period", project: "Project", tool: "Tool", machine: "Machine" };
const MENUS = { ...FILTERS, places: "Section", views: "View", filters: "Filters", status: "History coverage" };
/** @typedef {keyof typeof MENUS} Menu */
/** @param {string} name */
const host = (name) => name === "*" ? "All machines" : name || "This Mac";
/** @param {number} days */
const dateRange = (days) => days ? "Last " + days + " days" : "All dates";
/** @param {string} path */
const folder = (path) => path.split("/").filter(Boolean).pop() || path;
/** @param {number} n @param {string} unit */
const count = (n, unit) => n + " " + unit + (n === 1 ? "" : "s");
/** @param {number} time */
function updated(time) {
  const d = new Date(time);
  if (!time || !Number.isFinite(d.getTime())) return "Undated";
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** @param {Row} row @param {number} width */
function preview(row, width) {
  const chars = [...row.excerpt];
  const at = row.excerptAt ?? 0;
  const size = Math.max(10, Math.floor((width - 48) / 8));
  // Start near the match. The row truncates the end at its real width.
  const start = chars.length > size ? Math.max(0, at - 5) : 0;
  return (start ? "…" : "") + chars.slice(start).join("").replace(/\s+/gu, " ").trim();
}

export default class PromptInsights extends View {
  model = new Insights();
  detail = new Detail();
  patterns = new Patterns();
  query = InputState.new({ placeholder: "Search prompts" });
  path = InputState.new({ placeholder: "Enter a full project path" });
  listScroll = ScrollHandle.new();
  menuScroll = ScrollHandle.new();
  windowScroll = ScrollHandle.new();
  lastFocus = "";
  /** @type {Menu | null} */
  menu = null;
  /** @type {{caller: "popup" | "sidebar", restore: Record<string, unknown>, target: Selection | null} | null} */
  entry = null;
  /** The session that Work opened. Back returns to its row. @type {Selection | null} */
  visit = null;
  /** @type {Place} */
  place = "overview";
  /** The chosen project, by its name in the totals. Prompts get its folders. */
  project = "";
  /** The machine filter before a project of this Mac was chosen. @type {string | null} */
  priorMachine = null;
  usage = new Usage();
  limits = new Limits();
  links = new SessionLinks();
  compact = false;
  closed = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.ui = new UI(cx);
    this.review = new Review(this.detail, this.ui, this.model);
    this.reports = new Reports(this.ui, {
      usage: this.usage, limits: this.limits, links: this.links,
      go: (cx, place) => this.go(cx, place), openSession: (cx, row) => this.openSession(cx, row),
    });
    this.ui.focused = "tab-overview";
    if (checking()) return;
    insightsOpened();
    this.ui.handle.focus();
    this.model.onHistoryChange = (cx, machine) => {
      if (machine === this.detail.row?.machine) this.detail.verify(cx);
      if (!machine) this.look(cx);
    };
    this.usage.onLoad = (cx) => {
      this.syncFolders(cx);
      this.look(cx);
    };
    if (!this.takeOpening(cx)) this.model.init(cx, undefined, "prompts");
    this.usage.open(cx);
    this.limits.load(cx);
    this.query.on("change", (_e, cx) => {
      // Pattern scans run only on submit, even when a timer from another view is pending.
      if (this.grouped) return cx.notify();
      const q = this.query.value();
      cx.timer.after(180, (cx) => {
        if (!this.closed && !this.grouped && q === this.query.value() && q !== this.model.scope.q) this.search(cx);
      });
    });
    this.query.on("submit", (_e, cx) => this.search(cx));
    this.path.on("change", (_e, cx) => cx.notify());
    this.path.on("submit", (_e, cx) => {
      if (this.menu !== "project") return;
      this.ui.focus("choice-1");
      cx.notify();
    });
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const cmd = await nextCommand();
        if (this.closed) break;
        if (cmd === "back") this.back(cx);
        else if (cmd === "focus") {
          this.ui.keyboard = true;
          this.ui.focus(this.ui.focused);
        } else if (isView(cmd)) this.changeView(cx, cmd);
        else if (isPlace(cmd)) this.go(cx, cmd);
        cx.notify();
      }
    });
  }

  close() {
    if (this.closed) return this.cleanup;
    this.closed = true;
    this.entry = this.visit = null;
    this.cleanup = this.review.close();
    this.detail.close();
    this.patterns.close();
    this.model.close();
    this.usage.close();
    this.links.close();
    this.reports.close();
    return this.cleanup;
  }

  // Take the last opening once, so that a restart does not repeat it. Only an
  // opening from a search has a caller, and it starts with the default filters.
  /** @param {Context} cx */
  takeOpening(cx) {
    const opening = /** @type {{caller?: string, hit?: Omit<import("../repo-spaces/search.js").Hit, "excerpt">, restore?: Record<string, unknown>} | null} */ (shared(OPEN));
    if (!opening) return false;
    setShared(OPEN, null);
    const { caller, hit, restore } = opening;
    if (caller !== "popup" && caller !== "sidebar") return false;
    if (this.review.active) void this.review.close();
    this.detail.close();
    this.menu = null;
    this.visit = null;
    this.project = "";
    this.priorMachine = null;
    this.query.set_value("");
    this.model.init(cx, hit ?? null);
    const target = this.model.selected;
    this.entry = { caller, restore, target };
    this.place = "prompts";
    if (target && !this.model.unavailable) this.detail.open(cx, target, this.model.view);
    this.usage.show(cx, this.usageFilter);
    this.ui.focused = "back";
    return true;
  }

  // The tab is open and the user opened Insights again.
  /** @param {Context} cx */
  reopen(cx) {
    if (this.closed || !shared(OPEN)) return;
    this.takeOpening(cx);
    this.ui.handle.focus();
    this.usage.open(cx);
    this.limits.load(cx);
    cx.notify();
  }

  /** @returns {import("./usage.js").Filter} */
  get usageFilter() {
    const { days, tool, project, machine } = this.model.scope;
    return { days, tool, project: this.project, folder: this.project ? "" : project, machine: !this.project && project ? machine : "" };
  }

  /** @param {Context} cx @param {Place} place */
  go(cx, place) {
    this.menu = null;
    if (this.review.active) void this.review.close();
    if (place !== this.place) this.reports.top();
    this.place = place;
    this.look(cx);
    this.ui.focus(this.compactPlaces ? "places" : "tab-" + place);
  }

  /** Find the sessions of Work in the search index. @param {Context} cx */
  look(cx) {
    const { report, filter } = this.usage;
    if (!this.closed && this.place === "work" && report) this.links.load(cx, report.sessions, filter.days);
  }

  /** @param {Context} cx @param {Selection} row */
  openSession(cx, row) {
    this.changeView(cx, "sessions");
    this.entry = null;
    this.visit = row;
    this.model.select(row);
    if (!this.model.unavailable) this.detail.open(cx, row, "sessions");
    this.ui.focus("back");
  }

  /** The known folders of a project, first the one with the latest session. @param {string} name */
  foldersOf(name) {
    const folders = this.usage.known.folders?.[name] ?? [];
    const latest = this.model.rows.find((row) => !row.machine && folders.includes(row.cwd))?.cwd;
    return latest ? [latest, ...folders.filter((path) => path !== latest)] : folders;
  }

  // A refresh can find another folder of the project. An open session or review stays.
  /** @param {Context} cx */
  syncFolders(cx) {
    if (!this.project || this.model.selected || this.model.pattern || this.review.active) return;
    const folders = this.foldersOf(this.project), known = new Set(this.model.folders);
    if (folders.length && (folders.length !== known.size || folders.some((path) => !known.has(path)))) {
      this.model.filter(cx, { machine: "", project: folders[0] }, folders);
    }
  }

  /** @param {Context} cx @param {string} name */
  chooseProject(cx, name) {
    const { machine } = this.model.scope;
    if (!name) {
      const prior = this.priorMachine ?? machine;
      this.priorMachine = null;
      this.project = "";
      return this.model.filter(cx, { machine: prior, project: "" });
    }
    if (!this.project) this.priorMachine = machine;
    this.project = name;
    const folders = this.foldersOf(name);
    // With no known folder, the name matches no folder, so no other project's prompts show.
    this.model.filter(cx, { machine: "", project: folders[0] ?? name }, folders);
  }

  get failedHit() {
    return !!this.entry && (!this.entry.target || this.entry.target === this.model.selected && !!this.detail.failed);
  }

  get canBrowse() {
    return !this.model.unavailable && !this.failedHit;
  }

  get grouped() {
    return grouped(this.model.view);
  }

  get pendingSearch() {
    return this.grouped && this.query.value() !== this.model.scope.q;
  }

  get tab() {
    if (this.place !== "prompts") return this.compactPlaces ? "places" : "tab-" + this.place;
    return this.compact ? "views" : "view-" + this.model.view;
  }

  /** @param {Context} cx @param {List} view */
  changeView(cx, view) {
    this.menu = null;
    this.place = "prompts";
    this.deselect();
    if (this.model.pattern) this.model.choosePattern(cx, null);
    if (this.pendingSearch) this.query.set_value(this.model.scope.q);
    this.model.setView(cx, view);
    this.ui.focus(this.tab);
    this.listScroll.scroll_to_item(0);
  }

  /** @param {Context} cx */
  search(cx) {
    const q = this.query.value();
    if (q !== this.model.scope.q) {
      this.deselect();
      this.model.filter(cx, { q });
      this.listScroll.scroll_to_item(0);
    }
    cx.notify();
  }

  deselect() {
    if (!this.model.selected) return;
    if (this.review.active) void this.review.close();
    this.detail.close();
    this.model.select(null);
  }

  /** @param {Context} cx @param {Row} row */
  inspect(cx, row) {
    const m = this.model;
    const rows = m.pattern ? m.examples : m.rows;
    if (m.unavailable || !rows.includes(row) || this.query.value() !== m.scope.q) return;
    this.deselect();
    m.select(row);
    this.detail.open(cx, row, m.view === "prompts" || m.pattern ? "prompts" : "sessions");
    this.ui.focus("back");
  }

  /** @param {Pattern} p @param {number} i */
  patternItem(p, i) {
    const m = this.model, ui = this.ui;
    return this.patterns.item(ui, p, m.pattern?.key === p.key, (cx) => {
      if (this.pendingSearch || !m.patterns.includes(p)) return;
      this.deselect();
      this.patterns.open(cx, m, p);
      ui.focus("back");
    }, () => this.listScroll.scroll_to_item(i));
  }

  /** @param {Context} cx */
  back(cx) {
    const m = this.model;
    if (this.review.active) return this.review.back();
    if (this.menu) {
      const current = this.menu;
      this.menu = current in FILTERS && this.compact ? "filters" : null;
      this.ui.focus(current);
      return;
    }
    if (this.place !== "prompts") return;
    if (this.pendingSearch && this.canBrowse) {
      this.query.set_value(m.scope.q);
      this.ui.focus("query");
      return;
    }
    if (m.selected && this.canBrowse && this.detail.back(cx, this.ui)) return;
    if (m.pattern && (!m.selected || m.unavailable)) {
      if (!m.unavailable && !m.patternError && this.patterns.alternate) return this.patterns.toggle(this.ui, m);
      const key = m.pattern.key;
      this.deselect();
      m.choosePattern(cx, null);
      this.ui.focus(m.patterns.some((p) => p.key === key) ? "pattern-" + key : this.tab);
      return;
    }
    if (this.entry && (!m.selected || m.selected === this.entry.target)) {
      const { caller, restore } = this.entry;
      this.entry = null;
      this.deselect();
      this.ui.focus(this.tab);
      returnToSearch(caller, restore);
      return;
    }
    if (!m.selected) return;
    if (m.selected === this.visit) {
      const { sourceKey } = this.visit;
      this.visit = null;
      this.deselect();
      this.place = "work";
      this.look(cx);
      this.ui.focus("look-" + sourceKey);
      return;
    }
    const row = m.selected, failed = this.detail.failed;
    this.deselect();
    if (m.pattern && failed) m.pageExamples(cx, 0);
    const rows = m.pattern ? m.examples : m.rows;
    this.ui.focus(rows.some((r) => r.key === row.key) ? "row-" + row.key : this.tab);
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

  /** @param {Menu} name */
  openMenu(name) {
    this.menu = name;
    this.menuScroll.scroll_to_item(0);
    if (name === "project") this.path.set_value("");
    this.ui.focus(name === "filters" ? "machine" : name === "status" ? "back" : "choice-0");
  }

  /** @param {Menu} menu @returns {Choice[]} */
  choices(menu) {
    const m = this.model, { machine } = m.scope;
    if (menu === "places") return Object.entries(PLACES).map(([value, label]) => ({ value, label }));
    if (menu === "views") return Object.entries(VIEWS).map(([value, label]) => ({ value, label }));
    if (menu === "days") return [7, 30, 90, 0].map((n) => ({ label: dateRange(n), value: String(n) }));
    if (menu === "tool") return [{ label: "All tools", value: "" }, ...[...TOOLS].map(([value, label]) => ({ label, value }))];
    const hosts = machines().map((item) => item.name ?? "");
    if (menu === "machine") return ["*", ...hosts].map((value) => ({ label: host(value), value }));

    const { projects, folders = {} } = this.usage.known;
    const names = this.project && !projects.includes(this.project) ? [this.project, ...projects] : projects;
    const named = [{ label: "All projects", value: "" }, ...names.map((name) => ({ label: name, value: name }))];
    if (this.place !== "prompts") return named;

    // Include projects outside this page without sending the path to any
    // machine until the user has explicitly chosen it.
    const path = this.path.value();
    /** @type {Choice[]} */
    const choices = path || machine && machine !== "*" ? named.slice(0, 1) : named;
    // A project of the totals stands for all its folders on this Mac.
    const grouped = new Set(Object.values(folders).flat());
    /** @param {string} name @param {string} cwd */
    function project(name, cwd) {
      if (!cwd || (machine !== "*" && machine !== name)) return;
      if (choices.some((c) => c.value === cwd && c.host === name)) return;
      choices.push({ label: host(name) + "  ·  " + cwd, value: cwd, host: name });
    }
    if (path) {
      for (const name of hosts) project(name, path);
    } else {
      if (!this.project) project(machine, m.scope.project);
      const known = [...m.rows.map((row) => [row.machine, row.cwd]), ...spaces().map((space) => [space.machine ?? "", space.folder])];
      for (const [name, cwd] of known) if (name || !grouped.has(cwd)) project(name, cwd);
    }
    return choices;
  }

  /** @param {Context} cx @param {Menu} menu @param {Choice} choice */
  choose(cx, menu, { value, host }) {
    if (menu !== this.menu) return;
    if (menu === "views") {
      if (isView(value)) this.changeView(cx, value);
      return;
    }
    if (menu === "places") {
      if (isPlace(value)) this.go(cx, value);
      return;
    }
    const m = this.model;
    this.deselect();
    if (menu === "project" && host === undefined) this.chooseProject(cx, value);
    else if (menu === "project" || menu === "machine" && value !== m.scope.machine) {
      this.project = "";
      this.priorMachine = null;
      m.filter(cx, menu === "machine" ? { machine: value, project: "" } : { machine: host, project: value });
    } else if (menu === "days") m.filter(cx, { days: Number(value) });
    else if (menu === "tool") m.filter(cx, { tool: value });
    this.usage.show(cx, this.usageFilter);
    this.reports.top();
    this.listScroll.scroll_to_item(0);
    this.back(cx);
  }

  /** @param {number} width */
  header(width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const row = h_flex().h(48).flex_none().items_center().gap(width < 340 ? 4 : 12).px(this.compact ? width < 340 ? 8 : 12 : 32).border_b_1().border_color(t.border);
    if (this.menu) return row.child(ui.button("back", "Back", (cx) => this.back(cx),
      { tooltip: "Back · Esc", icon: "mods/workspace-chrome/chevron-left.svg" }).flex_none())
      .child(div().min_w(0).truncate().font_medium().child(MENUS[this.menu]));
    if (this.compactPlaces) row.child(ui.button("places", PLACES[this.place], () => this.openMenu("places"), { tooltip: "Change section", menu: true }))
      .child(div().flex_1());
    else row.child(h_flex().flex_1().min_w(0).h_full().gap(this.compact ? 2 : 10).role("tab_list").accessibility_label("Insights")
      .children(Object.entries(PLACES).map(([key, label]) => {
        const selected = this.place === key;
        const button = h_flex().h(28).items_center().px(6).rounded(5).font_medium().aria_selected(selected)
          .text_color(selected ? t.foreground : t.muted).child(label);
        return h_flex().h_full().flex_none().items_center().border_b(2).border_color(selected ? t.accent : "#00000000")
          .child(ui.bind("tab-" + key, button, (cx) => this.go(cx, /** @type {Place} */ (key)), { role: "tab", group: "tabs", tooltip: label }));
      })));
    if (!this.compact) row.child(this.filters());
    else if (!(this.place === "prompts" && (m.selected || m.pattern || !this.canBrowse))) {
      const filtered = m.scope.machine !== "*" || m.scope.tool || m.scope.project;
      row.child(ui.button("filters", filtered ? "Filters •" : "Filters", () => this.openMenu("filters"),
        { tooltip: "Filters · " + dateRange(m.scope.days) + (filtered ? " and more" : "") }));
    }
    const busy = this.place === "prompts" ? m.loading || m.refreshing : this.usage.refreshing;
    if (this.place !== "prompts" || this.canBrowse) row.child(ui.button("refresh", "", (cx) => this.refresh(cx), {
      tooltip: busy ? "Updating…" : "Refresh", disabled: busy, icon: "mods/workbench-spaces/icons/refresh-cw.svg",
    }).flex_none().w(29).px(0));
    return row;
  }

  /** @param {Context} cx */
  refresh(cx) {
    this.model.refreshAll(cx);
    this.usage.refresh(cx);
    this.limits.load(cx);
  }

  /** The list and the search of Prompts. @param {boolean} search */
  navigation(search) {
    const ui = this.ui, { t } = ui, m = this.model;
    const open = !!(this.entry || m.selected || m.pattern);
    const back = () => ui.button("back", "Back", (cx) => this.back(cx),
      { tooltip: "Back · Esc", icon: "mods/workspace-chrome/chevron-left.svg" }).flex_none();
    const row = h_flex().h(this.compact ? 44 : 52).flex_none().items_center().gap(8).px(this.compact ? 12 : 32);
    if (!this.canBrowse) return row.child(back());
    if (this.compact) {
      const view = /** @type {List} */ (m.view);
      return v_flex().flex_none()
        .child(row.when(open, (el) => el.child(back()))
          .child(ui.button("views", VIEWS[view], () => this.openMenu("views"), { tooltip: "Change list", menu: true })))
        .when(search, (el) => el.child(this.searchBar(h_flex().h(44).flex_none().items_center().gap(8).px(12))));
    }
    // Back follows the lists so that they stay in place when a row opens.
    row.child(h_flex().flex_none().rounded(7).p(2).gap(2).bg(t.raised).role("tab_list").accessibility_label("Prompts")
      .children(Object.entries(VIEWS).map(([key, label]) => {
        const selected = m.view === key;
        const button = h_flex().h(24).items_center().px(8).rounded(5).text_size(12.5).aria_selected(selected)
          .when(selected, (el) => el.bg(t.selected).font_medium()).text_color(selected ? t.foreground : t.muted).child(label);
        return ui.bind("view-" + key, button, (cx) => this.changeView(cx, /** @type {List} */ (key)), { role: "tab", group: "tabs-views", tooltip: label });
      }))).when(open, (el) => el.child(back()));
    return search ? this.searchBar(row) : row;
  }

  filters() {
    const ui = this.ui, s = this.model.scope;
    const values = { days: dateRange(s.days), project: this.project || s.project || "All projects", tool: TOOLS.get(s.tool) ?? "All tools",
      ...(this.place === "prompts" && (machines().length > 1 || s.machine !== "*") ? { machine: host(s.machine) } : {}) };
    return (this.compact ? v_flex() : h_flex()).min_w(0).gap(8)
      .children(Object.entries(values).map(([key, value]) => {
        const name = /** @type {keyof typeof FILTERS} */ (key);
        const label = FILTERS[name], text = name === "project" && !this.project && s.project ? folder(s.project) : value;
        const button = ui.button(name, text, () => this.openMenu(name), { tooltip: label + "\n" + value, menu: true });
        if (this.compact) return v_flex().gap(4).child(div().text_color(ui.t.muted).child(label)).child(button);
        return button.min_w(0).max_w(180);
      }));
  }

  /** @param {import("gpui-kit").Element} row */
  searchBar(row) {
    const ui = this.ui, { t } = ui;
    const input = h_flex().h(32).min_w(0).flex_1().items_center().px(8).gap(6).bg(t.background).rounded(7)
      .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.muted))
      .child(Input.new(this.query).id("search-input").flex_1().min_w(0).h_full().accessibility_label("Search saved prompts"));
    return row.child(ui.bind("query", input, (cx) => this.search(cx), { input: this.query }))
      .when(this.grouped, (el) => el.child(ui.button("search-patterns", "Search", (cx) => this.search(cx),
        { disabled: !this.pendingSearch, tooltip: "Search saved prompts · Enter" }).flex_none()))
      .child(ui.button("clear", "Clear", (cx) => {
        this.query.set_value("");
        ui.focus("query");
        this.search(cx);
      }, { tooltip: "Clear prompt search", disabled: !this.query.value() }).flex_none());
  }

  coverage() {
    const { coverage: c, warnings } = this.model;
    const selected = this.model.selected;
    const outside = selected && selected === this.entry?.target && this.model.outsideScope(selected);
    const note = outside === "undated" ? "Undated · Outside current filters"
      : outside === "dates" ? "Outside the last " + this.model.scope.days + " days · " + updated(selected.time)
      : outside && "Outside current filters";
    // Only these need attention. The rest describe limits of the saved history.
    const problems = [...warnings, c.stale && count(c.stale, "session") + " with stale data"];
    /** @type {{label: string, help?: string, problem?: boolean}[]} */
    const lines = [{ label: note || "" }, ...problems.map((label) => ({ label: label || "", problem: true })),
      { label: c.unordered ? count(c.unordered, "session") + " with uncertain order" : "",
        help: "The order of the messages could not be confirmed. You can read and search them. They cannot support a recommendation." },
      { label: c.withoutReplies ? count(c.withoutReplies, "session") + " without replies" : "",
        help: "Only your prompts were saved. They still count in the totals." },
      { label: c.titleOnly ? count(c.titleOnly, "session") + " with only a title" : "",
        help: "No messages were saved. A title adds one session and no prompts to the totals." }];
    return lines.filter((line) => line.label);
  }

  /** @param {ReturnType<PromptInsights["coverage"]>} lines */
  notice(lines) {
    const ui = this.ui, { t } = ui, m = this.model;
    const note = lines.map((line) => line.label).join(" · ");
    const part = (/** @type {boolean} */ problem) => lines.filter((line) => !!line.problem === problem).map((line) => line.label).join(" · ");
    const problems = part(true), limits = part(false);
    return h_flex().flex_none().h(36).px(this.compact ? 12 : 20).gap(6).items_center()
      .child(h_flex().role("status").min_w(0).flex_1().text_size(12).tooltip(note)
        .when(!!problems, (el) => el.child(div().min_w(0).truncate().text_color(t.blocked).child(problems)))
        // The limits get only the width that the problems leave.
        .when(!!limits, (el) => el.child(div().min_w(0).flex_1().truncate().text_color(t.muted).child((problems && " · ") + limits))))
      .child(ui.button("status", "Details", () => this.openMenu("status")).flex_none())
      .when(Boolean(m.warnings.length), (el) => el.child(ui.button("retry", "Retry", (cx) => m.retry(cx),
        { disabled: m.loading }).flex_none()));
  }

  /** @param {Menu} menu */
  menuPage(menu) {
    const ui = this.ui, { t } = ui, m = this.model;
    const pane = v_flex().id("menu").flex_1().min_h(0).p(16).gap(6).overflow_y_scrollbar().track_scroll(this.menuScroll);
    if (menu === "status") return pane.gap(12).children(this.coverage().map(({ label, help, problem }) =>
      v_flex().flex_none().gap(3).child(div().whitespace_normal().text_color(problem ? t.blocked : t.foreground).child(label))
        .when(!!help, (el) => el.child(div().whitespace_normal().text_size(12).text_color(t.muted).child(help)))));
    if (menu === "filters") return pane.child(this.filters()).child(ui.button("done", "Done", (cx) => this.back(cx)));
    const project = menu === "project";
    if (project) pane.child(ui.bind("path", div().h(34).px(8).flex_none().rounded(6)
      .child(Input.new(this.path).id("project-input").accessibility_label("Full project path").size_full()),
      () => {}, { input: this.path }));
    const current = menu === "views" ? m.view : menu === "places" ? this.place
      : menu === "project" && this.project ? this.project : String(m.scope[menu]);
    return pane.role("list_box").accessibility_label(MENUS[menu])
      .children(this.choices(menu).map((choice, i) => {
        const selected = choice.value === current && (choice.host ?? m.scope.machine) === m.scope.machine
          && !(this.project && choice.host !== undefined);
        const item = h_flex().h(36).flex_none().items_center().gap(8).px(8).rounded(6).aria_selected(selected)
          .when(selected, (el) => el.bg(t.selected))
          .child(div().w(16).flex_none().text_color(t.accent).child(selected ? "✓" : ""))
          .child(div().min_w(0).truncate().child(choice.label));
        return ui.bind("choice-" + i, item, (cx) => this.choose(cx, menu, choice), {
          group: "choices", role: "list_box_option", tooltip: choice.label, reveal: () => this.menuScroll.scroll_to_item(i + Number(project)),
        });
      }));
  }

  /** @param {string} title */
  heading(title) {
    return div().min_w(0).truncate().text_size(14).font_medium().child(title);
  }

  /** The median of the rated prompts, for each model and version of the rules. */
  medians() {
    const local = this.model.hosts.get("")?.summary, { t } = this.ui;
    if (this.model.view !== "prompts") return [];
    return (local?.ratings ?? []).filter((sample) => sample.rated > 0 && Number.isInteger(sample.median)).map((sample) => {
      const source = "Local model estimate · " + sample.model + " · rubric " + sample.rubric;
      return v_flex().flex_none().min_w(0).gap(2).px(9).pb(8).text_size(12)
        .child(div().truncate().text_color(t.muted).tooltip(source).child(source))
        .child(div().whitespace_normal().child("Median " + (sample.median / 10).toFixed(1) + " / 10 · " +
          sample.rated + " of " + local.counts.prompts + " local prompts rated"));
    });
  }

  chart() {
    const m = this.model, { t } = this.ui;
    const tools = [...TOOLS].filter(([key]) => !m.scope.tool || key === m.scope.tool);
    const max = Math.max(1, ...tools.map(([key]) => m.tools[key]?.prompts ?? 0));
    return v_flex().min_w(0).gap(12).flex_none().border_t_1().border_color(t.border).py(14)
      .child(this.heading("Prompts by tool"))
      .children(tools.map(([key, label]) => {
        const n = m.tools[key]?.prompts ?? 0, value = m.known ? String(n) : "—";
        return h_flex().items_center().gap(10).role("label").accessibility_label(label + ", " + value + " prompts")
          .child(div().w(110).truncate().child(label))
          .child(div().flex_1().min_w(0).rounded(3).bg(t.selected).h(8)
            .child(div().bg(t.accent).h_full().rounded(3).w(`${n * 100 / max}%`)))
          .child(div().w(65).text_right().font_medium().child(value));
      }));
  }

  empty() {
    const ui = this.ui, m = this.model;
    const { machine, tool, project, q, days } = m.scope;
    const filtered = q || machine !== "*" || tool || project;
    const busy = m.loading || m.refreshing;
    if (this.project && !m.folders.length) return v_flex().flex_1().min_h(0).items_center().justify_center().gap(8).p(12)
      .child(this.heading("No prompts to show").role("status"))
      .child(div().text_center().whitespace_normal().text_color(ui.t.muted).child("The folder of " + this.project + " is not known."))
      .child(ui.button("all-projects", "All projects", (cx) => {
        this.chooseProject(cx, "");
        this.usage.show(cx, this.usageFilter);
      }));
    const title = busy ? "Loading history…" : !m.known ? "History unavailable"
      : this.grouped && !filtered && m.counts.sessions ? "No " + m.view + " yet"
      : filtered || m.counts.sessions ? "No matches" : days ? "No recent history" : "No saved history";
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(8).p(12)
      .child(this.heading(title).role("status"))
      .when(!busy, (el) => el.child(h_flex().gap(8).flex_wrap().justify_center()
        .child(ui.button("empty-retry", "Retry", (cx) => m.retry(cx)))
        .when(Boolean(days), (r) => r.child(ui.button("all-dates", "All dates", (cx) => {
          m.filter(cx, { days: 0 });
          this.usage.show(cx, this.usageFilter);
        })))));
  }

  /** @param {Row} row @param {number} i @param {number} width */
  result(row, i, width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const selected = row.key === m.selected?.key;
    const prompt = m.view === "prompts" || this.grouped, title = row.name || row.id;
    const main = prompt ? preview(row, width) : title;
    const score = Number.isInteger(row.score) ? (row.score / 10).toFixed(1) + " / 10" : "Unrated";
    const summary = this.grouped ? "Open prompt  ›" : prompt ? score : count(row.prompts, "prompt");
    const project = folder(row.cwd), tool = TOOLS.get(row.tool) ?? row.tool;
    const machine = host(row.machine), date = updated(row.time);
    const id = [...row.id].slice(-7).join("");
    const identity = (prompt ? "Turn " + (row.at + 1) + " · " : "") + id + " · " + machine;
    const tip = [title, prompt && row.excerpt, identity, row.id, row.cwd, tool, date, summary,
      Number.isInteger(row.score) && "Model estimate · " + row.model + " · " + row.rubric].filter(Boolean).join("\n");
    const item = v_flex().flex_none().rounded(7).gap(3).px(8).py(7).aria_selected(selected)
      .when(selected, (el) => el.bg(t.selected));
    const line = h_flex().items_center().gap(8).min_w(0)
      .when(selected, (el) => el.child(div().text_color(t.accent).flex_none().child("✓")))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(main));
    item.child(line)
      .child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(tool + " · " + date + (project ? " · " + project : "")))
        .child(div().flex_none().child(summary)))
      .child(div().truncate().text_size(12).text_color(t.muted).child(identity + (prompt ? " · " + title : "")));
    const scroll = this.grouped ? this.patterns.scroll : this.listScroll;
    return ui.bind("row-" + row.key, item, (cx) => this.inspect(cx, row), {
      group: this.grouped ? "examples" : "results", role: "list_box_option", tooltip: tip,
      reveal: () => scroll.scroll_to_item(i),
    });
  }

  /** @param {Context} cx @param {number} delta */
  page(cx, delta) {
    this.deselect();
    this.model.page(cx, delta);
    this.ui.focus(this.tab);
    this.listScroll.scroll_to_item(0);
  }

  /** @param {number} width */
  results(width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const total = this.grouped ? m.counts.patterns : m.view === "prompts" ? m.counts.prompts : m.counts.sessions;
    const title = m.known ? count(total, m.view.slice(0, -1)) : m.loading ? VIEWS[/** @type {List} */ (m.view)] : "— " + m.view;
    const size = this.grouped ? m.patterns.length : m.rows.length;
    const first = m.pageIndex * PAGE_SIZE + 1;
    const range = first + "–" + (first + size - 1) + " of " + total;
    const note = m.view === "patterns" ? "Exact repeats and short English instructions in at least 3 sessions on one machine."
      : "English instructions from at least 3 independent sessions on one machine.";
    return v_flex().flex_none().w(width).min_h(0).px(10)
      .when(!this.compact, (el) => el.border_r_1().border_color(t.border))
      .child(h_flex().h(36).flex_none().items_center().justify_between().px(9)
        .child(this.heading(title))
        .when(!this.grouped, (el) => el.child(div().text_color(t.muted).text_size(12).child("Recent"))))
      .when(this.grouped, (el) => el.child(div().flex_none().px(9).pb(8).whitespace_normal().text_size(12).text_color(t.muted).child(note)))
      .children(this.medians())
      .when(!size, (el) => el.child(this.empty()))
      .when(!!size, (el) => el.child(v_flex().id("results").role("list_box").accessibility_label(title)
        .flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.listScroll).gap(2).pr(4)
        .children(this.grouped ? m.patterns.map((p, i) => this.patternItem(p, i)) : m.rows.map((row, i) => this.result(row, i, width))))
        .child(h_flex().h(44).flex_none().items_center().gap(6).px(4).border_t_1().border_color(t.border)
          .child(ui.button("prev-page", "Previous", (cx) => this.page(cx, -1), { disabled: !m.pageIndex || m.loading }))
          .child(div().flex_1().min_w(0).truncate().text_center().text_color(t.muted).tooltip(range).child(range))
          .child(ui.button("next-page", "Next", (cx) => this.page(cx, 1), { disabled: !m.more || m.loading }))));
  }

  /** @param {number} width @param {number} height */
  browser(width, height) {
    const m = this.model, ui = this.ui;
    if (this.failedHit) return v_flex().flex_1().min_h(0).p(16).gap(10)
      .child(div().role("status").whitespace_normal().child(this.detail.copyStatus || "The saved result changed or could not be verified."))
      .child(h_flex().child(ui.button("search-again", "Search again", (cx) => this.back(cx), { primary: true })));
    if (m.unavailable) {
      const item = m.pattern ?? m.selected, kind = m.pattern ? "Pattern" : "Session";
      return v_flex().flex_1().min_h(0).p(16).gap(10)
        .child(this.heading(kind + " unavailable").role("status"))
        .child(div().whitespace_normal().child(host(item.machine) + " disconnected. Go back and reopen the " + kind.toLowerCase() + "."))
        .when(!!m.selected && m.selected !== this.entry?.target, (el) => el.child(div().truncate().child(m.selected.name || m.selected.id)));
    }
    if (this.pendingSearch) return div().role("status").p(16).whitespace_normal().child("Press Enter or Search to update the results.");
    const split = !this.compact;
    const pane = h_flex().items_stretch().flex_1().min_h(0).min_w(0).overflow_hidden();
    const left = split ? 356 : m.selected || m.pattern ? 0 : width;
    if (left) pane.child(this.results(left));
    if (m.selected) {
      pane.child(div().flex_1().min_w(0).min_h(0).p(14)
        .child(this.detail.render(ui, width - left - 28, height - 28, this.review)));
    } else if (this.grouped) {
      if (split || m.pattern) pane.child(this.patterns.render(ui, m, (row, i) => this.result(row, i, width - left - 28)));
    } else if (split) {
      pane.child(v_flex().flex_1().min_w(0).p(22).gap(12)
        .child(this.heading(m.view === "prompts" ? "Select a prompt to read it in context" : "Select a session to read the conversation"))
        .child(div().text_color(ui.t.muted).child("Use ↑ and ↓ in the list, then press Enter."))
        .child(this.chart()));
    }
    return pane;
  }

  /** @param {number} width */
  footer(width) {
    const ui = this.ui, m = this.model, { usage } = this, prompts = this.place === "prompts";
    const sources = [...m.hosts.values()], available = sources.filter((h) => h.summary).length;
    const { refreshed } = usage.known, unread = usage.report?.unread;
    const scope = prompts ? [m.loading ? "Loading…" : m.refreshing ? "Updating…" : "", available === 1 && sources.length === 1
      ? host(sources[0].machine) : available + " of " + count(sources.length, "machine")]
      : [usage.refreshing ? "Updating…" : refreshed ? "Updated " + ago(Date.now() / 1000 - refreshed) : "",
        unread ? count(unread, "file") + " could not be read" : "", "Claude and Codex on this Mac"];
    const back = this.menu || prompts && (this.entry || m.selected || m.pattern);
    const hint = this.menu || m.selected || width < 480 || !prompts ? "" : "↑ ↓  Select     ↵  Inspect      ";
    const text = scope.filter(Boolean).join(" · ");
    return h_flex().flex_none().h(32).px(this.compact ? 12 : 32).items_center().gap(10)
      .border_t_1().border_color(ui.t.border).text_size(12).text_color(ui.t.muted)
      .child(div().id("footer-status").role("status").flex_1().min_w(0).truncate().tooltip(text).child(text))
      .when(!!(hint || back), (el) => el.child(div().flex_none().child(hint + (back ? "Esc  Back" : ""))));
  }

  /** @param {Context} cx */
  render(cx) {
    const m = this.model, ui = this.ui;
    const previousInput = ui.controls.get(ui.focused)?.input;
    ui.begin();
    m.sync(cx);
    if (!this.closed && shared(OPEN)) cx.spawn(async (cx) => this.reopen(cx));
    if (m.unavailable && this.detail.row) this.detail.close();
    if (this.review.active && !this.review.eligible) void this.review.close();
    // Refresh can invalidate a pattern or replace the selected turn while its reader is open.
    if (!m.unavailable && this.grouped && m.selected && !m.evidenceLoading
      && (m.patternError || !m.examples.some((r) => r.key === m.selected.key))) this.deselect();
    if (!this.closed && (!m.pattern || m.unavailable || m.patternError || m.pattern.feedback === "dismissed")) this.patterns.clearRule();
    // The tab gives the size. The first frame comes before it is known.
    const zoom = Number(settings().zoom) || 1, { width, height } = this.size ?? { width: 960, height: 640 };
    this.compact = width < 960;
    this.compactPlaces = width < 360;
    const coverage = this.coverage(), reviewing = this.review.active, prompts = this.place === "prompts" && !this.menu;
    const search = this.canBrowse && (this.pendingSearch || !(this.compact && (m.selected || m.pattern)));
    const notice = prompts && this.canBrowse && !!coverage.length;
    const bars = !prompts ? 0 : !this.compact ? 52 : search ? 88 : 44;
    // The report views have their own scroll area, so they can be short.
    const body = Math.max(this.place === "prompts" ? 360 : 200, height - 48 - 32 - bars - (notice ? 36 : 0));
    const fallback = reviewing ? this.review.running ? "stop-review" : "cancel-review"
      : this.menu || this.place === "prompts" && (m.selected || m.pattern || this.entry) ? "back" : this.tab;
    if (prompts && m.unavailable && !ui.focused.startsWith("tab-") && ui.focused !== "places") ui.focused = "back";
    // A menu replaces a row of tabs in a narrow window.
    if (ui.focused.startsWith("view") && this.compact !== (ui.focused === "views")) ui.focused = this.tab;
    if (/^(places|tab-.*)$/.test(ui.focused) && this.compactPlaces !== (ui.focused === "places")) {
      ui.focused = this.compactPlaces ? "places" : "tab-" + this.place;
    }
    const root = v_flex().id("workbench-prompt-insights").role("group").accessibility_label("Insights")
      .size_full().min_w(0).min_h(0).overflow_y_scrollbar().track_scroll(this.windowScroll)
      .on_size_change((size, cx) => {
        this.size = { width: size.width / zoom, height: size.height / zoom };
        cx.notify();
      })
      .track_focus(ui.handle).on_key_down((e, cx) => this.key(e, cx))
      .bg(ui.t.background).text_color(ui.t.foreground).text_size(13)
      .when(!reviewing, (el) => el.child(this.header(width))
        .when(prompts, (line) => line.child(this.navigation(search)))
        .when(notice, (line) => line.child(this.notice(coverage))));
    const above = ui.controls.has(ui.focused);
    root.child(v_flex().h(reviewing ? Math.max(490, height) : body).flex_none().min_w(0)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        ui.keyboard = false;
        cx.notify();
      })
      .child(reviewing ? reviewPanel(this.review) : this.menu ? this.menuPage(this.menu)
        : this.place === "prompts" ? this.browser(width, body) : this.reports.render(this.place, width)))
      .when(!reviewing, (el) => el.child(this.footer(width)));
    if (!ui.controls.has(ui.focused)) {
      ui.focused = fallback;
      cx.spawn(async (cx) => { if (!this.closed) cx.notify(); });
    }
    if (previousInput && !ui.controls.get(ui.focused)?.input) {
      cx.spawn(async () => { if (!this.closed && ui.focused === fallback) ui.handle.focus(); });
    }
    // A short tab scrolls as a whole. Keep the focused section in view
    // without undoing manual scrolling on unrelated redraws.
    const position = height + ":" + ui.focused;
    if (height < 570 && this.lastFocus !== position) {
      this.windowScroll.scroll_to_item(above ? 0 : reviewing ? 0 : 1 + Number(prompts) + Number(notice));
    }
    this.lastFocus = position;
    return root;
  }
}
