// Search or run retains the list and its scroll position while a result is open.
// A hit from the sidebar skips that list and returns directly to the sidebar.
// `recent` lists the sessions that are not open, of all tools and folders. There Enter resumes one and ⌃O reads it.
import { div, svg } from "gpui-kit";
import { Button, h_flex, Input, InputState, Scrollbar, ScrollHandle, v_flex, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { checking, knownAgents, run } from "herdr";
import { filter, lineAt } from "./model.js";
import { agentOf, logo } from "./rows.js";
import { RECENT_SORTS, SessionSearch, SORTS, canAnalyze, lastOpen, nextSort, searchCheckout } from "../../shared/search.js";
import { HIT_STATES, age, stateWords } from "../../shared/live.js";
import { openInsights } from "../../shared/insights.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Detail, Hit } from "../../shared/search.js" */
/** @import { KnownAgent } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** `agent` is the tool of a recent session. @typedef {{key: string, label: string, height: number, header?: boolean, command?: string, hit?: Hit, recent?: boolean, agent?: KnownAgent}} Line */
/** @typedef {{step: "search", hit?: Hit, recent?: boolean, agents?: KnownAgent[], restore?: {recent?: boolean, agents?: KnownAgent[], query: string, prompts: boolean, sort: string, limit: number, selected: string, top: string}}} SearchProps */

// Only actions that open a view or navigate. The system palette owns the rest.
const COMMANDS = [
  { key: "app.palette", label: "Open command palette" },
  { key: "workbench-spaces.next-waiting", label: "Go to next waiting agent" },
  { key: "workbench-spaces.accounts", label: "Show account usage" },
  { key: "workbench-spaces.git-output", label: "Show Git output" },
];
const FILTERS = { short: "you:   ai:   tool:   repo:   after:   is:", full: 'Try "exact words", you:, ai:, tool:, repo:, after:7d, is:running or is:saved' };
const RECENT_FILTERS = { short: "you:   ai:   tool:   repo:   after:", full: 'Try "exact words", you:, ai:, tool:, repo: or after:7d' };
/** @param {string} role */
const speaker = (role) => role === "user" ? "You" : "Assistant";
/** @param {Hit} hit @param {string} [saved] the words for a session that is not open */
const identity = (hit, saved = "Saved") => [hit.profile || hit.tool, hit.machine, searchCheckout(hit) || hit.cwd, hit.state ? stateWords(HIT_STATES[hit.state]) : saved].filter(Boolean).join(" · ");
/** @param {Detail} d */
const canOpenInsights = (d) => !d.error && !d.loading && !d.acting && canAnalyze(d.hit);

/** @param {Theme} t @param {string} id @param {string} label @param {string} tip
 * @param {(cx: Context) => void} click @param {boolean} [active] */
function button(t, id, label, tip, click, active = false) {
  return Button.new("search-" + id).h(25).min_w(0).px(6).rounded(4).tab_index(0)
    .accessibility_label(tip).tooltip(tip).cursor_pointer().text_size(12)
    .border_1().border_color(t.popover).focus((s) => s.border_color(t.accent))
    .text_color(active ? t.accent : t.foreground).bg(active ? t.selected : t.raised).hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { click(cx); cx.notify(); })
    .child(div().min_w(0).truncate().child(label));
}

// When a recent session was last open, for its row and in full.
/** @param {Hit} hit */
function lastOpenWords(hit) {
  if (hit.gone) return { short: "folder removed", full: "Its folder was removed, so it cannot resume. Open it to read it." };
  const ago = hit.time || hit.closed ? age(lastOpen(hit), Date.now()) : null;
  return ago ? { short: ago, full: `${hit.closed >= hit.time ? "Closed" : "Last message"} ${ago} ago` } : { short: "", full: "" };
}

