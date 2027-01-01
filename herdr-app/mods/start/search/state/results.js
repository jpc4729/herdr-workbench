// The search of the sidebar: sessions, and the views that a word can open. It keeps its list and scroll position while a
// result is open. A hit from the sidebar skips that list and returns directly to the sidebar.
// `recent` lists the sessions that are not open, of all tools and folders. There a pick resumes one.
import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, closeOverlay, props, run } from "herdr";
import { RECENT_SORTS, SORTS, nextSort } from "../../../../shared/sessions/search/model.js";
import { SessionSearch } from "../../../../shared/sessions/search/search.js";
import { focusAgain, followTyping } from "../../../../shared/ui/keyboard.js";
import { DIALOG_ROW, TWO_LINES } from "../../../../shared/ui/look.js";
import { openInsights } from "../../../../shared/window/insights.js";
import { agentsOn } from "../../../../shared/window/agents.js";
import { openStart } from "../../../../shared/window/start.js";
import { agentOf } from "../../../../shared/tools.js";
import { SECTION_HEIGHT, filter, lineAt } from "../../model/rows.js";
import { canOpenInsights, hitName } from "./hits.js";

/** @import { Context } from "gpui-kit" */
/** @import { Detail } from "../../../../shared/sessions/search/model.js" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { KnownAgent } from "../../../../shared/tools.js" */
/** @typedef {{step: "search", hit?: Hit, recent?: boolean, query?: string, restore?: {recent?: boolean, query: string, prompts: boolean, sort: string, limit: number, selected: string, top: string}}} SearchProps */
/** `agent` is the tool of a recent session. @typedef {{key: string, label: string, height: number, header?: boolean, command?: string, hit?: Hit, recent?: boolean, agent?: KnownAgent}} Line */


// Only actions that open a view or navigate, with the words of the palette, which owns the rest.
const COMMANDS = [
  { key: "app.palette", label: "Open command palette" },
  { key: "workbench-spaces.next-waiting", label: "Agents: Go to next waiting" },
  { key: "workbench-spaces.accounts", label: "Accounts: Show usage…" },
  { key: "workbench-spaces.git-output", label: "Git: Show Git output" },
];
const EXCERPT = 18; // in px: the line of a match

/** The lines of the list. @param {Finder} finder @returns {Line[]} */
function linesOf({ search: s, commands, prompts, query, recent }) {
  /** @type {Line[]} */
  const lines = [];
  if (commands.length) lines.push({ key: "commands", label: "Views", height: SECTION_HEIGHT, header: true });
  for (const { key, label } of commands) lines.push({ key, label, height: DIALOG_ROW, command: key });
  const title = prompts ? "Prompts" : !query.trim() && ["best", "recent", "closed"].includes(s.sort) ? "Recent sessions" : "Sessions";
  if (s.rows.length) lines.push({ key: "sessions", label: `${title} · ${s.counts.all}`, height: SECTION_HEIGHT, header: true });
  for (const hit of s.rows) lines.push({
    key: hit.key, label: hitName(hit), hit, height: hit.role === "name" ? TWO_LINES : TWO_LINES + EXCERPT, ...recent && { recent, agent: agentOf(agentsOn("").agents, hit.tool) },
  });
  if (s.more) lines.push({ key: "more", label: s.loading ? "Loading more…" : "Load more", height: DIALOG_ROW });
  return lines;
}

export class Finder {
  scroll = VirtualListScrollHandle.new();
  prompts = false;
  focused = false;
  /** The user closed the popup. Until it goes, no key does anything. */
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
  /** The session whose menu is open. @type {Hit | null} */
  menu = null;

  /** @param {SearchProps} props @param {Context} cx */
  constructor({ hit, restore, recent = restore?.recent ?? false, query = "" }, cx) {
    this.recent = recent;
    this.sorts = recent ? RECENT_SORTS : SORTS;
    this.name = recent ? "Search sessions to resume" : "Search sessions or go to a view";
    this.search = new SessionSearch({ recent });
    this.input = InputState.new({ placeholder: this.name });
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
    if (recent && !checking()) agentsOn("").find(cx);
    followTyping(this.input, (typing) => { this.focused = typing; });
    this.input.on("change", (_e, cx) => { this.update(cx); cx.notify(); });
    this.input.on("submit", (_e, cx) => {
      if (this.update(cx)) return cx.notify();
      this.pick(this.selected, cx);
    });
    this.input.focus();
    if (!checking()) focusAgain(cx, () => {
      if (!this.search.detail && !this.menu && this.handle.is_focused()) this.input.focus();
    });
  }

  dismiss = () => {
    this.closed = true;
    this.search.close();
    closeOverlay(props().overlay);
  };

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

  /** Its button goes away, and GPUI would drop the keyboard. @param {Context} cx */
  retry(cx) {
    (this.search.detail ? this.handle : this.input).focus();
    this.search.retry(cx);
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
    if (line.hit) this.search.select(line.key);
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
    this.search.resume(cx, hit, this.dismiss);
  }

  /** @param {Hit} hit @param {Context} cx */
  read(hit, cx) {
    this.input.blur();
    this.handle.focus();
    this.search.read(cx, hit, this.prompts);
  }

  /** The session `key`, whose menu can open now. @param {string} key */
  openMenu(key) {
    const line = this.lines.find((r) => r.key === key);
    if (this.closed || !line?.hit || this.search.picked?.acting) return null;
    this.select(line);
    this.input.blur();
    return this.menu = line.hit;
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
      restore = { ...(this.recent && { recent: true }), query: this.query, prompts: this.prompts, sort, limit, selected: hit.key, top: this.lines[first]?.key };
    }
    this.dismiss();
    openInsights({ hit, caller, restore });
  }

  /** ↑ and ↓. @param {1 | -1} step */
  move(step) {
    const choices = this.lines.filter((r) => !r.header), i = choices.findIndex((r) => r.key === this.selected);
    if (choices.length) this.select(choices[(i + choices.length + step) % choices.length]);
    this.input.focus();
  }

  /** Makes the lines of the list, and brings the highlight into view when it moved. */
  arrange() {
    const s = this.search;
    if (this.previous && !s.loading) {
      const next = s.rows.find((r) => !this.previous.has(r.key));
      if (next) {
        this.command = "";
        s.select(next.key);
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

  /** Starts a new session from it. @param {Hit} hit @param {string} step */
  startFrom(hit, step) {
    this.dismiss();
    openStart({ step, folder: hit.cwd, session: { id: hit.id, profile: hit.profile, title: hitName(hit) } });
  }
}
