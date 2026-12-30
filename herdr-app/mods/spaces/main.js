// Spaces groups checkouts under <root>/projects/<owner>/<repo>/<folder>
// by repo and other local folders by branch. Remote spaces stay separate.
// Sessions filters the same live agents and their children by status.
// This view draws the rows and coordinates row focus, menu actions and space
// order. SidebarSearch is the search field of Sessions with its results, and
// RowDrag a held or dragged row. The model discovers repositories and live
// sessions. SessionHistory tracks saved and recently closed sessions.
// StartData loads pins and profiles, and LiveAccounts the account of each live row. GitEngine owns Git operations.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Popup, ScrollHandle } from "gpui-base";
import {
  spaces, machines, panes, run, openOverlay, theme, layout, home, appHome, shared, checking, nextCommand, window,
  setShared, knownAgents, notify, agents, settings, props,
} from "herdr";
import {
  build, placeAt, reorder, moves, nextWaiting, freshProfiles, sessionLabel, revealTarget, hasKid,
  toggleHerds, keepShutAfter, startContext, sessionId, placeName, waitingIn, waitingJump, sessionsIn, sessionCounts,
} from "./model.js";
import { ROW_HEIGHT, SESSION_HEIGHT, HEADER_RIGHT, SidebarWidth } from "../../shared/layout.js";
import { orderedRows, railRows, resultId, searchRows, sessionRows } from "./outline.js";
import { RowViewport } from "../../shared/viewport.js";
import { capital, errorText, copiedToast } from "./toasts.js";
import {
  countParts, placeLabel, menuHeader, sidebarLayout, rowLanes, placeKind, factsPath, repoMenu, remoteMenu,
  sessionMenu, kidMenu, savedMenu, hitMenu, checkoutItems, withActions, menuRows, checkoutParts, placeTip,
  chromeIcon, MENU_WIDTH,
} from "./menus.js";
import { spacesIcon } from "../../shared/paths.js";
import { followRuns, workers } from "../../shared/runs.js";
import { closedItems, withClosed } from "./closed.js";
import { RowDrag } from "./drag.js";
import { SidebarSearch } from "./session-search.js";
import { PINNED, ask, endings, helpers, shortName } from "../../shared/close.js";
import { chooseSession, sessionChoices } from "../../shared/fork.js";
import { idleCommands, idleQuestion, idleSessions } from "./idle.js";
import { IDS_EVERY, SessionHistory, resumeSaved, terminalList } from "./sessions.js";
import { StartData, pinData } from "./start-data.js";
import { LiveAccounts } from "./live-accounts.js";
import { GitEngine, AUTOFETCH_TICK } from "./git.js";
import { factsOf } from "./git-io.js";
import { finishCommand, openFinish, pushCommand } from "./finish-run.js";
import { openActions, worktreeCommand } from "./worktree-run.js";
import { RowFocus, RING } from "../../shared/focus.js";
import { PANELS, enablePanels } from "../../shared/panels.js";
import { popupSize, START_SIZE } from "../../shared/popup.js";
import { kidsDetail, readyRows, rowName, topCount } from "../../shared/live.js";
import { renameCommand, withoutPlace } from "../../shared/place.js";
import { NOTE_WIDTH, machineRows, symbol, dot, logo, note, number, stateIcon, total } from "../../shared/status.js";
import {
  SEARCH_WIDTH, sidebarTop, search, viewSwitch, sessionResult, filterTabs, filterPicker, emptySessions, resumedSession,
  searchField, searchResult, searchStatus, moreResults,
  pad, rowButton, foldButton, pencil, countChip, alertButton, menuLine, menuList,
  savedNote, summary, summaryDetail, unreported, herdLabel, treeLines, waitingList, waitingLine, compact, offscreen,
} from "./rows.js";

/** @import { ClickEvent, Context, Element } from "gpui-kit" */
/** @import { Hit } from "../../shared/search.js" */
/** @import { OverlaySpec, SpaceInfo } from "herdr" */
/** @import { Entry, Group, Jump, Kid, Pin, Place, Row, Saved, SavedState, SessionItem } from "./model.js" */
/** @import { Line, Rail, Result } from "./outline.js" */
/** @import { Actions } from "./git-actions.js" */
/** @import { MenuLine, Palette, RowKind } from "./menus.js" */
/** @import { Facts, Git } from "./git-commands.js" */
/** @import { HistoryScope } from "./sessions.js" */
/** @import { RowAction, RowButton, SessionFilter } from "./rows.js" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>} KnownAgents */
/** @typedef {ReturnType<GitEngine["prOf"]>} Pr */
/** @typedef {{step?: string, repo?: string, path?: string, worktree?: string, branch?: string, folder?: string, label?: string, agents?: KnownAgents, profileTsv?: string, session?: {title: string, profile: string, target?: string, id?: string}}} Start */
/** @typedef {{id: string, path: string, query: boolean, read?: Promise<Facts>, scope?: string, selectedIndex?: number}} OpenMenu */
/** @typedef {{tip: string, label: string, caption?: () => string, items: () => MenuLine[], choose: (key: string, cx: Context) => void, history?: HistoryScope, facts?: string, spin?: boolean}} Menu */
/** @typedef {Record<string, RowButton>} Buttons */
/** @typedef {Record<string, Element | Element[]>} Parts */
/** @typedef {{kind: RowKind, tip: string, depth: number, inline: boolean, label?: string, pr?: Pr, pinned?: boolean, status?: Parts, actions?: Buttons, menu?: Menu, start?: RowAction, hold?: RowAction, a11y?: string}} FoldOptions */
/** @typedef {{kind: RowKind, left: number, lines?: string[], onClick: (e: ClickEvent, cx: Context) => void, menu: Menu, status?: Parts, label?: string}} LeafOptions */

// The names of a row's buttons, and what comes before the row's id in the ids
// of the tab stops inside it.
const BUTTONS = ["worktree", "terminal", "new", "more"];
const ROW_PART = /^(summary|button-[a-z]+)-/;

// Each of these opens in a new space, so the tab bar shows only the new
// session; the session shows under the row that its folder gives, whatever its
// space. A remote row's "+": `workbench --here` in `path` on `machine`, which asks for
// the profile or tool to start there, or a saved session of that folder to resume.
/** @param {string} path @param {string} machine */
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: ["workbench", "--here"] });
// A row's terminal: a shell in `path` on `machine` ("" for this computer).
/** @param {string} path @param {string} machine */
const terminalIn = (path, machine = "") => run("space.new", { folder: path, machine });

// Copies `text` and says so, by `what` it is, such as "path".
/** @param {Context} cx @param {string} what @param {string} text */
function copy(cx, what, text) {
  cx.write_to_clipboard(text);
  notify(copiedToast(what, text));
}

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
/** @param {Row} x */
function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}

// After a batch of moves, the next one waits this long for the app to settle.
const SETTLE = 1000;
const TRIES = 3;

// A set of keys that localStorage keeps as a JSON array under `name`.
/** @param {string} name @returns {Set<string>} */
function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

// Other windows share storage. Change only the key the user clicked.
/** @param {string} name @param {string} key @param {boolean} wasSet */
function toggleStored(name, key, wasSet) {
  const current = stored(name);
  if (wasSet) current.delete(key);
  else current.add(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

// Git checks use every terminal, including those temporarily hidden from the sidebar.
/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] */
const allRows = (sp, pins) => build(sp, panes(), terminalList(), home(), appHome(), stored("workbench-spaces.order"), pins);

/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] @param {ReturnType<LiveAccounts["names"]>} [accountOf] */
function sidebar(sp, pins, accountOf) {
  const ready = readyRows(machines(), sp, panes(), terminalList(), agents());
  const view = build(ready.spaces, ready.panes, ready.terminals, home(), appHome(), stored("workbench-spaces.order"), pins, ready.agents, workers(), accountOf);
  // Herdr still counts offline spaces in space.move and Ctrl-number shortcuts.
  if (sp.length !== view.order.length) {
    const visible = view.order.values();
    view.order = sp.map((s) => view.byId.has(s.id) ? visible.next().value : s.id);
  }
  return { ...view, offline: ready.offline, terminals: ready.terminals, reports: ready.agents };
}