/** @param {Line} line @param {boolean} selected @param {Theme} t @param {boolean} compact */
function option({ key, height, label, header, hit, recent, agent }, selected, t, compact) {
  const row = v_flex().id(key).h(height).flex_none().justify_center().pl(8).pr(12);
  if (header) return row.text_size(12).font_semibold().text_color(t.dim).child(label);
  const matches = !hit?.count ? "" : hit.count === 1 ? "1 match" : hit.count + " matches";
  const excerpt = hit && hit.role !== "name" ? speaker(hit.role) + " · " + hit.excerpt : "";
  const detail = hit ? identity(hit, recent ? "" : undefined) : "";
  const last = recent ? lastOpenWords(hit) : null;
  const description = [label, matches, detail, last?.full, hit?.cwd, excerpt].filter(Boolean).join("\n");
  return row.role("list_box_option").aria_selected(selected).accessibility_label(description)
    .tooltip(recent && !hit.gone ? `${description}\nClick to resume, right-click to read` : description)
    .rounded(4).cursor_pointer().when(selected, (el) => el.bg(t.selected).aria_active_descendant())
    .hover((s) => s.bg(t.hover))
    .child(h_flex().items_center().gap(6)
      .when(Boolean(recent), (el) => el.child(logo(agent, t)))
      .child(div().flex_1().min_w(0).truncate().when(Boolean(hit?.gone), (el) => el.text_color(t.muted)).child(label))
      .when(Boolean(matches), (el) => el.child(div().flex_none().text_size(12).text_color(t.accent).child(matches)))
      .when(Boolean(last?.short), (el) => el.child(div().flex_none().text_size(12).text_color(selected ? t.foreground : t.dim).child(last.short)))
      .when(key === "app.palette" && !compact, (el) => el.child(div().text_color(selected ? t.foreground : t.dim).text_size(12).child("⌘⇧P"))))
    .when(Boolean(detail), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(detail)))
    .when(Boolean(excerpt), (el) => el.child(div().truncate().text_size(13).text_color(t.foreground).child(excerpt)));
}

// scroll_to_item reveals one direct child. Keep the heading and the start
// of its message together. Long replies need several keyboard stops.
/** @param {Detail} detail @param {number} limit */
function messageBlocks({ messages, hit }, limit) {
  const wrap = new RegExp(".{1," + limit + "}(?:\\s|$)|.{1," + limit + "}", "gu");
  return messages.flatMap(({ text, role, at }) => {
    const match = at === hit.at && role === hit.role;
    const label = speaker(role) + " · " + (at + 1) + (match ? " · Match" : "");
    const blocks = text.split(/\r\n|[\r\n\u2028\u2029]/).flatMap((line) => line.match(wrap) ?? [""]);
    return blocks.map((text, i) => ({ text, match, heading: i === 0 ? label : "", last: i === blocks.length - 1 }));
  });
}

export class SearchPopup {
  scroll = VirtualListScrollHandle.new();
  transcript = ScrollHandle.new();
  prompts = false;
  focused = false;
  closed = false;
  query = "";
  commands = COMMANDS;
  command = COMMANDS[0].key;
  shown = "";
  /** @type {Set<string>} */
  previous;
  /** @type {Detail["messages"]} */
  page;
  /** @type {Line[]} */
  lines = [];

