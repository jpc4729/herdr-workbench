// The list of Spaces and Sessions. Spaces groups checkouts under <root>/projects/<owner>/<repo>/<folder> by repo and other
// local folders by branch, and remote spaces stay separate. Sessions has the same live agents and their sub-agents in one flat
// list. This file has the parts of the list, its commands and its frame. spaces.js draws the rows of Spaces, sessions.js those
// of Sessions and search.js its search, frame.js puts them together, head.js is what is above them and menu.js has the menus.
import { div } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { checking, machines, window } from "herdr";
import { Chosen } from "../state/chosen.js";
import { RowDrag } from "../state/drag.js";
import { Folds } from "../state/folds.js";
import { resultId } from "../state/rows.js";
import { Picked } from "../state/picked.js";
import { SidebarSearch } from "../state/search.js";
import { ListViewport } from "../state/viewport.js";
import { drawLines, groupsIn, lineToReveal, pickableLines, shownLines } from "./frame.js";
import { listHead, noRows } from "./head.js";
import { moreResults } from "./search.js";
import { clearPicked, pickedActions, pickedBar } from "./picked.js";
import { PICKER, resumedNotice } from "./sessions.js";
import { StashFacts } from "../../git/state/stash.js";
import { reorder } from "../../model/order.js";
import { pickableIn } from "../../model/places.js";
import { revealTarget, sessionsIn } from "../../model/waiting.js";
import { join, showOverlay } from "../../state/host.js";
import { SETTLE, rowOrder } from "../../state/order.js";
import { show, sidebar } from "../../state/sidebar.js";
import { moveStored } from "../../state/stored.js";
import { followRuns } from "../../../../shared/sessions/live/runs.js";
import { RowFocus } from "../../../../shared/ui/lists/focus.js";
import { watched } from "../../../../shared/ui/lists/lines.js";
import { TEXT, TWO_LINES } from "../../../../shared/ui/look.js";
import { Menu } from "../../../../shared/ui/layout/menu.js";
import { END, NOTE_WIDTH, WORDS_WIDTH, dropMenu, hoverRow } from "../../../../shared/sessions/live/session-row.js";
import { SidebarWidth } from "../../../../shared/window/layout/sidebar.js";
import { agentsOn } from "../../../../shared/window/agents.js";
import { startPopup } from "../../../../shared/window/start.js";
import { openView } from "../../../../shared/window/layout/views.js";

/** @import { Context } from "gpui-kit" */
/** @import { OverlaySpec } from "herdr" */
/** @import { SessionFilter, SessionItem } from "../../model/waiting.js" */
/** @import { Part, Start } from "../../state/host.js" */
/** @import { RowMenu } from "./rows.js" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** The menu that is open: the `id` of its row, `path`, the checkout whose stash it shows, and `back`, which gives the keyboard to where it was, if that was no row. The popup of what waits has
 * the `scope` of its row, and `key` and `at` of its chosen line. @typedef {{id: string, path: string | null, back?: (() => void) | null, scope?: string, key?: string | null, at?: number}} OpenMenu */

// The buttons of a row.
const BUTTONS = ["new", "more"];

export class List {
  /** @param {Context} cx */
  constructor(cx) {
    this.sidebar = new SidebarWidth();
    this.scroll = ScrollHandle.new();
    this.viewport = new ListViewport();
    this.chosen = new Chosen();
    this.sessionScroll = ScrollHandle.new();
    this.sessionViewport = new ListViewport(TWO_LINES);
    this.search = new SidebarSearch({
      filter: () => this.chosen.filter,
      listed: () => this.chosen.sessionsView,
      read: (hit) => this.openSearch(hit),
      menu: (hit, cx) => this.openMenu(`hit-${hit.key}`, cx),
    });
    this.folds = new Folds();
    this.drag = new RowDrag({ hover: (id, on, cx) => hoverRow(this, id, on, cx), drop: (from, to) => this.moveRow(from, to) });
    /** @type {OpenMenu} */
    this.menu = null;
    this.stash = new StashFacts();
    /** @type {string} */
    this.hovered = null; // the id of the row under the pointer
    this.picked = new Picked();
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    this.rowMenu = new Menu(this.focus.menuFocus, () => [], (cx) => this.closeMenu(cx)); // draws the menu that is open
    this.filterFocus = cx.focus_handle(); // also for a button that goes away with its filter: GPUI would drop the keyboard
    /** What the host needs of the list. @type {Part} */
    this.part = { showOverlay: (spec) => this.showOverlay(spec), openStart: (props) => this.openStart(props), gitEnded: (path, cx) => this.gitEnded(path, cx) };
    this.host = join("list", this.part);
    if (checking()) return;
    this.startData.preloadProfiles(cx);
    followRuns(cx);
    this.host.start(this.part, cx);
    moveStored(this.sessions.forgotten, cx);
    // Git refreshes run on the timer even when no result needs a redraw.
    cx.timer.every(SETTLE, (cx) => this.engine.refreshDue(cx));
    cx.timer.every(30000, (cx) => { if (window()?.visible && (this.chosen.sessionsView || this.hovered || this.focus.hasKeyboard())) cx.notify(); });
    agentsOn("").find(cx);
  }

