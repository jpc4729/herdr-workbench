// The search of the sidebar: sessions, and the views that a word can open. It keeps its list and scroll position while a
// result is open. A hit from the sidebar skips that list and returns directly to the sidebar.
// `recent` lists the sessions that are not open, of all tools and folders. There Enter resumes one, ⌃O reads it
// and a right-click or ⇧F10 shows what else it can do.
import { loadAgentLogos } from "../../../shared/window/start.js";
import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, run } from "herdr";
import { openInsights } from "../../../shared/window/insights.js";
import { RECENT_SORTS, SORTS, SessionSearch, nextSort } from "../../../shared/sessions/search.js";
import { dialogFrame, dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { PopupMenu } from "../../../shared/ui/layout/menu.js";
import { hitName, identity } from "./hits.js";
import { filter, lineAt } from "../model.js";
import { Transcript, canOpenInsights, reader } from "./reader.js";
import { browser, linesOf } from "./results.js";
import { sessionGroups } from "./session-menu.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Hit } from "../../../shared/sessions/request.js" */
/** @import { Detail } from "../../../shared/sessions/search.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { KnownAgent } from "../model.js" */
/** @import { Line } from "./results.js" */
/** @typedef {{step: "search", hit?: Hit, recent?: boolean, query?: string, agents?: KnownAgent[], restore?: {recent?: boolean, agents?: KnownAgent[], query: string, prompts: boolean, sort: string, limit: number, selected: string, top: string}}} SearchProps */

// Only actions that open a view or navigate, with the words of the palette, which owns the rest.
const COMMANDS = [
  { key: "app.palette", label: "Open command palette" },
  { key: "workbench-spaces.next-waiting", label: "Agents: Go to next waiting" },
  { key: "workbench-spaces.accounts", label: "Accounts: Show usage…" },
  { key: "workbench-spaces.git-output", label: "Git: Show Git output" },
];
const EDGES = 2 + 12, TITLE = 24, GAP = 4; // in px: the border and the space around all, and the title with the space below it

export class SearchPopup {
  scroll = VirtualListScrollHandle.new();
  transcript = new Transcript();
  prompts = false;
  focused = false;
  closed = false;
  query = "";
  /** The text that the popup opened with, which Esc does not clear. */
  opening = "";
  commands = COMMANDS;
  command = COMMANDS[0].key;
  shown = "";
  restoreTop = "";
  /** @type {Set<string> | null} */
  previous = null;
  /** @type {Line[]} */
  lines = [];
  /** The open menu of a session. @type {{hit: Hit, menu: PopupMenu} | null} */
  menu = null;
  /** What the picked session does now or could not do. @type {"resume" | "continue"} */
  trying = "resume";

  /** @param {SearchProps} props @param {Context} cx @param {() => void} dismiss */
  constructor({ hit, restore, recent = restore?.recent ?? false, query = "", agents = restore?.agents ?? [] }, cx, dismiss) {
    this.recent = recent;
    this.agents = agents;
    this.sorts = recent ? RECENT_SORTS : SORTS;
    this.name = recent ? "Search sessions to resume" : "Search sessions or go to a view";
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
      this.opening = query;
      this.input.set_value(query);
      this.input.set_selected_range({ start: query.length, end: query.length });
      this.search.open(cx, this.criteria(false), "all", "closed");
      this.command = "";
    } else this.search.open(cx);
    if (recent && !agents.length && !checking()) loadAgentLogos(this, cx);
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
      if (!this.closed && !this.search.detail && !this.menu && this.handle.is_focused()) this.input.focus();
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
    if (this.closed || this.search.detail || this.menu || (this.input.value() === this.query && prompts === this.prompts)) return false;
    this.restoreTop = "";
    this.search.update(cx, this.criteria(prompts));
    this.command = this.commands[0]?.key ?? "";
    this.lines = []; // Invalidate queued clicks before the next render.
    this.previous = null;
    this.shown = "";
    return true;
  }

  /** @param {Context} cx */
  clear(cx) {
    this.input.set_value("");
    this.update(cx);
    this.input.focus();
    cx.notify();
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
      if (this.recent && !read && !line.hit.gone) this.resume(line.hit, cx);
      else this.read(line.hit, cx);
    } else if (s.more && !s.loading) {
      this.previous = new Set(s.rows.map((r) => r.key));
      s.next(cx);
      this.input.focus();
    }
    cx.notify();
  }

  /** @param {Hit} hit @param {Context} cx */
  resume(hit, cx) {
    this.trying = "resume";
    this.search.resume(cx, hit, this.dismiss);
  }

  /** @param {Hit} hit @param {Context} cx */
  read(hit, cx) {
    this.search.picked = null;
    this.input.blur();
    this.handle.focus();
    this.search.read(cx, hit, this.prompts);
  }

  /** Opens the menu of the session `key`. @param {string} key @param {Context} cx */
  openMenu(key, cx) {
    const line = this.lines.find((r) => r.key === key);
    if (this.closed || !line?.hit || this.search.picked?.acting) return;
    this.select(line);
    this.input.blur();
    this.menu = { hit: line.hit, menu: new PopupMenu(cx, () => sessionGroups(this, line.hit), "", (cx) => this.closeMenu(cx)) };
  }

  /** @param {Context} cx */
  closeMenu(cx) {
    this.menu = null;
    this.input.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  back(cx) {
    if (this.menu) return this.closeMenu(cx);
    if (this.direct || !this.search.detail) return this.dismiss();
    this.search.back();
    this.input.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  escape(cx) {
    const value = this.input.value();
    if (this.search.detail || !value || value === this.opening) this.back(cx);
    else this.clear(cx);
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
    const s = this.search, d = s.detail, once = !e.is_held;
    if (this.closed || this.menu) return; // the menu takes its own keys
    if (e.key === "escape") this.escape(cx);
    else if (e.keystroke === "ctrl-r" && once && !d?.acting) s.retry(cx);
    else if (d ? !this.readerKey(e, d, cx) : !this.listKey(e, cx)) return;
    cx.stop_propagation();
    cx.notify();
  }

  /** Whether the reader took the key. @param {KeyEvent} e @param {Detail} d @param {Context} cx */
  readerKey(e, d, cx) {
    const s = this.search, once = !e.is_held;
    if (e.keystroke === "cmd-enter" && once) s.act(cx, this.dismiss);
    else if (e.keystroke === "ctrl-shift-i" && once) this.analyze(d);
    else if (e.key === "left" || e.key === "right") s.page(cx, e.key === "left" ? -1 : 1);
    else if (e.keystroke === "ctrl-p" && once) s.prompts(cx, !d.prompts);
    else return (e.key === "up" || e.key === "down") && this.transcript.move(d, e.key === "up" ? -1 : 1);
    return true;
  }

  /** Whether the list took the key. @param {KeyEvent} e @param {Context} cx */
  listKey(e, cx) {
    const once = !e.is_held;
    if (e.keystroke === "ctrl-s" && once) this.sort(cx);
    else if (e.keystroke === "ctrl-p" && once) this.update(cx, !this.prompts);
    else if (this.recent && ["menu", "shift-f10"].includes(e.keystroke)) this.openMenu(this.selected, cx);
    else if (this.recent && e.keystroke === "ctrl-o") { if (once) this.pick(this.selected, cx, true); }
    else if (e.key === "down" || e.key === "up") {
      const choices = this.lines.filter((r) => !r.header), i = choices.findIndex((r) => r.key === this.selected);
      if (choices.length) this.select(choices[(i + choices.length + (e.key === "down" ? 1 : -1)) % choices.length]);
      this.input.focus();
    } else return false;
    return true;
  }

  /** Makes the lines of the list, and brings the highlight into view when it moved. */
  arrange() {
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
    const lines = this.lines = linesOf(this), selected = this.selected;
    const at = lines.findIndex((r) => r.key === selected), shown = `${at}:${selected}`;
    if (this.restoreTop && !s.loading) {
      const first = lines.findIndex((r) => r.key === this.restoreTop);
      this.restoreTop = "";
      if (first >= 0) {
        this.shown = shown;
        this.scroll.scroll_to_item(first, "top");
      }
    }
    if (shown === this.shown || this.restoreTop || !lines.length) return;
    this.shown = shown;
    this.scroll.scroll_to_item(at <= 1 ? 0 : at, at <= 1 ? "top" : "center");
  }

  /** @param {Theme} t @param {number} width @param {number} height @param {Context} cx */
  render(t, width, height, cx) {
    const s = this.search, { detail } = s, room = height - EDGES, hit = this.menu?.hit ?? detail?.hit;
    s.sync(cx);
    const root = dialogFrame("workbench-start", t, { tight: true }).track_focus(this.handle).max_w(width - 2).max_h(height - 2).on_key_down((e, cx) => this.onKey(e, cx));
    if (!hit) {
      this.arrange();
      return root.children(browser(this, t, width, room));
    }
    const back = this.direct ? undefined : (/** @type {Context} */ cx) => this.back(cx), below = room - TITLE - GAP;
    root.child(dialogTitle(hitName(hit), this.dismiss, t, { back }).h(TITLE).pl(back ? 2 : 8).pr(2).tooltip([hitName(hit), identity(hit, hit.gone ? "Folder removed" : ""), hit.cwd].join("\n")));
    return this.menu ? root.child(this.menu.menu.draw(t, below)) : root.children(reader(this, detail, t, width, below));
  }
}