  /** @param {SearchProps} props @param {Context} cx @param {() => void} dismiss */
  constructor({ hit, restore, recent = restore?.recent ?? false, agents = restore?.agents ?? [] }, cx, dismiss) {
    this.recent = recent;
    this.agents = agents;
    this.sorts = recent ? RECENT_SORTS : SORTS;
    this.name = recent ? "Search recent sessions" : "Search or run";
    this.search = new SessionSearch({ recent });
    this.input = InputState.new({ placeholder: this.name });
    this.dismiss = dismiss;
    this.direct = Boolean(hit);
    this.handle = cx.focus_handle();
    if (hit) {
      this.search.read(cx, hit);
      this.handle.focus();
      return;
    }
    if (restore) {
      this.input.set_value(restore.query);
      this.search.open(cx, this.criteria(restore.prompts), "all", restore.sort, restore);
      this.command = "";
      this.restoreTop = restore.top;
    } else if (recent) {
      this.search.open(cx, this.criteria(false), "all", "closed");
      this.command = "";
    } else this.search.open(cx);
    if (recent && !agents.length && !checking()) cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    this.input.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    this.input.on("change", (_e, cx) => { this.update(cx); cx.notify(); });
    this.input.on("submit", (_e, cx) => {
      if (this.update(cx)) return cx.notify();
      this.pick(this.selected, cx);
    });
    this.input.focus();
    // The host may give the opening overlay focus after its first paint.
    if (!checking()) cx.timer.after(600, () => {
      if (!this.closed && !this.search.detail && this.handle.is_focused()) this.input.focus();
    });
  }

  close() {
    this.closed = true;
    this.search.close();
  }

  get selected() {
    return this.command || this.search.selected;
  }

  /** @param {boolean} prompts */
  criteria(prompts) {
    const query = this.query = this.input.value();
    this.prompts = prompts;
    this.commands = prompts || this.recent ? [] : filter(COMMANDS, query);
    const scope = (prompts ? " you:" : "") + (this.recent ? " is:saved" : "");
    // Close an open quote, or it takes in the filters after it.
    const closed = query.split('"').length % 2 ? query : query + '"';
    return scope ? closed + scope : query;
  }

  /** @param {Context} cx @param {boolean} [prompts] */
  update(cx, prompts = this.prompts) {
    if (this.closed || this.search.detail || (this.input.value() === this.query && prompts === this.prompts)) return false;
    this.restoreTop = "";
    this.search.update(cx, this.criteria(prompts));
    this.command = this.commands[0]?.key ?? "";
    this.lines = []; // Invalidate queued clicks before the next render.
    this.previous = null;
    this.shown = "";
    return true;
  }

  /** @param {Context} cx */
  sort(cx) {
    const s = this.search;
    this.restoreTop = "";
    this.previous = null;
    if (this.command === "more") this.command = "";
    s.update(cx, s.query, s.status, nextSort(s.sort, this.sorts));
    this.input.focus();
  }

  /** @param {Line} line */
  select(line) {
    this.restoreTop = "";
    this.previous = null;
    this.command = line.hit ? "" : line.key;
    this.search.clearFailure();
    if (line.hit) this.search.selected = line.key;
  }

  /** @param {string} key @param {Context} cx @param {boolean} [read] also where a pick resumes */
  pick(key, cx, read = false) {
    const s = this.search;
    if (this.closed || s.detail || !key) return;
    const line = this.lines.find((r) => r.key === key);
    if (!line || line.header || this.update(cx)) return;
    if (line.command) {
      this.dismiss();
      run(line.command);
    } else if (line.hit) {
      if (!s.rows.includes(line.hit)) return;
      this.select(line);
      this.shown = this.lines.indexOf(line) + ":" + key;
      if (this.recent && !read && !line.hit.gone) {
        s.resume(cx, line.hit, this.dismiss);
        return cx.notify();
      }
      s.picked = null;
      this.input.blur();
      this.handle.focus();
      s.read(cx, line.hit, this.prompts);
    } else if (s.more && !s.loading) {
      this.previous = new Set(s.rows.map((r) => r.key));
      s.next(cx);
      this.input.focus();
    }
    cx.notify();
  }

  back() {
    if (this.direct || !this.search.detail) return this.dismiss();
    this.search.back();
    this.input.focus();
  }