  // The host has new ones after another part closes.
  get engine() { return this.host.engine; }
  get sessions() { return this.host.sessions; }
  get startData() { return this.host.startData; }

  close() {
    this.host.leave(this.part);
  }

  /** A command of the mod, such as a key bound to workbench-spaces.next-waiting. @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "focus") this.focusCommand();
    if (command === "remember-search") this.search.remember();
    if (command === "return-search" || command === "return-search:shown") this.returnSearch(cx);
    if (this.host.takes(this.part)) {
      if (command === "next-waiting") this.showNextWaiting(cx);
      this.host.command(command, this.part, cx);
    }
    cx.notify();
  }

  // An operation's end loads the open menu's Stash and Pop state again.
  /** @param {string} path @param {Context} cx */
  gitEnded(path, cx) {
    if (this.menu?.path === path) this.stash.load(path, cx);
  }

  // Shows the next waiting session or sub-agent, from the app's state now. A
  // jump is a new reveal, so a chip click from an earlier one no longer holds.
  /** @param {Context} cx */
  showNextWaiting(cx) {
    const state = sidebar(), next = this.chosen.jump.next(state);
    if (!next) return;
    if (this.chosen.sessionsView) {
      if (this.search.results.active) this.search.clear(cx, false);
      if (!this.chosen.matches(next.session)) this.chooseFilter("all", cx);
      const group = groupsIn(state).find(({ members }) => members.some(({ row }) => row === next));
      if (group) this.folds.setGroup(`group-${group.id}`, false, cx);
    }
    this.folds.reveal(null);
    show(next);
    cx.notify();
  }

  // Opens the menu of the row `id`, with the keyboard in it. No menu keeps the facts of the last one. `back` gives the
  // keyboard to what had it, in place of a row.
  /** @param {string} id @param {Context} cx @param {Partial<RowMenu> | null} [menu] @param {(() => void) | null} [back] */
  openMenu(id, cx, menu = null, back = this.search.focused ? () => this.search.query.focus() : null) {
    this.menu = { id, path: menu?.path ?? null, back };
    this.focus.menuOpening();
    this.rowMenu.on = null;
    this.rowMenu.scroll.scroll_to_item(0);
    this.stash.clear();
    if (this.menu.path) this.stash.load(this.menu.path, cx);
    this.sessions.showHistory(menu?.history ?? null, cx);
    menu?.opened?.(cx);
    cx.notify();
  }

