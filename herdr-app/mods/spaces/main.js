// The sidebar of Spaces and Sessions. Spaces groups checkouts under <root>/projects/<owner>/<repo>/<folder> by repo and
// other local folders by branch, and remote spaces stay separate. Sessions has the same live agents and their sub-agents in
// one flat list. This file has the state of the list, its commands and its frame. In list/, spaces.js draws the rows of
// Spaces, results.js those of Sessions and hits.js its search, frame.js puts them together, head.js is what is above them
// and menus.js has the menus.
// The layout also has the other parts of this mod: the bar at the left edge with its foot, in bar/bar.js, and the title row
// above the sidebar, in list/title.js. host.js has what the bar and this list share.
import { View, div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import {
  spaces, machines, openOverlay, theme, layout, checking, nextCommand, window, knownAgents, settings, props,
} from "herdr";
import { SETTLE, join, moveStored, rowOrder, saveOrder, show, sidebar, stored } from "./host.js";
import { Bar, Foot } from "./bar/bar.js";
import { factsOf } from "./git/io.js";
import { RowDrag } from "./list/drag.js";
import { drawLines, groupsIn, lineToReveal, pickableLines, resumedOf, shownLines } from "./list/frame.js";
import { listHead, noRows } from "./list/head.js";
import { moreResults } from "./list/hits.js";
import { hasKid, keepShutAfter, nextWaiting, reorder, revealTarget, sessionsIn, toggleHerds, waitingJump } from "./list/model.js";
import { resultId } from "./list/outline.js";
import { Picked, clearPicked, pickableIn, pickedActions, pickedBar } from "./list/picked.js";
import { PICKER, resumedNotice } from "./list/results.js";
import { SidebarSearch } from "./list/session-search.js";
import { titleRow } from "./list/title.js";
import { followRuns } from "../../shared/sessions/runs.js";
import { RowFocus } from "../../shared/ui/focus.js";
import { TEXT, TWO_LINES } from "../../shared/ui/look.js";
import { Menu } from "../../shared/ui/menu.js";
import { START_SIZE, popupSize } from "../../shared/ui/popup.js";
import { END, WORDS_WIDTH } from "../../shared/ui/session-row.js";
import { NOTE_WIDTH } from "../../shared/ui/status.js";
import { RowViewport } from "../../shared/ui/viewport.js";
import { SidebarWidth } from "../../shared/window/layout.js";
import { inSessions, openView } from "../../shared/window/views.js";

/** @import { Context } from "gpui-kit" */
/** @import { OverlaySpec } from "herdr" */
/** @import { Facts } from "./git/commands.js" */
/** @import { Entry, Jump, Row, SessionItem } from "./list/model.js" */
/** @import { SessionFilter } from "./list/results.js" */
/** @import { RowMenu } from "./list/rows.js" */
/** @import { Hit } from "../../shared/sessions/search.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>} KnownAgents */
/** @typedef {{step?: string, repo?: string, path?: string, worktree?: string, branch?: string, folder?: string, label?: string, agents?: KnownAgents, profileTsv?: string, session?: {title: string, profile: string, target?: string, id?: string, from?: {id: string, profile: string, folder: string}[]}}} Start */
/** The menu that is open: the `id` of its row, `path`, the checkout whose stash it shows, and `back`, which gives the keyboard to where it was, if that was no row. The popup of what waits has
 * the `scope` of its row, and `key` and `at` of its chosen line. @typedef {{id: string, path: string | null, back?: (() => void) | null, read?: Promise<Facts>, scope?: string, key?: string | null, at?: number}} OpenMenu */

// The buttons of a row.
const BUTTONS = ["new", "more"];
const FOLDED = "workbench-spaces.folded", HERDS = "workbench-spaces.herds", GROUPS = "workbench-spaces.sessions-folded";

// Other windows share storage. Change only the key the user clicked.
/** @param {string} name @param {string} key @param {boolean} on */
function store(name, key, on) {
  const current = stored(name);
  if (on) current.add(key);
  else current.delete(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

export default class RepoSpaces extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { part } = props() ?? {};
    this.top = part === "top";
    /** @type {Bar | Foot | null} */
    this.other = part === "bar" ? new Bar(cx) : part === "foot" ? new Foot(cx) : null;
    if (this.top || this.other) return;
    this.sidebar = new SidebarWidth(layout, settings);
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport();
    /** @type {boolean} */
    this.sessionsView = false;
    /** @type {SessionFilter} */
    this.sessionFilter = "all";
    /** @type {string | null} */
    this.resumedId = null;
    this.sessionScroll = ScrollHandle.new();
    this.sessionViewport = new RowViewport(TWO_LINES);
    this.search = new SidebarSearch({
      filter: () => this.sessionFilter,
      listed: () => this.sessionsView,
      read: (hit) => this.openSearch(hit),
      menu: (hit, cx) => this.openMenu(`hit-${hit.key}`, cx),
    });
    /** @type {Set<string>} */
    this.folded = stored(FOLDED);
    this.herds = stored(HERDS); // the ids of the sessions with collapsed sub-agents
    /** @type {Set<string>} */
    this.foldedGroups = stored(GROUPS); // those of Sessions
    this.drag = new RowDrag({ hover: (id, on, cx) => this.hover(id, on, cx), drop: (from, to) => this.moveRow(from, to) });
    /** @type {string} */
    this.keepShut = null; // the reveal target on which the user shut its collapsed session again, until the reveal moves on
    /** @type {OpenMenu} */
    this.menu = null;
    /** @type {Facts} */
    this.facts = null; // the open menu's checkout's factsOf, null while they load
    /** @type {string} */
    this.hovered = null; // the id of the row under the pointer
    this.picked = new Picked();
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    this.rowMenu = new Menu(this.focus.menuFocus, () => [], (cx) => this.closeMenu(cx)); // draws the menu that is open
    this.filterFocus = cx.focus_handle();
    /** @type {KnownAgents} */
    this.agents = [];
    /** @type {Jump} */
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    this.host = join("list", this);
    if (checking()) return;
    this.startData.preloadProfiles(cx);
    followRuns(cx);
    this.host.start(this, cx);
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      moveStored(this.sessions);
    });
    // Git refreshes run on the timer even when no result needs a redraw.
    cx.timer.every(SETTLE, (cx) => this.engine.refreshDue(cx));
    cx.timer.every(30000, (cx) => { if (window()?.visible && (this.sessionsView || this.hovered || this.focus.hasKeyboard())) cx.notify(); });
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  // The host has new ones after another part closes.
  get engine() { return this.host.engine; }
  get sessions() { return this.host.sessions; }
  get startData() { return this.host.startData; }

  close() {
    this.other?.close();
    if (this.top || this.other) return;
    this.search.close();
    this.viewport.pause();
    this.sessionViewport.pause();
    this.scroll.release();
    this.sessionScroll.release();
    this.filterFocus.release();
    this.rowMenu.scroll.release();
    this.host.leave(this);
  }

  /** A command of the mod, such as a key bound to workbench-spaces.next-waiting. @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "focus") this.focusCommand();
    if (command === "remember-search") this.search.remember();
    if (command === "return-search" || command === "return-search:shown") this.returnSearch(cx);
    if (this.host.takes(this)) {
      if (command === "next-waiting") this.showNextWaiting(cx);
      this.host.command(command, this, cx);
    }
    cx.notify();
  }

  // An operation's end loads the open menu's Stash and Pop state again.
  /** @param {string} path @param {Context} cx */
  gitEnded(path, cx) {
    if (this.menu?.path === path) this.loadFacts(path, cx);
  }

  // Shows the next waiting session or sub-agent, from the app's state now. A
  // jump is a new reveal, so a chip click from an earlier one no longer holds.
  /** @param {Context} cx */
  showNextWaiting(cx) {
    const state = sidebar(spaces()), next = nextWaiting(state, this.jump);
    this.jump = next.jump;
    if (!next.row) return;
    if (this.sessionsView) {
      if (this.search.results.active) this.search.clear(cx, false);
      if (!this.matchesFilter(next.row.session)) this.chooseFilter("all", cx);
      const group = groupsIn(state).find(({ members }) => members.some(({ row }) => row === next.row));
      if (group) this.setGroupFolded(`group-${group.id}`, false, cx);
    }
    this.keepShut = null;
    show(next.row);
  }

  /** @param {string} key @param {Context} cx */
  fold(key, cx) {
    this.setFolded(key, !this.folded.has(key), cx);
  }

  /** @param {string} key @param {boolean} folded @param {Context} cx */
  setFolded(key, folded, cx) {
    if (this.folded.has(key) === folded) return;
    this.folded = store(FOLDED, key, folded);
    cx.notify();
  }

  /** Folds a group of Sessions. @param {string} id @param {boolean} folded @param {Context} cx */
  setGroupFolded(id, folded, cx) {
    if (this.foldedGroups.has(id) === folded) return;
    this.foldedGroups = store(GROUPS, id, folded);
    cx.notify();
  }

  // The chip of the session `e`: an `open` one collapses, also while it only
  // shows to reveal `target`, which then stays hidden. Other windows share
  // storage, so start from what it holds now. A machine whose layout is not
  // ready can hold live sessions that build does not see, so keep their ids.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Context} cx */
  toggleHerd(e, open, target, cx) {
    if (!open) this.keepShut = null;
    else if (hasKid(e, target)) this.keepShut = target;
    const ready = machines().every((m) => m.layout === "ready");
    const ids = toggleHerds(stored(HERDS), e.id, open, sidebar(spaces()).rows, ready);
    localStorage.setItem(HERDS, JSON.stringify(ids));
    this.herds = new Set(ids);
    cx.notify();
  }

  // The tool's entry among the agents the app knows, as in workbench-start: claude
  // and codex by key, agy by the command that starts it.
  /** @param {string} tool */
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  // Loads what Stash and Pop need for the open menu of `path`. Until it loads,
  // and after a read that failed, both stay off as "checking"; the palette's
  // Stash and Pop read again and say what failed.
  /** @param {string} path @param {Context} cx */
  loadFacts(path, cx) {
    this.facts = null;
    const read = factsOf(path).catch(/** @returns {null} */ () => null);
    this.menu.read = read;
    cx.spawn(async (cx) => {
      const facts = await read;
      if (this.menu?.read !== read) return;
      this.facts = facts;
      cx.notify();
    });
  }

  // Opens the menu of the row `id`, with the keyboard in it. No menu keeps the facts of the last one. `back` gives the
  // keyboard to what had it, in place of a row.
  /** @param {string} id @param {Context} cx @param {Partial<RowMenu> | null} [menu] @param {(() => void) | null} [back] */
  openMenu(id, cx, menu = null, back = this.search.focused ? () => this.search.query.focus() : null) {
    this.menu = { id, path: menu?.path ?? null, back };
    this.focus.menuOpening();
    this.rowMenu.on = null;
    this.rowMenu.scroll.scroll_to_item(0);
    this.facts = null;
    if (this.menu.path) this.loadFacts(this.menu.path, cx);
    this.sessions.showHistory(menu?.history ?? null, cx);
    cx.notify();
  }

  // Closing during render needs no second redraw.
  /** @param {Context | null} cx @param {boolean} refocus */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    const { id, back } = this.menu;
    this.menu = null;
    this.sessions.showHistory(null, cx);
    this.focus.menuClosed(id, refocus && !back);
    if (refocus) back?.();
    cx?.notify();
  }

  /** @param {Start} props */
  openStart(props) {
    this.showOverlay(this.host.startSpec(props));
    // The search field gets the keyboard back, see focusCommand.
    if (this.sessionsView && this.search.results.active) this.focus.overlayKeys = true;
  }

  /** @param {Hit} [hit] */
  openSearch(hit) {
    this.showOverlay({ mod: "workbench-start", kind: "popup", ...START_SIZE, props: hit ? { step: "search", hit } : { step: "search" } });
    if (this.search.focused || this.sessionsView && this.search.results.active) this.focus.overlayKeys = true;
  }

  // Opens the overlay `spec`, a popup or dialog, after noting whether the
  // sidebar had the keyboard: the "focus" after it closes gives it back only then.
  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    this.focus.overlayOpening();
    openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
  }

  // The bar says whether the list shows Spaces or Sessions.
  followView() {
    const sessions = inSessions();
    if (this.sessionsView === sessions) return;
    this.closeMenu(null, false);
    this.hovered = null;
    this.resumedId = null;
    this.sessionsView = sessions;
  }

  // The search from which the user opened Insights.
  /** @param {Context} cx */
  returnSearch(cx) {
    if (!this.search.insights) return;
    openView("sessions");
    this.followView();
    this.search.goBack(cx);
  }

  /** @param {SessionFilter} filter @param {Context} cx */
  chooseFilter = (filter, cx) => {
    this.resumedId = null;
    if (this.search.results.active) this.search.chooseFilter(filter, cx);
    else if (this.sessionFilter !== filter) {
      if (this.focus.hasKeyboard()) this.filterFocus.focus();
      this.sessionFilter = filter;
      this.sessionViewport.lastFocus = this.sessionViewport.revealed = null;
      this.sessionScroll.scroll_to_item(0);
      this.sessionViewport.count = -1; // Remeasure even if both filters have the same count.
    }
    cx.notify();
  };

  /** @param {Row["session"]} item */
  matchesFilter = (item) => this.sessionFilter === "all" || item?.state === this.sessionFilter;

  // A terminal can move, exit or start a new turn before this row receives
  // its click or Enter. Never act on an old row or its replacement by index.
  /** @param {SessionItem} item @param {Context} cx */
  pickSession(item, cx) {
    if (!this.sessionsView || this.search.results.active) return;
    const { items, shown } = sidebar(spaces(), this.startData.pins);
    const fresh = sessionsIn(items).find((choice) => choice.key === item.key);
    if (!fresh || !this.matchesFilter(fresh) || fresh.state !== item.state || fresh.row.status !== item.row.status ||
      fresh.checkout !== item.checkout || fresh.tool !== item.tool || fresh.pid !== item.pid || fresh.since !== item.since) {
      cx.notify();
      return;
    }
    this.jump = waitingJump(fresh.row, shown);
    show(fresh.row);
  }

  // Each view keeps its keyboard row until the active pane changes.
  focusCommand() {
    const { shown, items } = sidebar(spaces(), this.startData.pins);
    if (this.sessionsView && this.search.results.active) {
      if (this.focus.overlayKeys !== false) this.search.query.focus();
      this.focus.overlayKeys = null;
      return;
    }
    const { lastFocus } = this.sessionsView ? this.sessionViewport : this.viewport;
    if (lastFocus && this.focus.listed.includes(lastFocus)) return this.focus.focusCommand(lastFocus);
    if (this.sessionsView) {
      const item = sessionsIn(items).find((item) => item.row === shown && this.matchesFilter(item));
      return this.focus.focusCommand(item && resultId(item), this.filterFocus);
    }
    this.focus.focusCommand(shown && (shown.kids ? shown.id : `sub-${shown.terminal}`));
  }

  // Whether the row `id` has the keyboard.
  /** @param {string} id */
  isFocused(id) {
    return Boolean(this.focus.handles.get(id)?.is_focused());
  }

  // Whether the row `id` or one of its buttons has the keyboard. The row shows
  // its buttons then: a Tab onto one that went away would lose the keyboard.
  /** @param {string} id */
  holdsKeyboard(id) {
    return this.isFocused(id) || BUTTONS.some((name) => this.isFocused(`button-${name}-${id}`));
  }

  /** Whether the pointer, the keyboard or the open menu is on the row. @param {string} id */
  reaches(id) {
    return this.hovered === id || this.holdsKeyboard(id) || this.menu?.id === id;
  }

  // The row under the pointer: `on` when the pointer enters the row `id`.
  /** @param {string} id @param {boolean} on @param {Context} cx */
  hover(id, on, cx) {
    const next = on ? id : this.hovered === id ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  // Moves the dragged row `from` to the place of its peer `to`.
  /** @param {string} from @param {string} to */
  moveRow(from, to) {
    // Another window can reorder or close a row during the drag.
    // Missing rows can be pins still loading or belong to an offline machine.
    /** @type {Iterable<string>} */
    const keep = !this.startData.pins || machines().some((m) => m.layout !== "ready") ? rowOrder() : [];
    const order = reorder(sidebar(spaces(), this.startData.pins).siblings, from, to, keep);
    if (!order) return;
    saveOrder(order);
    this.host.asked = null;
  }

  // The last session of a menu left its group or this filter, and the missing row cannot take the keyboard.
  /** @param {string[]} ids of the lines @param {Context} cx */
  dropMenu(ids, cx) {
    const { menu } = this;
    if (!menu || menu.id === PICKER || ids.includes(menu.id) || this.focus.listed.includes(menu.id)) return;
    cx.timer.after(0, (cx) => {
      if (this.menu !== menu) return;
      this.focus.menuKeys = false;
      this.closeMenu(cx);
    });
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    if (this.top) return titleRow(t);
    if (this.other) return this.other.render(cx, t);
    this.followView();
    const width = this.sidebar.read(), flat = this.sessionsView, finding = flat && this.search.results.active;
    this.tight = width < NOTE_WIDTH;
    this.wide = width >= WORDS_WIDTH;
    const { viewport, scroll } = finding ? this.search : flat ? { viewport: this.sessionViewport, scroll: this.sessionScroll } : this;
    for (const other of [this.viewport, this.sessionViewport, this.search.viewport]) if (other !== viewport) other.pause();
    const sp = spaces();
    this.startData.refreshPins(cx);
    const state = sidebar(sp, this.startData.pins, this.host.accounts.names(this.startData.profileCache?.tsv)), { items, active, rows } = state;
    this.host.track(sp, state, cx);
    this.engine.show(state.open, cx);
    const target = revealTarget(state.shown, this.jump, rows);
    this.keepShut = keepShutAfter(this.keepShut, target);
    const shown = shownLines(this, state, target, cx), { lines } = shown;
    const picked = this.picked.among(pickableIn(items)).length;
    this.picked.drawn = pickableLines(lines);
    const activeId = finding ? `${shown.activeAt}:${this.search.results.selected}` : target ?? state.shown?.terminal ?? active;
    const reveal = lineToReveal(this, shown, activeId, viewport, cx), resumed = resumedOf(this, shown.choices);
    // With the last line comes the space below it.
    if (reveal >= 0) scroll.scroll_to_item(reveal === lines.length - 1 ? lines.length : reveal);
    if (reveal >= 0 || lines.length !== viewport.count) viewport.watch(scroll, cx);
    viewport.count = lines.length;
    const out = lines.length ? [...drawLines(this, lines, state.siblings, target, viewport, reveal, t), div().h(END).flex_none()] : noRows(this, shown, t);
    this.focus.sync(cx);
    this.dropMenu(lines.map((line) => line.id), cx);
    return v_flex().id("workbench-spaces").size_full().min_h(0).bg(t.chrome).text_size(TEXT)
      .on_size_change(this.sidebar.measure)
      .on_hover((over, cx) => {
        if (!over) return;
        this.startData.preloadProfiles(cx);
        this.startData.refreshPins(cx, true);
      })
      .on_window_mouse_move((e, cx) => {
        this.drag.windowMove(e, cx);
        if (e.pressed_button === "left") viewport.watch(scroll, cx);
      })
      .on_window_mouse_up("left", (e, cx) => {
        this.drag.windowUp(e, cx);
        // A press on a row's "…" or menu, which keep it from the row, also ends keyboard focus.
        this.focus.pointerUsed(cx);
        viewport.watch(scroll, cx);
      })
      .on_key_down((e, cx) => {
        if (e.keystroke === "escape" && picked && this.focus.hasKeyboard()) clearPicked(this, cx);
        this.focus.keyMoved(e, cx);
      })
      .on_key_up((e, cx) => {
        if (e.keystroke === "space") this.focus.spaceUp(cx);
        // The key down for Tab into this sidebar went to the previous view.
        if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.focus.keyMoved(e, cx);
      })
      .on_mouse_up("left", (_e, cx) => this.drag.cancel(cx))
      .children(listHead(this, shown, state.waiting, width, t))
      .child(v_flex().id(flat ? "sessions-list" : "spaces-list").flex_1().min_h(0).px(8)
        .when(finding, (el) => el.role("list_box").accessibility_label("Session search results"))
        .overflow_y_scrollbar().mode("always").track_scroll(scroll)
        .on_size_change((_size, cx) => viewport.watch(scroll, cx))
        .on_scroll_wheel((_e, cx) => viewport.watch(scroll, cx))
        .on_hover((over, cx) => {
          viewport.hovered = over;
          if (over) viewport.watch(scroll, cx);
        })
        .children(out))
      .when(finding && this.search.results.more && !this.search.results.loading, (el) => el.child(moreResults(this, t)))
      .when(picked > 0, (el) => el.child(pickedBar(picked, t, pickedActions(this))))
      .when(Boolean(resumed), (el) => el.child(resumedNotice(this, resumed, t)));
  }
}