  /** @param {Detail} d */
  analyze(d) {
    if (this.closed || this.search.detail !== d || !canOpenInsights(d)) return;
    const { excerpt, ...hit } = d.hit;
    const caller = this.direct ? "sidebar" : "popup";
    let restore = {};
    if (this.direct) run("workbench-spaces.remember-search");
    else {
      const { sort, limit } = this.search;
      const first = lineAt(this.lines.map((line) => line.height), this.scroll.offset().y);
      restore = { ...(this.recent && { recent: true }), agents: this.agents, query: this.query, prompts: this.prompts, sort, limit, selected: hit.key, top: this.lines[first]?.key };
    }
    this.dismiss();
    openInsights({ hit, caller, restore });
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const s = this.search, d = s.detail;
    if (this.closed) return;
    if (e.key === "escape") this.back();
    else if (e.keystroke === "ctrl-r" && !e.is_held && !d?.acting) s.retry(cx);
    else if (d) {
      if (e.keystroke === "cmd-enter" && !e.is_held) s.act(cx, this.dismiss);
      else if (e.keystroke === "ctrl-shift-i" && !e.is_held) this.analyze(d);
      else if (e.key === "left" || e.key === "right") s.page(cx, e.key === "left" ? -1 : 1);
      else if (e.keystroke === "ctrl-p" && !e.is_held) s.prompts(cx, !d.prompts);
      else if ((e.key === "up" || e.key === "down") && d.messages === this.page && this.blocks.length) {
        this.message = Math.max(0, Math.min(this.blocks.length - 1, this.message + (e.key === "up" ? -1 : 1)));
        this.transcript.scroll_to_item(this.message);
      } else return;
    } else if (e.keystroke === "ctrl-s" && !e.is_held) this.sort(cx);
    else if (e.keystroke === "ctrl-p" && !e.is_held) this.update(cx, !this.prompts);
    else if (this.recent && e.keystroke === "ctrl-o") { if (!e.is_held) this.pick(this.selected, cx, true); }
    else if (e.key === "down" || e.key === "up") {
      const choices = this.lines.filter((r) => !r.header);
      const i = choices.findIndex((r) => r.key === this.selected);
      if (choices.length) this.select(choices[(i + choices.length + (e.key === "down" ? 1 : -1)) % choices.length]);
      this.input.focus();
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Theme} t @param {boolean} compact @param {number} height */
  results(t, compact, height) {
    const s = this.search;
    if (this.previous && !s.loading) {
      const next = s.rows.find((r) => !this.previous.has(r.key));
      if (next) {
        this.command = "";
        s.selected = next.key;
      }
      this.previous = null;
    }
    if (!s.more && this.command === "more") this.command = "";
    /** @type {Line[]} */
    const lines = [];
    if (this.commands.length) {
      lines.push({ key: "commands", label: "Commands", height: 22, header: true });
      for (const { key, label } of this.commands) lines.push({ key, label, height: 28, command: key });
    }
    const title = this.prompts ? "Prompts" : !this.query.trim() && ["best", "recent", "closed"].includes(s.sort) ? "Recent sessions" : "Sessions";
    lines.push({ key: "sessions", label: title + " · " + s.counts.all, height: 24, header: true });
    for (const hit of s.rows) lines.push({
      key: hit.key, label: hit.name || hit.id, hit, height: hit.role === "name" ? 44 : 62,
      ...(this.recent && { recent: true, agent: agentOf(this.agents, hit.tool) }),
    });
    if (s.more) lines.push({ key: "more", label: s.loading ? "Loading…" : "Load more", height: 30 });
    if (!s.rows.length && !s.loading && !s.refreshing && !s.warnings.length) {
      lines.push({ key: "empty", label: this.prompts ? "No matching prompts" : "No matching sessions", height: 30, header: true });
    }
    this.lines = lines;
    const selected = this.selected;
    const at = lines.findIndex((r) => r.key === selected);
    const shown = at + ":" + selected;
    if (this.restoreTop && !s.loading) {
      const first = lines.findIndex((r) => r.key === this.restoreTop);
      this.restoreTop = "";
      if (first >= 0) {
        this.shown = shown;
        this.scroll.scroll_to_item(first, "top");
      }
    }
    if (shown !== this.shown && !this.restoreTop) {
      this.shown = shown;
      this.scroll.scroll_to_item(at <= 1 ? 0 : at, at <= 1 ? "top" : "center");
    }
    const list = v_virtual_list("search-results", lines.length, lines.map((r) => r.height), (i) => lines[i].key,
      ({ start, end }) => lines.slice(start, end).map((r) => option(r, r.key === selected, t, compact)))
      .size_full().track_scroll(this.scroll)
      .on_item_click((id, cx) => { if (this.lines === lines) this.pick(id, cx); })
      .when(this.recent, (el) => el.on_item_secondary_click((id, _e, cx) => {
        if (this.lines === lines && lines.some((r) => r.key === id && r.hit)) this.pick(id, cx, true);
      }));
    return div().relative().h(height).min_h(0).role("list_box").accessibility_label(this.recent ? "Recent sessions" : "Commands and sessions")
      .child(list).child(Scrollbar.vertical("search-results").absolute().inset_0());
  }

  /** @param {boolean} compact */
  keys(compact) {
    if (!this.recent) return compact ? "↑↓ select   ↵ open   esc close" : "↑↓ select      ↵ open      ⌃P prompts      ⌃S sort      esc close";
    return compact ? "↑↓ select   ↵ resume   esc close" : "↑↓ select   ↵ resume   ⌃O read   ⌃P prompts   ⌃S sort   esc close";
  }

  /** @param {Theme} t @param {boolean} compact @param {number} height */
  browser(t, compact, height) {
    const s = this.search;
    const controls = height >= 110, footer = height >= 175;
    const failed = s.picked?.error ?? "";
    const warning = [footer ? "" : failed, ...s.warnings].filter(Boolean).join(" · ");
    const status = warning || (s.picked?.acting ? "Opening…" : s.loading ? "Searching…" : s.refreshing ? "Updating…" : "");
    const sort = this.sorts.get(s.sort), filters = this.recent ? RECENT_FILTERS : FILTERS;
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(36).flex_none().mx(3).px(8).gap(8).items_center().rounded(4).border_1()
        .border_color(this.focused ? t.accent : t.input).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).id("search-input").accessibility_label(this.name).flex_1().min_w(0).h_full()))
      .when(controls, (root) => root.child(h_flex().h(32).flex_none().items_center().px(3).gap(4)
        .child(button(t, "prompts", "Prompts", "Search your prompts · ⌃P", (cx) => {
          this.update(cx, !this.prompts);
          this.input.focus();
        }, this.prompts))
        .child(button(t, "sort", compact ? sort.replace(" match", "").replace("Most recent", "Recent") : sort,
          "Sort by " + sort + " · ⌃S to change", (cx) => this.sort(cx)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(warning ? t.blocked : t.muted)
          .tooltip(status || filters.full).child(status || (compact ? "" : filters.short)))
        .when(s.warnings.length > 0, (el) => el.child(button(t, "retry", "Retry", "Retry search · ⌃R", (cx) => s.retry(cx))))))
      .child(this.results(t, compact, Math.max(0, height - 36 - (controls ? 32 : 0) - (footer ? 24 : 0))))
      .when(footer, (root) => root.child(div().h(24).pt(5).px(8).flex_none().truncate().border_t_1().border_color(t.border)
        .text_size(12).text_color(failed ? t.blocked : t.dim).when(Boolean(failed), (el) => el.tooltip(failed)).child(failed || this.keys(compact))));
  }

  /** @param {Detail} d @param {Theme} t @param {number} width @param {number} height */
  messages(d, t, width, height) {
    const { messages } = d;
    const limit = Math.max(16, Math.floor((width - 40) / 10) * Math.max(1, Math.min(6, Math.floor((height - 130) / 24))));
    if (messages !== this.page || limit !== this.blockSize) {
      this.page = messages;
      this.blockSize = limit;
      this.blocks = messageBlocks(d, limit);
      this.message = Math.max(0, this.blocks.findIndex((block) => block.match));
      if (messages.length) this.transcript.scroll_to_item(this.message);
    }
    const note = d.loading ? "Loading messages…" : d.prompts ? "No prompts available" : "No saved messages";
    return v_flex().id("search-transcript").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.transcript)
      .when(!messages.length && !d.error, (el) => el.child(div().px(8).py(6).text_color(t.muted).child(note)))
      .children(this.blocks.map(({ text, heading, match, last }) =>
        v_flex().flex_none().px(8).when(match, (el) => el.bg(t.selected)).when(last, (el) => el.pb(8))
          .when(Boolean(heading), (el) => el.child(div().h(24).pt(5).text_size(12).font_semibold()
            .text_color(match ? t.accent : t.muted).child(heading)))
          .child(div().whitespace_normal().child(text || " "))));
  }

  /** @param {Detail} d @param {Theme} t @param {number} width @param {number} height */
  reader(d, t, width, height) {
    const s = this.search, hit = d.hit;
    const compact = width < 300;
    const verb = hit.terminal ? "Focus" : "Resume";
    const meta = identity(hit, hit.gone ? "Folder removed" : undefined);
    const back = this.direct ? "Close" : "Back";
    return v_flex().size_full().min_h(0)
      .child(h_flex().flex_none().h(32).items_center().gap(6)
        .child(button(t, "back", back, back + " · esc", () => this.back()))
        .child(div().flex_1().min_w(0).truncate().font_semibold().tooltip(hit.name + "\n" + hit.cwd).child(hit.name || hit.id))
        .when(canOpenInsights(d), (el) => el.child(button(t, "insights", "Insights", "Open Insights · ⌃⇧I", () => this.analyze(d))))
        .when(!d.error && !d.loading && !d.acting && !hit.gone, (el) => el.child(button(t, "act", verb, verb + " · ⌘↵", (cx) => {
          if (s.detail === d) s.act(cx, this.dismiss);
        }, true)))
        .when(d.acting, (el) => el.child("Checking…"))
        .when(Boolean(d.error), (el) => el.child(button(t, "retry", "Retry", "Retry · ⌃R", (cx) => s.retry(cx)))))
      .when(height >= 135 || Boolean(d.error), (el) => el.child(div().flex_none().h(22).px(6).truncate()
        .tooltip(d.error || meta + "\n" + hit.cwd).text_size(12).text_color(d.error ? t.blocked : t.muted).child(d.error || meta)))
      .child(this.messages(d, t, width, height))
      .when(height >= 100, (root) => root.child(h_flex().flex_none().h(32).items_center().gap(4).border_t_1().border_color(t.border)
        .child(button(t, "full", "Full", "Show full conversation · ⌃P", (cx) => s.prompts(cx, false), !d.prompts))
        .child(button(t, "you", "You", "Show your prompts only · ⌃P", (cx) => s.prompts(cx, true), d.prompts))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(compact || d.error || d.acting || d.loading || hit.gone ? "" : "⌘↵ " + verb))
        .when(Boolean(d.prev), (el) => el.child(button(t, "earlier", compact ? "←" : "← Earlier", "Earlier messages", (cx) => s.page(cx, -1))))
        .when(Boolean(d.next), (el) => el.child(button(t, "later", compact ? "→" : "Later →", "Later messages", (cx) => s.page(cx, 1))))));
  }

  /** @param {Theme} t @param {number} width @param {number} height @param {Context} cx */
  render(t, width, height, cx) {
    const s = this.search;
    s.sync(cx);
    return v_flex().id("workbench-start").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().max_w(width - 2).max_h(height - 2).min_h(0).p(5).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(s.detail ? this.reader(s.detail, t, width, height - 12) : this.browser(t, width < 300, height - 12));
  }
}