  // Closing during render needs no second redraw.
  /** @param {Context | null} cx @param {boolean} refocus */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    const { id, back } = this.menu;
    this.menu = null;
    this.stash.clear();
    this.sessions.showHistory(null, cx);
    this.focus.menuClosed(id, refocus && !back);
    if (refocus) back?.();
    cx?.notify();
  }

  /** @param {Start} props */
  openStart(props) {
    this.showOverlay(this.host.startSpec(props));
    // The search field gets the keyboard back, see focusCommand.
    if (this.chosen.sessionsView && this.search.results.active) this.focus.overlayKeys = true;
  }

  /** @param {Hit} [hit] */
  openSearch(hit) {
    this.showOverlay(startPopup(hit ? { step: "search", hit } : { step: "search" }));
    if (this.search.focused || this.chosen.sessionsView && this.search.results.active) this.focus.overlayKeys = true;
  }

  // Opens the overlay `spec`, a popup or dialog, after noting whether the
  // sidebar had the keyboard: the "focus" after it closes gives it back only then.
  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    showOverlay(this.focus, spec);
  }

  // The bar says whether the list shows Spaces or Sessions.
  followView() {
    if (!this.chosen.follow()) return;
    this.closeMenu(null, false);
    this.hovered = null;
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
    if (this.search.results.active) this.search.chooseFilter(filter, cx);
    else if (this.chosen.choose(filter)) {
      if (this.focus.hasKeyboard()) this.filterFocus.focus();
      this.sessionViewport.restart();
      this.sessionScroll.scroll_to_item(0);
    }
    cx.notify();
  };

  // A terminal can move, exit or start a new turn before this row receives
  // its click or Enter. Never act on an old row or its replacement by index.
  /** @param {SessionItem} item @param {Context} cx */
  pickSession(item, cx) {
    if (!this.chosen.sessionsView || this.search.results.active) return;
    const { items, shown } = sidebar(this.startData.pins);
    const fresh = sessionsIn(items).find((choice) => choice.key === item.key);
    if (fresh && this.chosen.matches(fresh) && fresh.state === item.state && fresh.row.status === item.row.status &&
      fresh.checkout === item.checkout && fresh.tool === item.tool && fresh.pid === item.pid && fresh.since === item.since) {
      this.chosen.jump.to(fresh.row, shown);
      show(fresh.row);
    }
    cx.notify();
  }

  // Each view keeps its keyboard row until the active pane changes.
  focusCommand() {
    const { shown, items } = sidebar(this.startData.pins), { sessionsView } = this.chosen;
    if (sessionsView && this.search.results.active) {
      if (this.focus.overlayKeys !== false) this.search.query.focus();
      this.focus.overlayKeys = null;
      return;
    }
    const { lastFocus } = sessionsView ? this.sessionViewport : this.viewport;
    if (lastFocus && this.focus.listed.includes(lastFocus)) return this.focus.focusCommand(lastFocus);
    if (sessionsView) {
      const item = sessionsIn(items).find((item) => item.row === shown && this.chosen.matches(item));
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

  // Moves the dragged row `from` to the place of its peer `to`.
  /** @param {string} from @param {string} to */
  moveRow(from, to) {
    // Another window can reorder or close a row during the drag.
    // Missing rows can be pins still loading or belong to an offline machine.
    /** @type {Iterable<string>} */
    const keep = !this.startData.pins || machines().some((m) => m.layout !== "ready") ? rowOrder() : [];
    const order = reorder(sidebar(this.startData.pins).siblings, from, to, keep);
    if (order) this.host.order.change(order);
  }

  /** @param {Context} cx @param {Theme} t */
  render(cx, t) {
    this.followView();
    const width = this.sidebar.read(), flat = this.chosen.sessionsView, finding = flat && this.search.results.active;
    this.tight = width < NOTE_WIDTH;
    this.wide = width >= WORDS_WIDTH;
    const { viewport, scroll } = finding ? this.search : flat ? { viewport: this.sessionViewport, scroll: this.sessionScroll } : this;
    for (const other of [this.viewport, this.sessionViewport, this.search.viewport]) if (other !== viewport) other.pause();
    const state = this.host.draw(cx, this.host.accounts.names(this.startData.accountIds)), { items, active, rows } = state;
    this.engine.show(state.open, cx);
    const target = revealTarget(state.shown, this.chosen.jump.last, rows);
    this.folds.reveal(target);
    const shown = shownLines(this, state, target, cx), { lines } = shown;
    const picked = this.picked.among(pickableIn(items)).length;
    this.picked.drew(pickableLines(lines));
    const activeId = finding ? `${shown.activeAt}:${this.search.results.selected}` : target ?? state.shown?.terminal ?? active;
    const reveal = lineToReveal(this, shown, activeId, viewport, cx), resumed = this.chosen.resumed(finding ? [] : shown.choices);
    // With the last line comes the space below it.
    if (reveal >= 0) scroll.scroll_to_item(reveal === lines.length - 1 ? lines.length : reveal);
    viewport.shows(lines.length, reveal >= 0, scroll, cx);
    const out = lines.length ? [...drawLines(this, lines, state.siblings, target, viewport, reveal, t), div().h(END).flex_none()] : noRows(this, shown, t);
    this.focus.sync(cx);
    dropMenu(this, (id) => id === PICKER || this.focus.listed.includes(id) || lines.some((line) => line.id === id), cx);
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
      .child(watched(v_flex().id(flat ? "sessions-list" : "spaces-list").flex_1().min_h(0).px(8)
        .when(finding, (el) => el.role("list_box").accessibility_label("Session search results"))
        .overflow_y_scrollbar().mode("always").track_scroll(scroll), viewport, scroll)
        .children(out))
      .when(finding && this.search.results.more && !this.search.results.loading, (el) => el.child(moreResults(this, t)))
      .when(picked > 0, (el) => el.child(pickedBar(picked, t, pickedActions(this))))
      .when(Boolean(resumed), (el) => el.child(resumedNotice(this, resumed, t)));
  }
}