export default class RepoSpaces extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.top = props()?.part === "top";
    if (this.top) return;
    this.sidebar = new SidebarWidth(layout, settings);
    this.menuScroll = ScrollHandle.new();
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport();
    this.rail = false;
    /** @type {boolean} */
    this.sessionsView = false;
    /** @type {SessionFilter} */
    this.sessionFilter = "all";
    /** @type {{at: number} | null} */
    this.picker = null;
    /** @type {string | null} */
    this.resumedId = null;
    this.sessionScroll = ScrollHandle.new();
    this.sessionViewport = new RowViewport(SESSION_HEIGHT);
    this.search = new SidebarSearch({
      filter: () => this.sessionFilter,
      listed: () => this.sessionsView && !sidebarLayout(this.sidebar.read()).rail,
      read: (hit) => this.openSearch(hit),
      menu: (key, cx) => this.openMenu(`hit-${key}`, cx),
    });
    /** @type {Set<string>} */
    this.folded = stored("workbench-spaces.folded");
    /** @type {Set<string>} */
    this.eyes = stored("workbench-spaces.saved"); // the keys of the places that show their saved sessions
    this.herds = stored("workbench-spaces.herds"); // the ids of the sessions with collapsed sub-agents
    this.drag = new RowDrag({ hover: (id, on, cx) => this.hover(id, on, cx), drop: (from, to) => this.moveRow(from, to) });
    /** @type {string} */
    this.keepShut = null; // the reveal target on which the user shut its collapsed session again, until the reveal moves on
    // The git reads and operations of the local places; an operation's end
    // loads the open menu's Stash and Pop state again.
    this.engine = new GitEngine(allRows, (path, cx) => {
      if (this.menu?.path === path) this.loadFacts(path, cx);
      run("workbench-changes.refresh"); // a linked worktree keeps its branch outside the folder that the Git panel watches
    }, (props) => this.openStart(props), (spec) => this.showOverlay(spec));
    /** @type {OpenMenu} */
    this.menu = null; // the open menu: { id } of its row, with `path`, the checkout whose facts it shows, and `query`, if the search field had the keyboard, or null
    /** @type {string} */
    this.menuKey = null; // keep the same action highlighted when a PR appears or goes away
    /** @type {Facts} */
    this.facts = null; // the open menu's checkout's factsOf, null while they load
    /** @type {string} */
    this.hovered = null; // the id of the row under the pointer
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    this.viewFocus = cx.focus_handle();
    this.filterFocus = cx.focus_handle();
    /** @type {KnownAgents} */
    this.agents = [];
    /** @type {{key: string, at: number, tries: number}} */
    this.asked = null; // the last batch of moves: { key, at, tries }
    /** @type {Jump} */
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    this.sessions = new SessionHistory(this.engine.copyId);
    this.startData = new StartData();
    this.accounts = new LiveAccounts();
    if (checking()) return;
    this.startData.preloadProfiles(cx);
    followRuns(cx);
    cx.timer.every(IDS_EVERY, (cx) => this.sessions.resolveIds(cx, true));
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    // Git refreshes run on the timer even when no result needs a redraw.
    cx.timer.every(SETTLE, (cx) => {
      this.engine.refreshDue(cx);
      if (Date.now() >= this.sessions.staleAt) cx.notify();
    });
    cx.timer.every(AUTOFETCH_TICK, (cx) => {
      this.engine.expireCommands();
      this.engine.autoFetch(cx);
    });
    cx.timer.every(30000, (cx) => { if (window()?.visible && (this.sessionsView || this.hovered || this.focus.hasKeyboard())) cx.notify(); });
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    // The mod's commands, such as a key bound to workbench-spaces.next-waiting.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next-waiting") this.showNextWaiting(cx);
        if (command === "accounts") this.openAccounts();
        if (command === "reopen-closed") this.sessions.reopenLast(cx);
        if (command.startsWith("reopen-closed:")) this.sessions.reopenTerminal(command.slice(14), cx);
        if (command.startsWith("close-idle:")) this.closeIdle(command.slice(11));
        if (command.startsWith("forget:")) this.sessions.forget(command.slice(7), cx);
        if (command === "show-panels") enablePanels(PANELS.map((panel) => panel.id));
        if (command === "focus") this.focusCommand();
        if (command === "remember-search") this.search.remember();
        if (command === "return-search") this.returnSearch(cx);
        if (command === "finish" || command === "finish-current") finishCommand(this.engine, command, cx);
        if (command === "push") pushCommand(this.engine, cx);
        if (command.startsWith("git-") || command.endsWith("-confirmed")) this.engine.gitCommand(command, cx);
        if (command.startsWith("worktree-")) worktreeCommand(this.engine, command, cx);
        cx.notify();
      }
    });
  }

  close() {
    if (this.top) return;
    this.search.close();
    this.viewport.pause();
    this.sessionViewport.pause();
    this.scroll.release();
    this.sessionScroll.release();
    this.viewFocus.release();
    this.filterFocus.release();
    this.menuScroll.release();
    this.engine.close();
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Each move stays inside its machine's block. A move can lose a sync race:
  // the timer in init tries again after SETTLE, at most TRIES times for the same order.
  /** @param {string[]} order @param {string[]} target */
  follow(order, target) {
    if (order.every((id, i) => id === target[i])) { this.asked = null; return; }
    const key = JSON.stringify([order, target]);
    const last = this.asked;
    if (last && (Date.now() - last.at < SETTLE || (last.key === key && last.tries >= TRIES))) return;
    this.asked = { key, at: Date.now(), tries: last?.key === key ? last.tries + 1 : 1 };
    for (const move of moves(order, target)) run("space.move", move);
  }

  // Shows the next waiting session or sub-agent, from the app's state now. A
  // jump is a new reveal, so a chip click from an earlier one no longer holds.
  /** @param {Context} cx */
  showNextWaiting(cx) {
    const next = nextWaiting(sidebar(spaces()), this.jump);
    this.jump = next.jump;
    if (!next.row) return;
    if (this.sessionsView && this.search.results.active) this.search.clear(cx, false);
    if (this.sessionsView && !this.matchesFilter(next.row.session)) this.chooseFilter("all", cx);
    this.keepShut = null;
    show(next.row);
  }

  // Use the same focus handoff as a row menu, with the count as its own tab stop.
  /** @param {Group | Place} row @param {Context} cx */
  openWaiting(row, cx) {
    this.openMenu(`summary-${row.id}`, cx);
    this.menu.scope = row.key;
    this.menuKey = waitingIn(row)[0]?.key ?? null;
  }

  // The app can change between paint and click. Look up the exact route again
  // before unfolding anything, even if another item now has the same title.
  /** @param {OpenMenu} menu @param {string} key @param {Context} cx */
  pickWaiting(menu, key, cx) {
    if (this.menu !== menu || !key) return;
    const { items, shown } = sidebar(spaces(), this.startData.pins);
    const scope = items.flatMap(({ group, place }) => group ? [group, ...group.places] : [place])
      .find((row) => row.key === menu.scope && `summary-${row.id}` === menu.id);
    const item = scope && waitingIn(scope).find((item) => item.key === key);
    if (!item) {
      this.menuKey = null;
      cx.notify();
      return;
    }
    this.closeMenu(cx, false);
    this.setFolded(scope.key, false, cx);
    this.setFolded(item.place.key, false, cx);
    this.keepShut = this.viewport.revealed = null;
    this.jump = waitingJump(item.row, shown);
    show(item.row);
  }

  /** @param {Group | Place} row */
  waitingMenu(row) {
    const menu = this.menu;
    const items = waitingIn(row);
    // Losing the selection requires a new arrow press or an explicit click.
    const selected = items.findIndex((item) => item.key === this.menuKey);
    if (selected < 0) this.menuKey = null;
    else if (selected !== menu.selectedIndex) this.menuScroll.scroll_to_item(selected);
    menu.selectedIndex = selected;
    const list = waitingList(row, items, this.menuKey, this.menuScroll, (key, cx) => this.pickWaiting(menu, key, cx), (cx) => this.closeMenu(cx))
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => cx.stop_propagation());
    // Popup content paints outside the sidebar's focus tree. Its anchor can
    // hold the keyboard while the popup handles pointer events.
    return div().id("waiting-anchor").absolute().right(-6).top(8).track_focus(this.focus.menuFocus)
      .child(Popup.new("waiting-popup", div().size(1)).anchor("top_left").content(list))
      .on_key_down((e, cx) => {
        if (this.menu !== menu) return;
        if (e.key === "escape") this.closeMenu(cx);
        else if (e.key === "enter" && !e.is_held) this.pickWaiting(menu, this.menuKey, cx);
        else if (e.key === "down" || e.key === "up") {
          const at = items.findIndex((item) => item.key === this.menuKey);
          if (items.length) {
            const next = (e.key === "down" ? at + 1 : (at <= 0 ? items.length : at) - 1) % items.length;
            this.menuKey = items[next].key;
            cx.notify();
          }
        } else return;
        cx.stop_propagation();
      });
  }

  /** @param {string} key @param {Context} cx */
  fold(key, cx) {
    this.folded = toggleStored("workbench-spaces.folded", key, this.folded.has(key));
    cx.notify();
  }

  // Folds the row `key`, or unfolds it when `folded` is false, unless it already is.
  /** @param {string} key @param {boolean} folded @param {Context} cx */
  setFolded(key, folded, cx) {
    if (this.folded.has(key) !== folded) this.fold(key, cx);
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
    const ids = toggleHerds(stored("workbench-spaces.herds"), e.id, open, sidebar(spaces()).rows, ready);
    localStorage.setItem("workbench-spaces.herds", JSON.stringify(ids));
    this.herds = new Set(ids);
    cx.notify();
  }

  // Turns Saved sessions of the place `key` on or off: turned on, its list loads anew.
  /** @param {string} key @param {Context} cx */
  toggleSaved(key, cx) {
    this.eyes = toggleStored("workbench-spaces.saved", key, this.eyes.has(key));
    this.sessions.saved.delete(key);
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

  // Opens the menu of the row `id`, with the keyboard in it. `factsPath` is
  // the checkout whose Stash and Pop facts the menu loads, if any; no menu
  // keeps the facts of the last one. `history` selects the closed sessions.
  /** @param {string} id @param {Context} cx @param {string} factsPath @param {HistoryScope} history */
  openMenu(id, cx, factsPath = null, history = null) {
    this.menu = { id, path: factsPath, query: this.search.focused };
    this.focus.menuOpening();
    this.menuScroll.scroll_to_item(0);
    this.menuKey = null;
    this.facts = null;
    if (factsPath) this.loadFacts(factsPath, cx);
    this.sessions.showHistory(history, cx);
    cx.notify();
  }

  // Closing during render needs no second redraw.
  /** @param {Context | null} cx @param {boolean} refocus */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    const { id, query } = this.menu;
    this.menu = null;
    this.sessions.showHistory(null, cx);
    this.focus.menuClosed(id, refocus && !query);
    if (refocus && query) this.search.query.focus();
    cx?.notify();
  }

  // Opens the workbench-start popup. The header of its main.js explains the
  // `props`. This adds what each step needs of the app as it is now.
  /** @param {Start} props */
  openStart(props) {
    const { items, open } = sidebar(spaces(), this.startData.pins);
    const { sessions, busy } = startContext(items);
    this.showOverlay({ mod: "workbench-start", kind: "popup", ...START_SIZE, props: { ...props, open, sessions, busy, engine: this.engine.copyId } });
    // The search field gets the keyboard back, see focusCommand.
    if (this.sessionsView && this.search.results.active) this.focus.overlayKeys = true;
  }

  // Runs the item `key` of a menu for the session `id` of `profile`, which starts a
  // new one from it in `folder` or copies its ID.
  /** @param {string} key @param {string} folder @param {{id: string, title: string, profile: string}} session @param {Context} cx */
  chooseFrom(key, folder, session, cx) {
    if (key === "fork" || key === "summary") return this.openStart({ step: key, folder, session });
    if (key === "copy-id") return copy(cx, "session ID", session.id);
  }

  /** @param {Hit} [hit] */
  openSearch(hit) {
    const props = hit ? { step: "search", hit } : { step: "search" };
    this.showOverlay({ mod: "workbench-start", kind: "popup", ...START_SIZE, props });
    // The top part has no search field.
    if (hit || this.search?.focused) this.focus.overlayKeys = true;
  }

  // The Accounts dialog: each tool's accounts, their usage and limits.
  openAccounts() {
    this.showOverlay({ mod: "workbench-accounts", kind: "dialog", width: 560, height: 600 });
  }

  // Opens the overlay `spec`, a popup or dialog, after noting whether the
  // sidebar had the keyboard: the "focus" after it closes gives it back only then.
  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    if (!this.top) this.focus.overlayOpening();
    openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
  }

  // Runs `command`, which opens Herdr's own prompt: the "focus" after it
  // closes follows the rule of showOverlay.
  /** @param {string} command @param {Record<string, string>} args */
  prompt(command, args) {
    this.focus.overlayOpening();
    run(command, args);
  }

  // Asks before the space of the session `e` closes, whose row shows `title`.
  // Herdr's own question names neither the row nor the work that stops. The
  // answer goes to the tab bar, which asks again about work that started since.
  /** @param {Entry} e @param {string} title */
  closeSpace(e, title) {
    const space = spaces().find((s) => s.id === e.space);
    if (!space) return;
    const ids = space.tabs.map((tab) => tab.id);
    if (!ids.length) return this.prompt("space.close", { id: space.id }); // no tab for the tab bar to close
    const all = panes(), nameOf = (/** @type {import("herdr").PaneInfo} */ p) => withoutPlace(rowName(p, [space], all, terminalList()), [p.branch]);
    const ends = endings(all.filter((p) => ids.includes(p.tab)), nameOf);
    const detail = [
      `The space “${space.name}” closes with its ${ids.length === 1 ? "only tab" : `${ids.length} tabs`}.`,
      ends.some((x) => x.busy) && "This stops what runs there.",
      ends.some((x) => !x.busy) && "“Saved sessions” can resume an idle Claude Code, Codex or Antigravity agent.",
    ].filter(Boolean).join(" ");
    this.focus.overlayOpening();
    ask({
      title: `Close the space ${e.terminal ? "of " : ""}“${shortName(title)}”?`, detail, ends, verb: "Close",
      command: { name: `workbench-tabs.close-now:${JSON.stringify({ ids, named: ends.filter((x) => x.busy).map((x) => x.terminal), space: space.id })}` },
    });
  }

  /** @param {boolean} sessions @param {Context} cx */
  switchView(sessions, cx) {
    if (this.sessionsView === sessions) return;
    this.closeMenu(null, false);
    this.hovered = null;
    this.resumedId = null;
    this.sessionsView = sessions;
    cx.notify();
  }

  // The search from which the user opened Insights.
  /** @param {Context} cx */
  returnSearch(cx) {
    if (!this.search.insights) return;
    this.switchView(true, cx);
    this.picker = null;
    this.search.goBack(cx);
  }

  /** @param {SessionFilter} filter @param {Context} cx */
  chooseFilter = (filter, cx) => {
    this.picker = null;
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
    if (!this.sessionsView || this.search.results.active || sidebarLayout(this.sidebar.read()).rail) return;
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
    if (sidebarLayout(this.sidebar.read()).rail) return this.focus.focusCommand(shown?.space && `space-${shown.space}`);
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

  // The button `name` of the row `id`, see rowButton. It is always a tab stop,
  // but needs a focus handle only next to the keyboard.
  /** @param {string} name @param {string} id @param {Parameters<typeof rowButton>[1]} options @param {Palette} t */
  ownButton(name, id, options, t) {
    const handle = this.holdsKeyboard(id) ? this.focus.handle(`button-${name}-${id}`) : null;
    return rowButton(`${name}-${id}`, options, t).when(Boolean(handle), (el) => el.track_focus(handle));
  }

  // The row under the pointer: `on` when the pointer enters the row `id`.
  /** @param {string} id @param {boolean} on @param {Context} cx */
  hover(id, on, cx) {
    const next = on ? id : this.hovered === id ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  // The menu of the checkout or folder `x` with `git` (null for no repo):
  // [id, label, icon, action] each, null for a separator.
  /** @param {Place} x @param {Git} git @param {Pr} pr */
  menuItems(x, git, pr = git && this.engine.prOf(x.path)) {
    const items = checkoutItems(git, git ? this.engine.actionsOf(x.path, git, this.facts) : null, this.eyes.has(x.key), pr);
    const idle = this.idleIn(x).length;
    return idle ? [...items, null, ...withActions([["close-idle", `Close ${total(idle, "idle session")}…`, chromeIcon("x")]])] : items;
  }

  /** @param {Place} x */
  idleIn(x) {
    const tabs = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
    const pinned = [...agents().filter((a) => a.pinned).map((a) => a.address), ...panes().filter((p) => tabs[p.tab]).map((p) => p.terminal)];
    // A server that an idle agent started ends with it.
    return idleSessions(x, new Set(pinned)).filter((e) => !helpers(e.terminal).some((h) => h.busy));
  }

  // The question took time: a session that works by now, or that the question did not name, stays open.
  /** @param {string} arg */
  closeIdle(arg) {
    const { path, terminals } = JSON.parse(arg), x = placeAt(allRows(spaces(), this.startData.pins).items, path);
    if (!x) return;
    const idle = this.idleIn(x).filter((e) => terminals.includes(e.terminal));
    for (const [name, args] of idleCommands(idle, spaces(), panes())) run(name, args);
    if (idle.length < terminals.length) notify({ title: `Closed ${idle.length} of ${terminals.length} sessions`, body: "The others are gone or no longer idle." });
  }

  // Runs the git item `id` of the checkout `path`, after closing the menu.
  /** @param {string} id @param {string} path @param {Context} cx @param {{git: Git, stashSha?: string}} selected */
  chooseItem(id, path, cx, selected) {
    this.closeMenu(cx);
    if (id === "remove") return cx.spawn(() => openActions(this.engine, path));
    if (id === "output" || id === "settings") return this.engine.openGitFor(id, path);
    cx.spawn((cx) => this.engine.request(id, path, cx, selected));
  }

  // Runs the item `id` of the checkout or folder menu of `x`, whose starts
  // are `starts` (see placeActions). A folder outside git copies its own
  // path and name; a checkout copies its worktree's.
  /** @param {string} id @param {Place} x @param {Buttons} starts @param {Context} cx @param {Pr} pr @param {Git} git @param {string} [stashSha] */
  choosePlace(id, x, starts, cx, pr, git, stashSha) {
    if (id === "new" || id === "terminal") return starts[id].start(cx);
    if (id === "saved") return this.toggleSaved(x.key, cx);
    if (id === "copy-path") return this.copyPath(x, cx);
    if (id === "copy-name") return this.copyName(x, cx);
    if (id === "finish") return cx.spawn(() => openFinish(this.engine, { folder: x.path, branch: x.branch ?? git?.branch, git }));
    if (id === "close-idle") {
      const idle = this.idleIn(x), props = idleQuestion(x, idle);
      if (idle.length) this.showOverlay({ mod: "workbench-confirm", kind: "dialog", width: 460, height: 186 + 24 * props.lines.length, props });
      return;
    }
    if (id === "code") return cx.spawn(() => this.engine.openInCode(x.path));
    if (id === "pr") return cx.spawn(() => this.engine.viewPr(x.path, pr));
    this.chooseItem(id, x.path, cx, { git, stashSha });
  }

  // Copies the path of the checkout or folder `x`, as a held press on its
  // row does: a checkout's worktree root, a folder outside git its own.
  /** @param {Place} x @param {Context} cx */
  copyPath(x, cx) {
    if (!this.engine.git.get(x.path)) return copy(cx, "path", x.path);
    return cx.spawn((cx) => this.engine.copyWorktree(x.path, false, cx));
  }

  // Copies the name of the checkout or folder `x`: a checkout's worktree
  // folder, a folder outside git its own.
  /** @param {Place} x @param {Context} cx */
  copyName(x, cx) {
    if (!this.engine.git.get(x.path)) return copy(cx, "name", x.path.split("/").pop() || x.path);
    return cx.spawn((cx) => this.engine.copyWorktree(x.path, true, cx));
  }

  // The menu of the row `id`, styled like the shipped menu mod, for every
  // row kind. `menu` has `label`, what a screen reader calls it; `caption()`,
  // an optional header line; `items()`, [id, label, icon, action] each, null
  // for a separator, a string for a group's header; `history`, the repo or path
  // of its closed sessions; and `choose(id, cx)`, which runs an item after the menu
  // closes. ↑ and ↓ move through all items (see menuRows), Enter runs one
  // that is on, Esc closes and a press outside closes it. An item that is off
  // keeps its reason at its right and a dim label.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  rowMenu(id, menu, t) {
    const rows = menuRows(menu.items());
    const caption = menu.caption?.() ?? null;
    const live = rows.filter((row) => row?.action);
    const hasHint = live.some(({ action }) => action.hint && !action.checked);
    const { width, height } = popupSize(caption || hasHint ? 320 : MENU_WIDTH);
    const scroll = this.menuScroll;
    let at = Math.max(0, live.findIndex((row) => row.key === this.menuKey));
    /** @param {typeof rows[number]} item @param {Context} cx */
    const pick = ({ key, action }, cx) => {
      if (!action.enabled) return;
      this.closeMenu(cx);
      menu.choose(key, cx);
    };
    const frame = v_flex().id(`menu-${id}`).track_focus(this.focus.menuFocus).w(width).p(5).rounded(8).bg(t.popover).border_1().border_color(t.border).text_size(12.8)
      .role("menu").accessibility_label(menu.label)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key === "down") at = (at + 1) % live.length;
        else if (e.key === "up") at = (at + live.length - 1) % live.length;
        else if (e.key === "enter") pick(live[at], cx);
        else if (e.key === "escape") this.closeMenu(cx);
        else return;
        this.menuKey = live[at].key;
        scroll.scroll_to_item(rows.indexOf(live[at]) + (caption ? 1 : 0));
        cx.stop_propagation();
        cx.notify();
      });
    const body = rows.map((row) => {
      if (!row) return menuLine(t);
      if (row.header) return div().h(24).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(row.header));
      const { key, label, icon, action, said, stop } = row;
      // A session title can fill the row. Keep its checkout and age visible.
      const recent = key.startsWith("closed:");
      const title = recent ? div().flex_1() : div().flex_initial();
      const hint = recent ? div().flex_initial().max_w(width / 2) : div().flex_1();
      return h_flex().id(`menu-${key}-${id}`).h(31).flex_none().px(8).gap(9).rounded(7).items_center()
        .role("menu_item").accessibility_label(said)
        .text_color(action.enabled ? t.foreground : t.dim)
        .when(stop === at, (el) => el.bg(t.selected).aria_active_descendant())
        .when(Boolean(action.tip), (el) => el.tooltip(action.tip))
        .when(action.enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); pick(row, cx); }))
        .child(action.busy ? svg(chromeIcon("spinner")).size(14).flex_none().text_color(t.muted).spin(900) : svg(icon).size(14).flex_none().text_color(action.enabled ? t.muted : t.dim))
        .child(title.min_w(0).truncate().child(label))
        .child(hint.min_w(0).text_right().truncate().when(recent, (el) => el.text_ellipsis_middle()).text_size(11).text_color(t.dim).child(action.hint));
    });
    if (caption) body.unshift(div().h(26).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(caption)));
    return frame.child(menuList(`actions-${id}`, height - 12, scroll, body));
  }

  // A row's "…", which opens `menu` (see rowMenu) anchored to it; `menu.facts`
  // is the checkout whose facts it loads, and a `menu.spin` one spins while
  // a git action runs there.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  more(id, menu, t) {
    const open = this.menu?.id === id;
    const dots = this.ownButton("more", id, {
      icon: spacesIcon("ellipsis"), size: 14, spin: Boolean(menu.spin), on: open, tip: menu.tip,
      start: (cx) => (open ? this.closeMenu(cx) : this.openMenu(id, cx, menu.facts ?? null, menu.history)),
    }, t);
    return Popup.new(`menu-popup-${id}`, dots).anchor("top_right")
      .when(open, (el) => el.content(this.rowMenu(id, menu, t)));
  }

  // Actions come before the badge. Reserve the menu slot even when hidden
  // so the trailing dot never moves when the pointer or keyboard arrives.
  /** @param {string} id @param {ReturnType<typeof rowLanes>} lanes @param {Buttons} actions @param {Menu} menu @param {Palette} t @param {Element} [badge] */
  trailing(id, lanes, actions, menu, t, badge) {
    const buttons = lanes.actions.filter((name) => actions[name]).map((name) => this.ownButton(name, id, actions[name], t));
    const more = lanes.more && menu ? this.more(id, menu, t) : div().w(20).flex_none();
    return [...buttons, ...(badge ? [badge] : []), more];
  }

  // A saved session: an empty state cell, its tool's logo, its title and its
  // owner and age, all dim. A click resumes it; its menu also continues a
  // Claude one in another Claude profile, starts a new session from it and copies its ID.
  /** @param {string} id @param {Saved} s @param {Place} place @param {number} depth @param {Palette} t @param {SavedState} state */
  savedRow(id, s, place, depth, t, state, visible = true) {
    const { path } = place;
    const owner = s.profile;
    const tip = `Resume “${s.title}”${owner ? ` in ${owner}` : ""}`;
    /** @param {Context} cx */
    const resume = (cx) => {
      resumeSaved(path, s);
      // Hide only this result. A refresh or turning Saved sessions on again allows a retry.
      if (state.list) state.list = state.list.filter((row) => row !== s);
      cx.notify();
    };
    /** @type {import("../../shared/focus.js").RowKeys} */
    const keys = { activate: resume, menu: (cx) => this.openMenu(id, cx) };
    if (!visible) return offscreen(this.focus, id, tip, keys);
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${s.title}`, label: s.title,
      items: () => withActions(savedMenu({ claude: s.tool === "claude", choices: sessionChoices(s.tool, false) })),
      choose: (key, cx) => {
        if (key === "resume") return resume(cx);
        if (key === "continue") return this.openStart({ step: "continue", folder: path, session: { target: s.target, title: s.title, profile: s.profile } });
        this.chooseFrom(key, path, { id: sessionId(s), title: s.title, profile: s.profile }, cx);
      },
    };
    const lanes = rowLanes("saved", { hovered: this.hovered === id, focused: this.holdsKeyboard(id), menuOpen: this.menu?.id === id });
    const row = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth) - RING).pr(8 - RING).gap(6).items_center().rounded(6).text_size(12)
      .tooltip(tip).accessibility_label(tip)
      .hover((st) => st.bg(t.hover))
      .on_hover((on, cx) => this.hover(id, on, cx))
      .on_click((_e, cx) => resume(cx))
      .on_mouse_down("right", (_e, cx) => this.openMenu(id, cx))
      .child(div().flex_none().w(12))
      .child(logo(this.agent(s.tool), t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(sessionLabel(s.title, place)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(owner ? `${owner} · ${s.age}` : s.age))
      .children(this.trailing(id, lanes, {}, menu, t));
    return this.focus.focusable(row, id, keys, t);
  }

  // A repo, pinned repo, checkout, folder or remote row of `kind` at `depth`
  // (see rowLanes). A click, Enter and its chevron fold or unfold it, and ←
  // and → fold and unfold it, except on an idle pin, which has no chevron and
  // where `start` runs on a click and Enter to open the picker. A steady
  // press runs `hold(cx)`, if any (see holdable). `status` holds its status
  // parts by name, `actions` its inline actions by name and `menu` what its
  // "…" and a right-click open (see rowMenu). `inline` says whether a hover
  // shows all inline actions or only "+". `pinned` marks a repo with sessions,
  // as an idle pin already has its pin at the left. `a11y` is a place's screen reader label.
  /** @param {Group | Place} row @param {FoldOptions} options @param {Palette} t */
  foldRow(row, { kind, tip, depth, inline, label = row.label, pr = null, pinned = false, status = {}, actions = {}, menu = null, start = null, hold = null, a11y = null }, t, visible = true) {
    const id = row.id;
    const folded = !start && this.folded.has(row.key);
    const selected = row.selected;
    const branch = "branch" in row ? row.branch : null;
    const badge = folded && row.count ? summaryDetail(row) : null;
    const detail = badge ? `${badge}\n${tip}` : tip;
    const description = [a11y, detail].filter(Boolean).join("\n");
    /** @param {Context} cx */
    const fold = (cx) => this.fold(row.key, cx);
    const activate = start ?? fold;
    /** @type {RowAction} */
    const openMenu = menu && ((cx) => this.openMenu(id, cx, menu.facts ?? null, menu.history));
    /** @type {(folded: boolean, cx: Context) => void} */
    const setFolded = start ? null : (folded, cx) => this.setFolded(row.key, folded, cx);
    const keys = { activate, menu: openMenu, fold: setFolded };
    const count = () => badge && summary(row, badge, (cx) => this.openWaiting(row, cx), this.focus, t, visible);
    if (!visible) {
      const parent = offscreen(this.focus, id, description, keys);
      return badge ? parent.child(count()) : parent;
    }
    const lanes = rowLanes(kind, { inline, hovered: this.hovered === id, focused: this.holdsKeyboard(id), menuOpen: this.menu?.id === id, parts: Object.keys(status) });
    const element = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl((this.tight ? 4 + 12 * depth : pad(depth)) - RING).pr(2 - RING)
      .gap(this.tight ? 3 : 5).items_center().rounded(7).cursor_pointer().text_size(12)
      .tooltip(detail).role("button").accessibility_label(description)
      .when(Boolean(menu), (el) => el.on_mouse_down("right", (_e, cx) => openMenu(cx)))
      .when(folded && selected, (el) => el.bg(t.selected))
      .when(!(folded && selected), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { if (!this.drag.endsHold(id)) activate(cx); })
      .child(start ? svg(chromeIcon("pin")).size(11).flex_none().text_color(t.dim) : foldButton(id, folded, fold, t))
      .child(symbol(kind === "checkout" || branch || depth ? "git-branch" : "folder").text_color(depth || branch ? "#A3A5A7" : t.foreground))
      .child(h_flex().flex_1().min_w(this.tight ? 16 : 30).overflow_hidden().items_center().gap(4)
        .child(div().flex_initial().min_w(0).truncate().when(depth === 0, (el) => el.font_semibold()).text_color(t.foreground).child(label))
        .when(pinned && !start, (el) => el.child(svg(chromeIcon("pin")).size(11).flex_none().text_color(t.dim)))
        .when(Boolean(pr), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`#${pr.number}`)))
        .when(Boolean(branch && branch !== label), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(branch))))
      .children(lanes.status.flatMap((part) => status[part]));
    const parent = this.focus.focusable(this.drag.holdable(element, id, hold), id, keys, t, detail);
    return parent.children(this.trailing(id, lanes, actions, menu, t, count()))
      .when(Boolean(badge && this.menu?.scope === row.key), (el) => el.relative().child(this.waitingMenu(row)));
  }

  // A repo row, or a pinned repo's without sessions. Its inline actions open
  // the popup at a new worktree's branch name and at the repo's checkouts,
  // which an idle pin's click opens too; repo groups are local only.
  /** @param {Group} g @param {boolean} inline @param {Palette} t */
  repoRow(g, inline, t, visible = true) {
    const newSession = () => this.openStart({ repo: g.key, path: g.path });
    /** @type {Buttons} */
    const actions = {
      worktree: { icon: spacesIcon("git-branch-plus"), tip: "New worktree…", start: () => this.openStart({ repo: g.key, path: g.path, step: "branch" }) },
      new: { icon: chromeIcon("plus"), tip: "New session in a checkout…", start: newSession },
    };
    const pinned = Boolean(this.startData.pins?.some((p) => p.key === g.key));
    const closed = this.sessions.history?.records ?? [];
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${g.label}`, label: g.label,
      items: () => withClosed(withActions(repoMenu({ pinned })), closedItems(closed, { now: Date.now(), missing: this.sessions.missing, repo: true })),
      choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.chooseRepo(id, g, actions, pinned, cx),
      history: { repo: g.key },
    };
    const idle = !g.places.length;
    return this.foldRow(g, {
      kind: idle ? "pinned" : "repo", tip: idle ? `Choose a checkout of ${g.key}` : pinned ? `${g.key}\nPinned` : g.key, depth: 0, inline, actions, menu, pinned,
      start: idle ? newSession : null,
    }, t, visible);
  }

  // Runs the item `id` of the menu of the repo group `g`, whose inline
  // actions are `actions` and which is `pinned` or not.
  /** @param {string} id @param {Group} g @param {Buttons} actions @param {boolean} pinned @param {Context} cx */
  chooseRepo(id, g, actions, pinned, cx) {
    if (actions[id]) return actions[id].start(cx);
    if (id === "cleanup") return this.openStart({ step: "cleanup", repo: g.key, path: g.path });
    if (id === "fetch") return cx.spawn((cx) => this.engine.request("fetch", g.path, cx));
    if (id === "copy-path") return cx.spawn((cx) => this.engine.copyRepoPath(g.path, cx));
    if (id === "pin") return this.togglePin(g.key, pinned, cx);
    if (id === "settings") return this.engine.openGitFor("settings", g.path);
  }

  // Pins or unpins the repo `key` as the workbench-start popup does; the sidebar
  // reads the pins again once the write lands.
  /** @param {string} key @param {boolean} pinned @param {Context} cx */
  togglePin(key, pinned, cx) {
    const action = pinned ? "unpin" : "pin";
    cx.spawn(async (cx) => {
      try {
        const r = await pinData(action, key);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        const stamp = "workbench-start.pinsChanged";
        setShared(stamp, (shared(stamp) ?? 0) + 1);
        this.startData.refreshPins(cx);
      } catch (e) {
        notify({ title: `Couldn't ${action} ${key}`, body: errorText(e), level: "error" });
      }
    });
  }

  // A checkout, folder or remote row under `repo`, the key of its repo group
  // if any. A local one in a git repo has its count chip as its status, or
  // an alert beside it: a stopped pull, the checkout's last failure or its
  // repo's last fetch error, which opens the git output. Its "…" spins while
  // a git action runs there, and its menu's caption names its branch. A
  // steady press on a local one copies its path.
  /** @param {Place} x @param {number} depth @param {string} repo @param {boolean} inline @param {Palette} t */
  placeRow(x, depth, repo, inline, t, visible = true) {
    const local = Boolean(x.path && !x.machine);
    const git = local ? this.engine.git.get(x.path) : null;
    const pr = git && (!x.branch || git.branch === x.branch) ? this.engine.prOf(x.path) : null;
    const kind = placeKind(x, git);
    const label = placeName(x);
    const actions = visible ? this.placeActions(x, repo) : {};
    // Only a conflict tip or an active network operation needs menu details.
    const acts = visible && git && (git.conflict || this.engine.net.has(git.common))
      ? this.engine.actionsOf(x.path, git, null) : null;
    /** @type {Menu} */
    let menu = null;
    if (kind === "remote") {
      menu = {
        tip: `Actions for ${label}`, label,
        items: () => withActions(remoteMenu({ machine: x.machine })),
        choose: (id, cx) => (id === "copy-path" ? copy(cx, "path", x.path) : actions[id].start(cx)),
      };
    } else if (kind !== "space") {
      const closed = this.sessions.history?.records ?? [];
      // Both Git and the stash can refresh between drawing the menu and a click.
      const stashSha = this.facts?.stashSha;
      menu = {
        tip: `Actions for ${label}`, label,
        caption: git ? () => menuHeader(git, this.engine.fetchedAgo(git.common)) : null,
        items: () => withClosed(this.menuItems(x, git ?? null, pr), closedItems(closed, { now: Date.now(), missing: this.sessions.missing })),
        choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.choosePlace(id, x, actions, cx, pr, git, stashSha),
        history: { path: x.path },
        facts: factsPath(x, git),
        spin: Boolean(visible && git && (this.engine.busy.has(git.gitDir) || (acts && ["pull", "push", "fetch", "sync"].some((op) => acts[op].busy)))),
      };
    }
    return this.foldRow(x, {
      kind, tip: placeTip(x, local, pr), depth, inline, label, pr, actions, menu,
      hold: local ? (cx) => this.copyPath(x, cx) : null,
      status: visible && git ? this.gitStatus(x, git, acts, t) : {},
      a11y: local ? placeLabel(x.label, x.branch, git ?? null, pr) : null,
    }, t, visible);
  }

  // The status parts of the local checkout `row` with `git` and `acts`, its
  // gitActions, by name (see checkoutParts): alert, counts and edits pencil.
  /** @param {Place} row @param {Git} git @param {Actions} acts @param {Palette} t */
  gitStatus(row, git, acts, t) {
    const alertTip = this.alertTip(row.path, git, acts);
    const showOutput = () => this.engine.openGitFor("output", row.path);
    /** @type {Record<string, () => Element>} */
    const draw = {
      alert: () => alertButton(`git-alert-${row.id}`, `${alertTip}. Click for git output.`, showOutput, t),
      counts: () => countChip(row.id, git, countParts(git), t),
      changes: () => pencil(row.id, t),
    };
    return Object.fromEntries(checkoutParts(git, Boolean(alertTip)).map((part) => [part, draw[part]()]));
  }

  // What the alert of the checkout `path` with `git` and `acts` says, or
  // null for none: a stopped pull, its last failure or its repo's last fetch error.
  /** @param {string} path @param {Git} git @param {Actions} acts */
  alertTip(path, git, acts) {
    const failed = this.engine.failed.get(path);
    const last = this.engine.fetched.get(git.common);
    if (git.conflict) return acts.pull.tip;
    if (failed) return `${capital(failed.op.startsWith("abort") ? "abort" : failed.op)} failed: ${failed.error}`;
    if (last?.error) return `Fetch failed: ${last.error}`;
    return null;
  }

  // A session or sub-agent row of `kind`: its state icon, tool logo and
  // `label`, with `left` px before them, then its status parts by name in
  // `status`, and "…" with `menu` on hover. `x` has `status`, `program`,
  // `title` and `selected`. A sub-agent row has smaller text and `lines`, its
  // tree lines, before its state. Without `menu` it only has its details.
  /** @param {string} id @param {Row} x @param {LeafOptions} options @param {Palette} t */
  leafRow(id, x, { kind, left, lines = null, onClick, menu, status = {}, label = x.title }, t, visible = true) {
    const children = "kidStatus" in x && kidsDetail(x.kids);
    const tip = [x.detail ?? x.title, children].filter(Boolean).join("\n");
    /** @type {import("../../shared/focus.js").RowKeys} */
    const keys = { activate: (cx) => onClick(null, cx), menu: (cx) => this.openMenu(id, cx) };
    const inert = "exited" in x && x.exited;
    if (inert) Object.assign(keys, { activate() {}, menu: undefined });
    if (!visible) return offscreen(this.focus, id, tip, keys);
    const small = Boolean(lines);
    const lanes = rowLanes(kind, { hovered: this.hovered === id, focused: this.holdsKeyboard(id), menuOpen: this.menu?.id === id, parts: Object.keys(status) });
    const row = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl((this.tight ? Math.min(left, 28) : left) - RING).pr(2 - RING).gap(this.tight ? 3 : 5).items_center().rounded(7)
      .text_size(small ? 11.5 : 12)
      .role(inert ? "group" : "button").tooltip(tip).accessibility_label(tip)
      .when(x.selected, (el) => el.bg(t.selected))
      .when(!x.selected, (el) => el.hover((st) => st.bg(t.hover)))
      .when(!inert, (el) => el.on_click(onClick).on_mouse_down("right", (_e, cx) => this.openMenu(id, cx)))
      .children(small ? treeLines(lines, t) : [])
      .child(stateIcon(x.status, unreported(x)))
      .child(logo(x.program, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(x.selected ? t.foreground : t.muted).child(label))
      .when(Boolean(x.short) && !this.tight, (el) => el.child(note(x.short, t.muted)))
      .children(lanes.status.flatMap((part) => status[part]))
      .children(this.trailing(id, lanes, {}, menu, t, dot(x.status)));
    return this.focus.focusable(row, id, keys, t, tip);
  }

  // The menu of a session: it shows and renames it, closes its space and starts a new
  // one from it. With `herd`, for a row that can show its sub-agents, also hides or shows them.
  /** @param {Entry} e @param {Place} place @param {{open: boolean, target: string} | null} herd @returns {Menu} */
  entryMenu(e, place, herd) {
    return {
      tip: `Actions for ${e.title}`, label: e.title,
      items: () => withActions(sessionMenu({
        kids: herd ? e.kids.length : 0, herdOpen: Boolean(herd?.open), choices: sessionChoices(e.program?.key, Boolean(place.machine)),
        terminal: Boolean(e.terminal), remote: Boolean(place.machine),
      })),
      choose: (id, cx) => {
        if (id === "show") return show(e);
        if (id === "rename") {
          // The pane can be gone, or have a name, since the menu opened.
          const pane = panes().find((p) => p.terminal === e.terminal);
          return pane && this.prompt(...renameCommand(pane, spaces(), panes()));
        }
        if (id === "rename-space") return this.prompt("space.rename", { id: e.space });
        if (id === "herd") return this.toggleHerd(e, herd.open, herd.target, cx);
        if (id === "close") return this.closeSpace(e, sessionLabel(e.title, place));
        if (id === "fork" || id === "summary" || id === "copy-id") return chooseSession(cx, e.terminal, e.title, id, (props) => this.openStart(props));
      },
    };
  }

  // The menu of a sub-agent: it shows it, peeks at it, sends a kept one back to its
  // parent and starts a new session from it.
  /** @param {Kid} k @returns {Menu} */
  workerMenu(k) {
    return {
      tip: `Actions for ${k.title}`, label: k.title,
      items: () => withActions(kidMenu({ kept: Boolean(k.pane), choices: sessionChoices(k.program?.key, k.terminal.includes("/")) })),
      choose: (key, cx) => {
        if (key === "show") return show(k);
        if (key === "peek") return run("terminal.peek", { terminal: k.terminal });
        if (key === "park") return run("terminal.park", { terminal: k.terminal });
        if (key === "fork" || key === "summary" || key === "copy-id") return chooseSession(cx, k.terminal, k.title, key, (props) => this.openStart(props));
      },
    };
  }

  // The menu of a session that a search found. The index knows its ID and account,
  // except for a terminal that it cannot join to a saved session.
  /** @param {Hit} hit @returns {Menu} */
  hitActions(hit) {
    const title = hit.name || hit.id, known = Boolean(hit.id && hit.profile);
    const choices = known || hit.terminal ? sessionChoices(hit.tool, Boolean(hit.machine) || (known && !hit.cwd.startsWith("/"))) : [];
    return {
      tip: `Actions for ${title}`, label: title,
      items: () => withActions(hitMenu({ choices })),
      choose: (key, cx) => {
        if (key === "read") return this.search.readHit(hit, cx);
        if (known) return this.chooseFrom(key, hit.cwd, { id: hit.id, title, profile: hit.profile }, cx);
        if (key === "fork" || key === "summary" || key === "copy-id") chooseSession(cx, hit.terminal, title, key, (props) => this.openStart(props));
      },
    };
  }

  // The menu of a row of the Sessions view.
  /** @param {string} id @param {Menu} menu @param {Palette} t @returns {import("./rows.js").FlatMenu} */
  flatMenu(id, menu, t) {
    const shown = this.hovered === id || this.holdsKeyboard(id) || this.menu?.id === id;
    return { dots: shown ? this.more(id, menu, t) : null, open: (cx) => this.openMenu(id, cx), hover: (on, cx) => this.hover(id, on, cx) };
  }

  // A session row. With sub-agents, its chip counts those in their most urgent state and hides or shows them.
  /** @param {Entry} e @param {Place} place @param {number} depth @param {boolean} open @param {string} target @param {Palette} t */
  sessionRow(e, place, depth, open, target, t, visible = true) {
    const menu = visible ? this.entryMenu(e, place, { open, target }) : null;
    const status = visible && e.kids.length ? { herd: this.herdChip(e, open, target, t) } : {};
    return this.leafRow(e.id, e, { kind: "session", left: pad(depth), onClick: () => show(e), menu, status, label: visible ? sessionLabel(e.title, place) : e.title }, t, visible);
  }

  // A session's sub-agent chip; a press on it neither shows the session nor starts a drag.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Palette} t */
  herdChip(e, open, target, t) {
    const count = topCount(e.kids), label = herdLabel(e.kids, open);
    return h_flex().id(`herd-${e.id}`).h(19).flex_none().px(4).gap(3).items_center().bg("#FFFFFF0D").rounded(5).cursor_pointer()
      .text_color(t.dim).hover((st) => st.bg(e.selected ? t.hover : t.selected).text_color(t.foreground))
      .tooltip(label)
      .role("button").accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHerd(e, open, target, cx); })
      .when(count > 0, (el) => el.child(stateIcon(e.kidStatus)).child(number(count)))
      .child(svg(chromeIcon(`chevron-${open ? "down" : "right"}`)).size(11));
  }

  // A sub-agent row, its first tree line under the state of its session at
  // `depth`, so its state is where one level of indent puts it. The reveal
  // target that a waiting jump only peeked at has a light mark.
  /** @param {Kid} k @param {number} depth @param {boolean} peeked @param {Palette} t */
  kidRow(k, depth, peeked, t, visible = true) {
    const id = `sub-${k.terminal}`;
    const menu = visible && !k.exited ? this.workerMenu(k) : null;
    const row = this.leafRow(id, k, { kind: "kid", left: pad(depth) + 3, lines: k.lines, onClick: () => show(k), menu }, t, visible);
    if (!visible) return row;
    return row
      .on_hover((on, cx) => this.hover(id, on, cx))
      .when(peeked && !k.selected, (el) => el.bg(t.hover));
  }

  // What a checkout, folder or remote row starts, by name, for its inline
  // actions and its menu: "new" and "terminal". The popup comes from this
  // computer, so a remote row's "new" runs workbench on its machine; `repo` is
  // the key of the place's repo group, if any.
  /** @param {Place} x @param {string} repo @returns {Buttons} */
  placeActions(x, repo) {
    if (!x.path) return {};
    const label = x.branch || x.label;
    const plus = chromeIcon("plus"), terminal = chromeIcon("terminal");
    if (x.machine) {
      return {
        new: { icon: plus, tip: "New or saved session…", start: () => startHere(x.path, x.machine) },
        terminal: { icon: terminal, tip: `New terminal on ${x.machine}`, start: () => terminalIn(x.path, x.machine) },
      };
    }
    return {
      terminal: { icon: terminal, tip: "New terminal here", start: () => terminalIn(x.path) },
      new: { icon: plus, tip: "New session…", start: () => this.openStart({
        repo, folder: x.path, label, agents: this.agents, profileTsv: freshProfiles(this.startData.profileCache, Date.now()),
      }) },
    };
  }

  // Moves the dragged row `from` to the place of its peer `to`.
  /** @param {string} from @param {string} to */
  moveRow(from, to) {
    // Another window can reorder or close a row during the drag.
    // Missing rows can be pins still loading or belong to an offline machine.
    /** @type {Iterable<string>} */
    const keep = !this.startData.pins || machines().some((m) => m.layout !== "ready") ? stored("workbench-spaces.order") : [];
    const order = reorder(sidebar(spaces(), this.startData.pins).siblings, from, to, keep);
    if (!order) return;
    localStorage.setItem("workbench-spaces.order", JSON.stringify(order));
    this.asked = null;
  }

  /** @param {Line | Rail | Result} row @param {boolean} visible @param {string} target @param {boolean} inline @param {Palette} t */
  drawRow(row, visible, target, inline, t) {
    switch (row.kind) {
      case "rail": return compact(row, this.focus, t, visible);
      case "result": {
        const { row: x, place } = row.item;
        return sessionResult(row, this.focus, t, visible, this.compactSessions, this.tight, x.terminal === target, (cx) => this.pickSession(row.item, cx),
          this.flatMenu(row.id, "kidStatus" in x ? this.entryMenu(x, place, null) : this.workerMenu(x), t));
      }
      case "hit": return searchResult(row.id, row.hit, row.hit.key === this.search.results.selected, visible, t, (cx) => this.search.readHit(row.hit, cx),
        this.flatMenu(row.id, this.hitActions(row.hit), t));
      case "repo": return this.repoRow(row.group, inline, t, visible);
      case "place": return this.placeRow(row.place, row.depth, row.repo, inline, t, visible);
      case "session": return this.sessionRow(row.entry, row.place, row.depth, row.open, target, t, visible);
      case "kid": return this.kidRow(row.kid, row.depth, row.kid.terminal === target, t, visible);
      case "saved": return this.savedRow(row.id, row.saved, row.place, row.depth, t, row.state, visible);
      case "note": return visible ? savedNote(row.id, row.text, row.depth, t)
        : div().id(row.id).h(ROW_HEIGHT).flex_none().accessibility_label(row.text);
    }
  }

  // The count has its own Tab stop but scrolls with its parent. Keep menu
  // anchors and a drag's endpoints mounted until the interaction finishes.
  /** @param {(Line | Rail | Result)[]} lines @param {Map<string, string[]>} siblings @param {string} target @param {boolean} inline
   * @param {RowViewport} viewport @param {number} reveal @param {Palette} t */
  rows(lines, siblings, target, inline, viewport, reveal, t) {
    const out = lines.map((line, index) => {
      const id = line.id;
      const visible = viewport.includes(index) || index === reveal || id === viewport.focusedRow ||
        id === this.menu?.id || this.menu?.id === `summary-${id}` || this.drag.has(id);
      const row = this.drawRow(line, visible, target, inline, t);
      return visible && siblings.has(id) ? this.drag.draggable(row, id, siblings.get(id)) : row;
    });
    // A downward drop lands below the whole subtree, even if it ends offscreen.
    const { pressed, over } = this.drag;
    const peers = siblings.get(over);
    if (peers?.includes(pressed)) {
      const start = lines.findIndex((line) => line.id === over);
      const row = lines[start];
      if (row && row.kind !== "rail" && row.kind !== "result" && row.kind !== "hit") {
        const after = peers.indexOf(pressed) < peers.indexOf(over);
        const at = after ? row.last ?? start : start;
        const line = div().absolute().left(0).right(0).h(2).bg(t.accent);
        out[at] = out[at].relative().child(after ? line.bottom(0) : line.top(0));
      }
    }
    return out;
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Palette} */ (theme());
    const win = window();
    const hasLights = win?.platform === "macos" && !win.fullscreen;
    if (this.top) return sidebarTop(t, hasLights, win?.titlebar === "none", () => this.openSearch());
    const width = this.sidebar.read();
    // sidebarLayout says from which width a hovered row has room for all its
    // inline actions beside its label. The rail has no git.
    const { rail: collapsed, inline } = sidebarLayout(width);
    this.tight = width < NOTE_WIDTH;
    this.compactSessions = width < 320;
    const flat = !collapsed && this.sessionsView;
    const finding = flat && this.search.results.active;
    const live = flat && !finding;
    if (!flat || !this.compactSessions) this.picker = null;
    const viewport = finding ? this.search.viewport : live ? this.sessionViewport : this.viewport;
    const scroll = finding ? this.search.scroll : live ? this.sessionScroll : this.scroll;
    for (const other of [this.viewport, this.sessionViewport, this.search.viewport]) if (other !== viewport) other.pause();
    const sp = spaces();
    this.startData.refreshPins(cx);
    const { items, siblings, order, open, active, shown, waiting, byId, rows, offline, terminals, reports } =
      sidebar(sp, this.startData.pins, this.accounts.names(this.startData.profileCache?.tsv));
    this.follow(sp.map((s) => s.id), order);
    this.sessions.refresh(items, cx, terminals, reports);
    this.accounts.refresh(terminals, cx);
    this.engine.show(collapsed ? [] : open, cx);
    if (collapsed) this.closeMenu(null, false);
    const target = revealTarget(shown, this.jump, rows);
    this.keepShut = keepShutAfter(this.keepShut, target);
    if (finding) this.search.results.sync(cx);
    const choices = live ? sessionsIn(items) : null;
    const totals = finding ? this.search.results.counts : live ? sessionCounts(choices) : null;
    const { out: lines, activeAt } = finding ? searchRows(this.search.results)
      : live ? sessionRows(choices.filter(this.matchesFilter), target)
      : collapsed ? railRows(order, byId, rows, target)
      : orderedRows(items, this, target, (x) => this.sessions.loadSaved(x, cx));
    // Loading saved rows above the active pane must not steal the user's scroll.
    const activeId = finding ? `${activeAt}:${this.search.results.selected}` : target ?? shown?.terminal ?? active;
    const selected = activeAt < 0 ? null : activeId;
    const changed = selected !== viewport.revealed || (!flat && collapsed !== this.rail);
    let reveal = changed ? activeAt : -1;
    const restore = this.search.restoring;
    this.search.checkRestore();
    if (finding && this.search.restoring && !this.search.results.loading) reveal = this.search.restoreRow(activeAt);
    // The active pane can enter or leave a filter without changing the keyboard row.
    if (activeId !== viewport.activeId) viewport.lastFocus = null;
    viewport.activeId = activeId;
    viewport.revealed = selected;
    if (!flat) this.rail = collapsed;
    const focused = this.focus.keyboard && this.focus.listed.find((id) => this.isFocused(id));
    const id = focused ? focused.replace(ROW_PART, "") : null;
    // GPUI drops focus when a result unmounts. Return it to the filter
    // unless the user moved to another view or control in the meantime.
    if (live && id?.startsWith("result-") && !lines.some((line) => line.id === id)) {
      viewport.lastFocus = null;
      this.resumedId = id;
      cx.timer.after(0, () => {
        if (!this.sessionsView || this.search.results.active || sidebarLayout(this.sidebar.read()).rail || !this.focus.keyboard) return;
        if (this.viewFocus.is_focused() || this.focus.listed.some((key) => this.isFocused(key))) return;
        this.filterFocus.focus();
      });
    }
    const resumed = live && this.resumedId && choices.find((item) => item.state === "running" && resultId(item) === this.resumedId);
    if (flat && !resumed) this.resumedId = null;
    if (id && id !== viewport.focusedRow) {
      const at = lines.findIndex((line) => line.id === id);
      if (at >= 0) {
        reveal = at;
        viewport.lastFocus = focused.startsWith("button-") ? id : focused; // a row's buttons go away with the keyboard
      }
    }
    viewport.focusedRow = id;
    if (reveal >= 0) scroll.scroll_to_item(reveal);
    const count = lines.length + (flat ? 0 : offline.length);
    if (reveal >= 0 || count !== viewport.count) viewport.watch(scroll, cx);
    viewport.count = count;
    const out = this.rows(lines, siblings, target, inline, viewport, reveal, t);
    this.focus.sync(cx);
    const menu = this.menu;
    if (menu && (menu.scope ? !this.focus.listed.includes(menu.id) : flat && !lines.some((line) => line.id === menu.id))) {
      // The last session left its group or this filter. The missing row cannot take focus.
      cx.timer.after(0, (cx) => {
        if (this.menu !== menu) return;
        this.focus.menuKeys = false;
        this.closeMenu(cx);
      });
    }
    const wideSessions = flat && !this.compactSessions;
    const next = waitingLine(waiting, collapsed, t, (cx) => this.showNextWaiting(cx), !flat ? null : wideSessions || this.tight ? "icon" : "label");
    const picker = this.picker;
    const searchNotice = finding && (this.search.results.loading || this.search.results.refreshing || this.search.results.warnings.length > 0);
    const disconnected = machineRows(offline, collapsed, t, flat ? undefined : (i) => viewport.includes(out.length + i));
    return v_flex().id("workbench-spaces").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_size_change(this.sidebar.measure)
      .on_hover((over, cx) => {
        if (!over || collapsed) return;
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
      .on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      .on_key_up((e, cx) => {
        // The key down for Tab into this sidebar went to the previous view.
        if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.focus.keyMoved(e, cx);
      })
      .on_mouse_up("left", (_e, cx) => this.drag.cancel(cx))
      .when(hasLights && width >= SEARCH_WIDTH, (el) => el.child(h_flex().flex_none().px(8).child(search(t, () => this.openSearch()))))
      .child(h_flex().h(collapsed ? 26 : 38).flex_none().pl(7).pr(HEADER_RIGHT).items_center().justify_between().text_color(t.muted)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child(viewSwitch(() => this.sessionsView, inline, this.viewFocus, t, (sessions, cx) => this.switchView(sessions, cx))))
        .child(h_flex().gap(2).flex_none()
          .when(wideSessions, (el) => el.children(next))
          .when(!collapsed, (el) => el.child(div().id("space-accounts").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Show usage…").tooltip("Show usage…")
            .on_click(() => this.openAccounts()).child(svg(spacesIcon("users")).size(14))))
          .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Start a session in a repo, or an empty space").tooltip("Start a session in a repo, or an empty space")
            .on_click(() => this.openStart({})).child(svg(chromeIcon("plus")).size(14)))))
      .when(!flat, (el) => el.children(next))
      .when(wideSessions, (el) => el.child(filterTabs(this.search.filter, totals, this.filterFocus, t, this.chooseFilter)))
      .when(flat && this.compactSessions, (el) => el.child(h_flex().flex_none().h(35).mx(8).mb(6).pb(6).items_center().justify_between()
        .border_b(1).border_color(t.border)
        .child(filterPicker(this.search.filter(), totals, this.filterFocus, t, picker, (option, cx, selected) => {
          if (picker !== this.picker) return;
          if (picker && option) picker.at = option.at;
          else this.picker = option;
          if (selected) this.chooseFilter(selected, cx);
          else cx.notify();
        })).children(next)))
      .when(flat, (el) => el.child(searchField(this.search.results, this.search.query, this.search.focused, this.compactSessions, t, this.search.key, this.search.clear)))
      .when(searchNotice, (el) => el.child(searchStatus(this.search.results, t)))
      .child(v_flex().id(flat ? "sessions-list" : "spaces-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14)
        .when(finding, (el) => el.role("list_box").accessibility_label("Session search results"))
        .overflow_y_scrollbar().mode("always").track_scroll(scroll)
        .on_size_change((_size, cx) => viewport.watch(scroll, cx))
        .on_scroll_wheel((_e, cx) => viewport.watch(scroll, cx))
        .on_hover((over, cx) => {
          viewport.hovered = over;
          if (over) viewport.watch(scroll, cx);
        })
        .children(out).when(!flat, (el) => el.children(disconnected))
        .when(finding && Boolean(this.search.restoring) && !out.length, (el) =>
          el.child(div().flex_none().h(restore.y + restore.height)))
        .when(live && !out.length, (el) => el.child(emptySessions(this.sessionFilter, totals, t, this.chooseFilter)))
        .when(finding && !out.length && !searchNotice, (el) => el.child(div().p(10).text_color(t.muted).child("No matches"))))
      .when(finding && this.search.results.more && !this.search.results.loading, (el) => el.child(moreResults(t, this.search.more)))
      .when(Boolean(resumed), (el) => el.child(resumedSession(resumed, t, this.chooseFilter)))
      .when(flat && offline.length > 0, (el) => el.child(v_flex().id("sessions-offline").mx(8).max_h(3 * ROW_HEIGHT)
        .border_t(1).border_color(t.border).overflow_y_scrollbar().children(disconnected)));
  }
}
