// Overview, Usage and Work: the numbers of usage.js as text, bars and rows.
import { div } from "gpui-kit";
import { h_flex, ScrollHandle, v_flex } from "gpui-base";
import { ago, change, compact, dayLabel, input, limitRows, percent, SAVED, sessionKey, timeLabel, tokens } from "./usage.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Selection } from "./metrics.js" */
/** @import { UI } from "./ui.js" */
/** @import { Limits, Numbers, Reason, Report, Row, SessionLinks, Usage } from "./usage.js" */
/** @typedef {"overview" | "usage" | "work"} Place */
/** @typedef {{usage: Usage, limits: Limits, links: SessionLinks, go: (cx: Context, place: Place) => void, openSession: (cx: Context, row: Selection) => void}} Source */
/** @typedef {{value: string, text: string, place: Place}} Finding */

const EFFORTS = new Map([["xhigh", "Extra high"], ["", "Not known"]]);
const ROLES = new Map([["subagent", "Subagents"], ["you", "You"]]);
const BREAKDOWNS = { project: "Project", model: "Model", tool: "Tool", day: "Day" };
/** @type {Record<Reason, [string, string]>} */
const REASONS = {
  failed: ["failed call", "failed calls"], interruptions: ["interruption", "interruptions"],
  compactions: ["compaction", "compactions"], corrections: ["correction", "corrections"],
};
// The first rows of a long list. "Show more" gives the rest.
const FIRST_ROWS = 8;
const FIRST_SESSIONS = 5;
const CHART_HEIGHT = 160;
// Shares and older days are weaker steps of the one accent color.
const STEPS = [1, 0.7, 0.5, 0.35, 0.25];
/** @param {number} i */
const step = (i) => STEPS[Math.min(i, STEPS.length - 1)];
/** @param {string} text */
const capital = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);

/** A rate with one decimal below 10, or null when there is nothing to divide by. @param {number} part @param {number} all @param {number} [per] */
function rate(part, all, per = 1) {
  if (!all) return null;
  const value = part * per / all;
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

/** The three rates of Work. A rate is high from 1.5 times that of all work, with enough calls, turns or sessions to compare.
 * @param {Numbers} n @param {Numbers} all */
function rates(n, all) {
  /** @param {"failed" | "interruptions" | "compactions"} part @param {"calls" | "turns" | "sessions"} base @param {number} per @param {number} enough */
  const one = (part, base, per, enough) => ({
    value: rate(n[part], n[base], per),
    high: n[base] >= enough && n[part] * all[base] >= 1.5 * all[part] * n[base] && n[part] > 0 && n[base] < all[base],
  });
  return { failed: one("failed", "calls", 100, 50), interruptions: one("interruptions", "turns", 100, 20), compactions: one("compactions", "sessions", 1, 5) };
}

/** The largest changes from the previous period, and what stands out in this one. @param {Report} report @param {boolean} compared @returns {Finding[]} */
export function findings(report, compared) {
  const { by, total, filter } = /** @type {Report & {filter: {project: string | null}}} */ (report);
  /** @type {Finding[]} */
  const list = [];
  /** @param {Row} row */
  const moved = (row) => Math.abs(tokens(row) - tokens(row.previous));
  /** @param {Row[]} rows @param {number} n */
  const largest = (rows, n) => rows.filter(moved).sort((a, b) => moved(b) - moved(a)).slice(0, n);
  if (compared) for (const row of [...(filter.project ? [] : largest(by.project, 2)), ...largest(by.model, filter.project ? 2 : 1)]) {
    const more = tokens(row) > tokens(row.previous);
    list.push({ value: change(tokens(row), tokens(row.previous)), place: "usage",
      text: `${row.name} used ${compact(moved(row))} ${more ? "more" : "fewer"} tokens` });
  }
  const agents = by.role.find((row) => row.name === "subagent");
  if (agents && tokens(agents)) {
    const before = by.role.reduce((sum, row) => sum + tokens(row.previous), 0);
    list.push({ value: percent(tokens(agents), tokens(total)), place: "usage",
      text: "of tokens come from subagents" + (compared && before ? ", before " + percent(tokens(agents.previous), before) : "") });
  }
  const failing = by.project.map((row) => ({ name: row.name, ...rates(row, total).failed }))
    .filter((row) => row.high).sort((a, b) => b.value - a.value)[0];
  if (failing) list.push({ value: failing.value + " in 100", place: "work",
    text: `tool calls fail in ${failing.name}. Your average is ${rate(total.failed, total.calls, 100)}` });
  return list;
}

/** Bars of one or more days, so that they fit. The last bar is always whole. @param {Report["days"]} days @param {number} most */
export function bars(days, most) {
  const size = Math.max(1, Math.ceil(days.length / most));
  const list = [];
  for (let end = days.length; end > 0; end -= size) {
    const part = days.slice(Math.max(0, end - size), end);
    const from = dayLabel(part[0].day), to = dayLabel(part[part.length - 1].day);
    list.unshift({ label: from === to ? from : from + " to " + to, value: part.reduce((sum, day) => sum + tokens(day), 0) });
  }
  return { size, list };
}

/** A scroll area of flat blocks, so that the keyboard can bring each control into view. */
class Column {
  /** @param {ScrollHandle} scroll */
  constructor(scroll) {
    this.scroll = scroll;
  }

  /** @type {Element[]} */
  blocks = [];

  /** @param {Element} block */
  add(block) {
    this.blocks.push(block);
  }

  /** Shows the block that is added next. */
  get reveal() {
    const at = this.blocks.length;
    return () => this.scroll.scroll_to_item(at);
  }

  /** @param {string} id */
  render(id) {
    return v_flex().id(id).min_h(0).min_w(0).overflow_y_scrollbar().track_scroll(this.scroll).pt(24).pb(24)
      .children(this.blocks.map((block) => block.flex_none().min_w(0)));
  }
}

export class Reports {
  main = ScrollHandle.new();
  side = ScrollHandle.new();
  /** @type {keyof typeof BREAKDOWNS} */
  breakdown = "project";
  /** @type {"project" | "model"} */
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
    const wide = width >= 900, pad = wide ? 32 : width < 300 ? 8 : 16;
    const side = place === "overview" ? 320 : 300, gap = 48;
    const main = new Column(this.main), aside = wide ? new Column(this.side) : main;
    const inner = width - 2 * pad - (wide ? side + gap : 0);
    this.status(main);
    this[place](main, aside, inner);
    return h_flex().items_stretch().flex_1().min_h(0).min_w(0).px(pad).gap(gap)
      .child(main.render("report").flex_1())
      .when(wide, (el) => el.child(aside.render("report-side").w(side).flex_none()));
  }

  /** @param {string} text @param {number} [size] */
  title(text, size = 14) {
    return div().text_size(size).font_semibold().whitespace_normal().child(text);
  }

  /** @param {string} text */
  note(text) {
    return div().text_size(12).text_color(this.ui.t.muted).whitespace_normal().child(text);
  }

  /** A failed refresh keeps the numbers and gives its reason. @param {Column} main */
  status(main) {
    const { usage } = this.source, { t } = this.ui;
    const failed = usage.error || usage.refreshError;
    if (failed && usage.report) main.add(v_flex().gap(4).pb(20).role("status")
      .child(div().text_color(t.blocked).whitespace_normal().child("Could not update. " + failed))
      .child(this.note("The numbers are from the last update" + (usage.report.refreshed ? ", " + ago(Date.now() / 1000 - usage.report.refreshed) : "") + ".")));
  }

  /** What to show when there are no numbers. @param {Column} main @returns {Report | null} */
  numbers(main) {
    const { usage } = this.source, { ui } = this, { report } = usage;
    /** @param {string} title @param {string} [text] */
    const message = (title, text = "") => {
      const box = v_flex().gap(6).pb(28).role("status").child(this.title(title));
      if (text) box.child(div().text_color(ui.t.muted).whitespace_normal().child(text));
      main.add(box);
      return /** @type {Report | null} */ (null);
    };
    if (usage.gap) return message("No usage to show", usage.gap);
    if (!report && usage.error) {
      message("Usage is unavailable", usage.error);
      const { reveal } = main;
      main.add(h_flex().pb(28).child(ui.button("report-retry", "Try again", (cx) => usage.open(cx), { reveal, disabled: usage.refreshing })));
      return null;
    }
    if (!report) return message("Loading usage…");
    if (report.refreshed == null) {
      if (usage.refreshing) return message("Reading your sessions for the first time…", "This takes about half a minute. Later updates take a few seconds.");
      return message("No usage is saved yet", usage.refreshError || "Refresh to read the Claude and Codex sessions on this Mac.");
    }
    if (!report.first_day) return message("No usage yet", "Claude and Codex sessions on this Mac show here.");
    const { total } = report;
    if (!tokens(total) && !total.turns && !total.calls && !total.features) return message("Nothing in this period", "Choose a longer period, or another project or tool.");
    return report;
  }

  /** @param {Report} report */
  compared(report) {
    return !!this.source.usage.filter.days && tokens(report.previous_total) > 0;
  }

  /** The change of the total, in words. @param {Report} report */
  difference(report) {
    const { days } = this.source.usage.filter, { previous, first_day } = report;
    if (!days) return "";
    const before = `the ${days} days before`;
    const now = tokens(report.total), then = tokens(report.previous_total);
    if (!then) return "No usage is saved for " + before;
    const diff = change(now, then);
    const text = diff === "Same" ? "The same as " + before : diff.endsWith("×") ? diff.slice(0, -1) + " times " + before
      : diff.slice(1) + (now > then ? " more than " : " less than ") + before;
    return text + (first_day > previous.from ? `, which have data from ${dayLabel(first_day)} only` : "");
  }

  /** @param {Report} report */
  period(report) {
    const { days } = this.source.usage.filter;
    return days ? `in ${days} days` : "since " + dayLabel(report.period.from);
  }

  /** @param {Report} report @param {number} width */
  chart(report, width) {
    const { t } = this.ui, small = width < 600;
    const { size, list } = bars(report.days, small ? 31 : 92);
    const max = Math.max(1, ...list.map((bar) => bar.value));
    // The last week stands out only where each bar is a day and the week has room for its label.
    const recent = size === 1 && !small && list.length > 7 ? list.length - 7 : 0;
    const label = "Tokens by day. " + list.map((bar) => bar.label + ", " + compact(bar.value)).join(". ");
    const chart = h_flex().id("daily").role("image").accessibility_label(label).h(CHART_HEIGHT + 1).items_end()
      .gap(list.length > 31 ? 1 : small ? 2 : 5).border_b_1().border_color(t.border)
      .children(list.map((bar, i) => div().id("day-" + i).flex_1().min_w(0).rounded_t(2).bg(t.accent)
        .opacity(i < recent ? 0.5 : 1).h(bar.value ? Math.max(2, Math.round(CHART_HEIGHT * bar.value / max)) : 0)
        .tooltip(bar.label + "\n" + compact(bar.value) + " tokens")));
    const first = dayLabel(report.period.from), last = dayLabel(report.period.to);
    const labels = h_flex().pt(8).text_size(12).text_color(t.muted);
    if (recent) labels.child(div().w(`${recent * 100 / list.length}%`).child(first))
      .child(h_flex().flex_1().min_w(0).justify_between().child(div().text_color(t.accent).child("Last 7 days")).child(last));
    else labels.justify_between().child(div().child(first)).when(first !== last, (el) => el.child(div().child(last)));
    return v_flex().child(chart).child(labels).when(size > 1, (el) => el.child(this.note(`Each bar is up to ${size} days.`)));
  }

  /** @param {string} id @param {number} total @param {number} first @param {Column} column */
  more(id, total, first, column) {
    if (total <= first) return;
    const { reveal } = column, open = this.open.has(id);
    column.add(h_flex().pt(6).child(this.ui.button("more-" + id, open ? "Show less" : `Show ${total - first} more`, () => {
      if (!this.open.delete(id)) this.open.add(id);
    }, { reveal })));
  }

  /** @template T @param {string} id @param {T[]} rows @param {number} first */
  shown(id, rows, first) {
    return this.open.has(id) ? rows : rows.slice(0, first);
  }

  /** @param {string} id @param {Record<string, string>} choices @param {string} current @param {(value: string) => void} choose @param {() => void} reveal */
  switcher(id, choices, current, choose, reveal) {
    const { ui } = this, { t } = ui;
    return h_flex().min_w(0).flex_wrap().rounded(7).p(2).gap(2).bg(t.raised).role("tab_list").accessibility_label("Group by")
      .children(Object.entries(choices).map(([key, label]) => {
        const selected = key === current;
        return ui.bind(id + "-" + key, h_flex().h(24).px(8).items_center().rounded(5).text_size(12.5).aria_selected(selected)
          .when(selected, (el) => el.bg(t.selected).font_medium()).text_color(selected ? t.foreground : t.muted).child(label),
        () => choose(key), { role: "tab", group: "tabs-" + id, tooltip: "By " + label.toLowerCase(), reveal });
      }));
  }

  /** @param {Column} main @param {Column} aside @param {number} width */
  overview(main, aside, width) {
    const { t } = this.ui, report = this.numbers(main);
    if (report) {
      const small = width < 460;
      main.add((small ? v_flex() : h_flex().items_end()).gap(small ? 6 : 16).pb(28)
        .child(div().text_size(small ? 40 : 56).line_height(small ? "44px" : "56px").font_semibold().child(compact(tokens(report.total))))
        .child(v_flex().min_w(0).flex_1().pb(4).child(div().whitespace_normal().child("tokens " + this.period(report)))
          .child(div().whitespace_normal().text_color(t.muted).child(this.difference(report)))));
      main.add(this.chart(report, width).pb(30));
      const list = findings(report, this.compared(report));
      if (list.length) main.add(this.title(this.compared(report) ? "What changed" : "What stands out").pb(12));
      list.forEach((item, i) => main.add(this.finding(item, i, small, main.reveal)));
    }
    this.limits(aside, aside === main);
  }

  /** @param {Finding} item @param {number} i @param {boolean} small @param {() => void} reveal */
  finding({ value, text, place }, i, small, reveal) {
    const { ui } = this, { t } = ui;
    const words = (small ? v_flex() : h_flex().items_center().gap(18)).flex_1().min_w(0)
      .child(div().w(72).flex_none().text_size(14).font_semibold().child(value))
      .child(div().flex_1().min_w(0).whitespace_normal().child(text));
    const link = h_flex().h(24).px(4).rounded(5).items_center().text_size(12.5).font_medium().text_color(t.accent).child(capital(place));
    return h_flex().items_center().gap(12).py(10).border_t_1().border_color(t.border).child(words)
      .child(ui.bind("finding-" + i, link, (cx) => this.source.go(cx, place),
        { tooltip: `${value} ${text}. Open ${capital(place)}`, reveal }).flex_none());
  }

  /** @param {Column} column @param {boolean} below */
  limits(column, below) {
    const { t } = this.ui, { limits, usage } = this.source;
    const now = Date.now() / 1000;
    const { rows, checked } = limitRows(limits.tsv, usage.filter.tool, now);
    column.add(h_flex().items_center().justify_between().gap(8).pb(20).pt(below ? 32 : 0).child(this.title("Limits"))
      .when(checked > 0, (el) => el.child(this.note("Checked " + ago(now - checked)))));
    if (limits.error) column.add(div().role("status").pb(16).whitespace_normal().text_color(t.blocked).child(limits.error));
    if (!rows.length) {
      if (!limits.error) column.add(this.note(limits.tsv == null ? "Loading limits…" : "No limits are saved. Open Accounts to check them.").role("status"));
      return;
    }
    for (const { name, window, used, even, warn, note } of rows) {
      const color = warn ? t.blocked : t.accent, value = Math.round(used) + "% used";
      const bar = div().relative().h(6).rounded(3).bg(t.selected)
        .child(div().h(6).rounded(3).bg(color).w(`${Math.min(100, Math.max(0, used))}%`));
      if (even != null) bar.child(div().absolute().top(-3).left(`${Math.min(99, even)}%`).w(2).h(12).bg(t.foreground));
      column.add(v_flex().gap(7).pb(22).role("label").accessibility_label([name, window, value, note].join(", "))
        .child(h_flex().items_center().gap(8)
          .child(h_flex().flex_1().min_w(0).flex_wrap().items_center().gap(8).child(div().font_medium().child(name)).child(this.note(window)))
          .child(div().flex_none().text_size(12.5).when(warn, (el) => el.text_color(color).font_semibold()).child(value)))
        .child(bar)
        .child(this.note(note).when(warn, (el) => el.text_color(color))));
    }
    if (rows.some((row) => row.even != null)) column.add(h_flex().items_center().gap(8)
      .child(div().w(2).h(12).flex_none().bg(t.foreground)).child(this.note("Where even use would be now")));
  }

  /** @param {Column} main @param {Column} aside @param {number} width */
  usage(main, aside, width) {
    const { t } = this.ui, report = this.numbers(main);
    if (!report) return;
    const all = tokens(report.total);
    main.add(h_flex().items_center().flex_wrap().gap(12).pb(6)
      .child(this.title(compact(all) + " tokens", 22)).child(div().text_color(t.muted).whitespace_normal().child(this.difference(report))));
    const { name } = this.source.usage;
    main.add(this.note("Claude and Codex on this Mac" + (name ? ", all folders of " + name : "")).pb(24));
    main.add(this.chart(report, width).pb(28));
    this.table(main, report, width);
    const below = aside === main;
    this.shares(aside, "You and subagents", report.by.role, (role) => ROLES.get(role) ?? capital(role), below);
    this.shares(aside, "Effort", report.by.effort, (effort) => EFFORTS.get(effort) ?? capital(effort), true);
    aside.add(v_flex().gap(6).pt(28).child(this.title("Cache"))
      .child(div().whitespace_normal().child(percent(report.total.cache_read, input(report.total)) + " of all input came from the cache")));
  }

  /** @param {Column} main @param {Report} report @param {number} width */
  table(main, report, width) {
    const { t } = this.ui, field = this.breakdown, all = tokens(report.total), compared = this.compared(report);
    const share = width >= 460, line = width >= 620, narrow = width < 340;
    /** @param {string} value @param {number} w */
    const cell = (value, w) => div().w(w).flex_none().text_right().child(value);
    const { reveal } = main;
    const choose = (/** @type {string} */ key) => { this.breakdown = /** @type {keyof typeof BREAKDOWNS} */ (key); };
    main.add(h_flex().flex_wrap().items_center().justify_between().gap(8).pb(10)
      .child(this.switcher("by", BREAKDOWNS, field, choose, reveal))
      .when(!narrow, (el) => el.child(h_flex().gap(12).text_size(12).text_color(t.muted).child(cell("Tokens", 56))
        .when(share, (el) => el.child(cell("Share", 44)))
        .when(field !== "day" && compared, (el) => el.child(cell("Change", 52))))));
    const rows = field === "day" ? report.days.map((day) => ({ ...day, name: dayLabel(day.day), previous: /** @type {Numbers} */ (null) })).reverse()
      : report.by[field].filter((row) => tokens(row) || compared && tokens(row.previous));
    const max = Math.max(1, ...rows.map(tokens));
    for (const row of this.shown("by-" + field, rows, FIRST_ROWS)) {
      const n = tokens(row), name = field === "tool" ? SAVED.get(row.name) ?? row.name : row.name;
      const diff = row.previous && compared ? change(n, tokens(row.previous)) : "";
      const label = [name, compact(n) + " tokens", percent(n, all), diff && "change " + diff].filter(Boolean).join(", ");
      main.add(h_flex().id("use-" + row.name).items_center().gap(12).py(9).border_t_1().border_color(t.border).role("label").accessibility_label(label).tooltip(label)
        .child(div().min_w(0).truncate().font_medium().when(line, (el) => el.w(200).flex_none()).when(!line, (el) => el.flex_1()).child(name))
        .when(line, (el) => el.child(div().flex_1().min_w(0).h(6).rounded(3).bg(t.selected)
          .child(div().h(6).rounded(3).bg(t.accent).w(`${n * 100 / max}%`))))
        .child(cell(compact(n), 56))
        .when(share, (el) => el.child(cell(percent(n, all), 44).text_color(t.muted)))
        .when(!!diff && !narrow, (el) => el.child(cell(diff, 52).text_color(t.muted))));
    }
    this.more("by-" + field, rows.length, FIRST_ROWS, main);
  }

  /** @param {Column} column @param {string} title @param {Row[]} rows @param {(name: string) => string} label @param {boolean} apart */
  shares(column, title, rows, label, apart) {
    const { t } = this.ui, used = rows.filter(tokens), all = used.reduce((sum, row) => sum + tokens(row), 0);
    if (!all) return;
    const words = used.map((row) => label(row.name) + " " + percent(tokens(row), all));
    column.add(v_flex().gap(10).pt(apart ? 28 : 0).child(this.title(title))
      .child(h_flex().h(10).gap(2).role("image").accessibility_label(title + ". " + words.join(", "))
        .children(used.map((row, i) => div().h(10).min_w(2).rounded(1).bg(t.accent).opacity(step(i)).flex_basis(0).flex_grow(tokens(row) / all))))
      .child(h_flex().flex_wrap().gap(12).children(words.map((text, i) => h_flex().items_center().gap(6).text_size(12.5)
        .child(div().size(8).flex_none().rounded(2).bg(t.accent).opacity(step(i))).child(text)))));
  }

  /** @param {Column} main @param {Column} aside @param {number} width */
  work(main, aside, width) {
    const report = this.numbers(main);
    if (!report) return;
    this.friction(main, report, width);
    this.rework(main, report, width);
    this.sessions(aside, report, aside === main);
  }

  /** @param {Column} main @param {Report} report @param {number} width */
  friction(main, report, width) {
    const { t } = this.ui, field = this.workBy, table = width >= 560;
    const { reveal } = main;
    main.add(h_flex().flex_wrap().items_center().justify_between().gap(8).pb(16).child(this.title("Where agents get stuck", 18))
      .child(this.switcher("work", { project: "Project", model: "Model" }, field, (key) => { this.workBy = key === "model" ? "model" : "project"; }, reveal)));
    if (table) main.add(h_flex().gap(6).pb(8).text_size(12).text_color(t.muted).child(div().flex_1())
      .children(["Failed tool calls", "You interrupted", "Compactions"].map((text) => div().w(112).flex_none().text_center().child(text))));
    const rows = report.by[field].filter((row) => row.calls || row.turns || row.sessions);
    for (const row of this.shown("work-" + field, rows, FIRST_ROWS)) {
      const { failed, interruptions, compactions } = rates(row, report.total);
      const cells = [
        { ...failed, short: "in 100", long: "in 100 tool calls failed" },
        { ...interruptions, short: "in 100", long: "in 100 turns interrupted" },
        { ...compactions, short: "a session", long: "compactions a session" },
      ].map((cell) => ({ ...cell, short: cell.value == null ? "–" : cell.value + " " + cell.short, long: cell.value == null ? "" : cell.value + " " + cell.long }));
      const label = [row.name, ...cells.map((cell) => cell.long && cell.long + (cell.high ? ", high" : ""))].filter(Boolean).join(", ");
      const name = div().min_w(0).truncate().font_medium().child(row.name);
      if (table) main.add(h_flex().id("work-row-" + row.name).items_center().gap(6).pb(6).role("label").accessibility_label(label).tooltip(label).child(name.flex_1())
        .children(cells.map(({ short, high }) => h_flex().w(112).h(32).flex_none().items_center().justify_center().rounded(5).bg(high ? t.selected : t.raised)
          .when(high, (el) => el.text_color(t.blocked).font_semibold()).child(short))));
      else main.add(v_flex().id("work-row-" + row.name).gap(4).py(9).border_t_1().border_color(t.border).role("label").accessibility_label(label).child(name)
        .children(cells.filter((cell) => cell.long).map(({ long, high }) => div().text_size(12.5).whitespace_normal().text_color(high ? t.blocked : t.muted).child(long))));
    }
    if (!rows.length) main.add(this.note("No tool calls or turns in this period."));
    this.more("work-" + field, rows.length, FIRST_ROWS, main);
    main.add(this.note("Failed calls are per tool call, interruptions per turn. Claude and Codex only.").pt(8));
  }

  /** @param {Column} main @param {Report} report @param {number} width */
  rework(main, report, width) {
    const { t } = this.ui, claude = report.by.tool.find((row) => row.name === "claude"), small = width < 460;
    main.add(h_flex().items_center().flex_wrap().gap(10).pt(36).pb(10).child(this.title("Work that did not hold", 18)).child(this.note("Claude only")));
    if (!claude) {
      main.add(this.note("No Claude work with these filters."));
      return;
    }
    /** @param {string} value @param {string} text */
    const fact = (value, text) => (small ? v_flex() : h_flex().items_center().gap(12)).py(8)
      .child(div().flex_none().text_size(24).font_semibold().child(value)).child(div().min_w(0).whitespace_normal().text_color(t.muted).child(text));
    const now = rate(claude.corrections, claude.turns, 100), before = rate(claude.previous.corrections, claude.previous.turns, 100);
    const { days } = this.source.usage.filter;
    if (now == null) main.add(this.note("No prompts to Claude in this period.").py(8));
    else main.add(fact(now + " in 100", "prompts correct the last answer" + (days && before != null ? `. It was ${before} in the ${days} days before` : "")));
    if (!claude.features) {
      main.add(this.note("No features in this period.").py(8));
      return;
    }
    main.add(fact(claude.fixed + " of " + claude.features, "features needed a fix within 48 hours"));
    const rows = report.by.project.filter((row) => row.features).sort((a, b) => b.fixed - a.fixed || b.features - a.features);
    for (const row of this.shown("features", rows, FIRST_SESSIONS)) main.add(h_flex().gap(12).py(7).border_t_1().border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().child(row.name))
      .child(div().flex_none().text_color(t.muted).child(row.fixed + " of " + row.features)));
    this.more("features", rows.length, FIRST_SESSIONS, main);
  }

  /** @param {Column} column @param {Report} report @param {boolean} below */
  sessions(column, report, below) {
    const { ui } = this, { t } = ui, { links } = this.source;
    column.add(this.title("Sessions worth a look").pt(below ? 36 : 0).pb(12));
    if (!report.sessions.length) column.add(this.note("No session stands out in this period."));
    if (report.sessions.length && links.state === "failed") column.add(this.note("The search index is unavailable, so no session can open.").role("status").pb(12));
    for (const session of this.shown("sessions", report.sessions, FIRST_SESSIONS)) {
      const key = sessionKey(session), found = links.found.get(key);
      const title = session.title || found?.name || (SAVED.get(session.tool) ?? session.tool) + " session " + session.id.slice(-7);
      const why = session.reasons.map(({ kind, count }) => count + " " + REASONS[kind][count === 1 ? 0 : 1]).join(", ");
      const where = [session.project, SAVED.get(session.tool), timeLabel(session.last)].filter(Boolean).join(" · ");
      const row = v_flex().min_w(0).gap(3).py(10).px(6).rounded(6)
        .child(div().min_w(0).truncate().font_medium().child(title))
        .child(div().whitespace_normal().text_size(12.5).text_color(t.blocked).child(why))
        .child(this.note(where));
      const block = div().border_t_1().border_color(t.border).py(2), { reveal } = column;
      if (found) column.add(block.child(ui.bind("look-" + found.sourceKey, row, (cx) => this.source.openSession(cx, found),
        { role: "link", tooltip: [title, why, where, "Open the session"].join("\n"), reveal })));
      else column.add(block.child(row.when(links.state === "ready", (el) => el.child(this.note("Not in the search index")))));
    }
    this.more("sessions", report.sessions.length, FIRST_SESSIONS, column);
  }
}
