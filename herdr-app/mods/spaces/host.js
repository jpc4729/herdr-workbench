// What all parts of Spaces share: the Git engine, the session history, the pins and the accounts. Herdr sends
// commands only to parts on screen, and a list that does not show draws nothing. So the bar, which always shows,
// takes the commands and does the background work while the list is hidden. While it shows, the list does both,
// because its rows show the results.
import { agents, appHome, home, machines, notify, openOverlay, panes, run, setShared, shared, spaces } from "herdr";
import { build, moves, placeAt, shownPlace, startContext } from "./list/model.js";
import { idleCommands, idleSessions } from "./list/sessions/idle.js";
import { closing, pickableIn } from "./list/sessions/picked.js";
import { finishCommand } from "./git/finish/run.js";
import { GitEngine } from "./git/engine.js";
import { AUTOFETCH_TICK, autoFetch } from "./git/operations.js";
import { panelCommand } from "./git/panel-request.js";
import { LiveAccounts } from "./list/sessions/live-accounts.js";
import { IDS_EVERY, SessionHistory, moveClosed, terminalList } from "./list/sessions/sessions.js";
import { StartData } from "./list/start-data.js";
import { worktreeCommand } from "./git/worktree/run.js";
import { PINNED, helpers } from "../../shared/sessions/close.js";
import { readyRows } from "../../shared/sessions/live/agents.js";
import { PANELS, enablePanels, openPanel, openPanels } from "../../shared/window/layout/panels.js";
import { DIALOG_SIZE, popupSize } from "../../shared/ui/layout/popup.js";
import { workers } from "../../shared/sessions/live/runs.js";
import { startPopup } from "../../shared/window/start.js";
import { VIEW_NAMES, listShown, openView } from "../../shared/window/layout/views.js";

/** @import { RowFocus } from "../../shared/ui/lists/focus.js" */
/** @import { Context } from "gpui-kit" */
/** @import { OverlaySpec, SpaceInfo } from "herdr" */
/** @import { Pin, Place, Row } from "./list/model.js" */
/** @import { View } from "../../shared/window/layout/views.js" */
/** @import { Start } from "./main.js" */
/** @typedef {"bar" | "list"} PartName */
/** `gitEnded` runs after a Git operation in the folder. @typedef {{ openStart: (props: Start) => void, showOverlay: (spec: OverlaySpec) => void, gitEnded?: (path: string, cx: Context) => void }} Part */

// After a batch of moves, the next one waits this long for the app to settle.
export const SETTLE = 1000;
const TRIES = 3;
/** In ms. After a change of the space, the panels of that space come back first. */
const PANELS_BACK = 300;

// A set of keys that localStorage keeps as a JSON array under `name`.
/** @param {string} name @returns {Set<string>} */
export function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

// The order that the user gave the rows, as keys. It is shared, because the bar cannot read the localStorage of the list.
const ORDER = "workbench-spaces.order";
/** @returns {Set<string>} */
export function rowOrder() {
  const order = shared(ORDER);
  return new Set(Array.isArray(order) ? order : []);
}
/** @param {string[]} order */
export const saveOrder = (order) => { setShared(ORDER, order); };

/** Shares what an earlier version kept only for the list. The list calls this once, outside of a render. @param {SessionHistory} sessions */
export function moveStored(sessions) {
  moveClosed(sessions.forgotten);
  const old = stored(ORDER);
  if (!old.size) return;
  if (!rowOrder().size) saveOrder([...old]);
  localStorage.removeItem(ORDER);
}

// Git checks use every terminal, including those temporarily hidden from the sidebar.
/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] */
const allRows = (sp, pins) => build(sp, panes(), terminalList(), home(), appHome(), rowOrder(), pins);

/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] @param {ReturnType<LiveAccounts["names"]>} [accountOf] */
export function sidebar(sp, pins, accountOf) {
  const ready = readyRows(machines(), sp, panes(), terminalList(), agents());
  const view = build(ready.spaces, ready.panes, ready.terminals, home(), appHome(), rowOrder(), pins, ready.agents, workers(), accountOf);
  // Herdr still counts offline spaces in space.move and Ctrl-number shortcuts.
  if (sp.length !== view.order.length) {
    const visible = view.order.values();
    view.order = sp.map((s) => view.byId.has(s.id) ? visible.next().value : s.id);
  }
  return { ...view, offline: ready.offline, terminals: ready.terminals, reports: ready.agents };
}

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
/** @param {Row} x */
export function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}

/** The sessions of a checkout or folder that can close together. @param {Place} x */
export function idleIn(x) {
  const tabs = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
  const pinned = [...agents().filter((a) => a.pinned).map((a) => a.address), ...panes().filter((p) => tabs[p.tab]).map((p) => p.terminal)];
  // A server that an idle agent started ends with it.
  return idleSessions(x, new Set(pinned)).filter((e) => !helpers(e.terminal).some((h) => h.busy));
}

/** @type {Host | null} */
let current = null;

/** A part that starts joins the others. After a change of the layout it can start before the old one ends. @param {PartName} name @param {Part} part */
export function join(name, part) {
  current ??= new Host();
  current.parts[name].push(part);
  return current;
}

class Host {
  constructor() {
    /** The open parts. Of each kind, the newest one counts. @type {Record<PartName, Part[]>} */
    this.parts = { bar: [], list: [] };
    this.listShown = true; // at the last draw of the bar or the last command
    /** @type {{key: string, at: number, tries: number} | null} */
    this.asked = null; // the last batch of moves
    this.startData = new StartData();
    this.open();
  }

  /** @param {GitEngine["questions"]} [questions] */
  open(questions) {
    this.engine = new GitEngine(allRows, (path, cx) => {
      this.parts.list.at(-1)?.gitEnded(path, cx);
      // A linked worktree keeps its branch outside the folder that the Git panel watches. A closed panel has no commands, and reads when it opens.
      if (openPanels().includes("changes")) run("workbench-changes.refresh");
    }, (props) => this.worker().openStart(props), (spec) => this.worker().showOverlay(spec), questions);
    this.sessions = new SessionHistory(this.engine.questions.copyId);
    this.accounts = new LiveAccounts();
  }

  // Herdr cancels the tasks of a part that closes, and what one of them held as busy would stay so. So the parts
  // that stay go on with new ones. The locks of the old engine end after its longest command, and the new one
  // takes the answers to the dialogs, popups and toasts that are open.
  renew() {
    const { questions } = this.engine, previous = this.sessions;
    this.engine.close();
    this.open(questions);
    this.sessions.inherit(previous);
    this.startData.loadingPins = this.startData.loadingProfiles = false;
  }

  /** @param {Part} part */
  leave(part) {
    const { bar, list } = this.parts;
    for (const parts of [bar, list]) if (parts.includes(part)) parts.splice(parts.indexOf(part), 1);
    this.sessions.closed = true;
    if (bar.length || list.length) return this.renew();
    this.engine.close();
    if (current === this) current = null;
  }

  /** The one part that takes the commands and does the background work now. The user sees it, so it also opens the popups. */
  worker() {
    const bar = this.parts.bar.at(-1), list = this.parts.list.at(-1);
    return list && (this.listShown || !bar) ? list : bar;
  }

  /** @param {Part} part */
  works(part) {
    return part === this.worker();
  }

  /** Whether this part takes a command that came now. The list can have opened or closed since the last draw. @param {Part} part */
  takes(part) {
    this.listShown = listShown();
    return this.works(part);
  }

  /** The background work of a part, which rests while another part does it. @param {Part} part @param {Context} cx */
  start(part, cx) {
    /** @param {number} ms @param {(cx: Context) => void} work */
    const every = (ms, work) => cx.timer.every(ms, (cx) => { if (this.works(part)) work(cx); });
    every(IDS_EVERY, (cx) => this.sessions.resolveIds(cx, true));
    // A batch that lost a sync race is tried again once the app settles.
    every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    every(AUTOFETCH_TICK, (cx) => {
      this.engine.questions.expire();
      autoFetch(this.engine, cx);
    });
  }

  /** What each redraw of the working part follows. @param {SpaceInfo[]} sp @param {ReturnType<typeof sidebar>} state @param {Context} cx */
  track(sp, { items, order, terminals, reports }, cx) {
    this.follow(sp.map((s) => s.id), order);
    this.sessions.refresh(items, cx, terminals, reports);
    this.accounts.refresh(terminals, cx);
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Each move stays inside its machine's block. A move can lose a sync race:
  // the timer in start tries again after SETTLE, at most TRIES times for the same order.
  /** @param {string[]} order @param {string[]} target */
  follow(order, target) {
    if (order.every((id, i) => id === target[i])) { this.asked = null; return; }
    const key = JSON.stringify([order, target]);
    const last = this.asked;
    if (last && (Date.now() - last.at < SETTLE || (last.key === key && last.tries >= TRIES))) return;
    this.asked = { key, at: Date.now(), tries: last?.key === key ? last.tries + 1 : 1 };
    for (const move of moves(order, target)) run("space.move", move);
  }

  // The workbench-start popup. The header of its main.js explains the
  // `props`. This adds what each step needs of the app as it is now.
  /** @param {Start} props @returns {OverlaySpec} */
  startSpec(props) {
    const { items, open } = sidebar(spaces(), this.startData.pins);
    return startPopup({ ...props, open, ...startContext(items), engine: this.engine.questions.copyId });
  }

  /** The commands that need no list, from a key, the palette or another mod. @param {string} command @param {Part} part @param {Context} cx */
  command(command, part, cx) {
    const { engine, sessions } = this;
    if (command === "new") part.openStart({});
    if (command === "new-worktree" || command === "open-worktree") this.openWorktrees(command === "new-worktree", part);
    if (command.startsWith("view-") && command.slice(5) in VIEW_NAMES) openView(/** @type {View} */ (command.slice(5)));
    if (command === "accounts") part.showOverlay(ACCOUNTS);
    if (command === "reopen-closed") sessions.reopenLast(cx);
    if (command.startsWith("reopen-closed:")) sessions.reopenTerminal(command.slice(14), cx);
    if (command.startsWith("close-idle:")) this.closeIdle(command.slice(11));
    if (command.startsWith("close-picked:")) this.closePicked(command.slice(13));
    if (command.startsWith("forget:")) sessions.forget(command.slice(7), cx);
    if (command === "show-panels") enablePanels(PANELS.map((panel) => panel.id));
    if (command === "finish" || command === "finish-current") finishCommand(engine, command, cx);
    if (command === "git") panelCommand(engine, cx);
    if (command.startsWith("git-") || command.endsWith("-confirmed")) engine.gitCommand(command, cx);
    if (command.startsWith("worktree-")) worktreeCommand(engine, command, cx);
  }

  /** The worktrees of the repository that shows. Herdr's own dialog has those of another computer or of a folder outside the projects. @param {boolean} create @param {Part} part */
  openWorktrees(create, part) {
    const { items, shown } = sidebar(spaces(), this.startData.pins), group = items.find((item) => item.group?.selected)?.group;
    if (group) return part.openStart({ repo: group.key, path: group.path, ...(create ? { step: "branch" } : {}) });
    const space = shown?.space ?? spaces().find((s) => s.active)?.id;
    if (space) part.showOverlay({ mod: "worktree", kind: "dialog", ...(create ? popupSize(460, 280) : popupSize(560, 480)), props: { space, folder: shown?.cwd, action: create ? "new" : "open" } });
  }

  /** The Git panel on a checkout, where it marks the files with conflicts. The panel follows the terminal on screen, so a session of the checkout shows first. @param {string} path @param {Context} cx */
  openConflict(path, cx) {
    const { items, shown } = sidebar(spaces(), this.startData.pins), entry = placeAt(items, path)?.entries[0];
    if (!entry || shownPlace(items, shown)?.path === path) return openPanel("changes");
    show(entry);
    cx.timer.after(PANELS_BACK, () => openPanel("changes"));
  }

  // The question took time: a session that works by now, or that the question did not name, stays open.
  /** @param {string} arg */
  closeIdle(arg) {
    const { path, terminals } = JSON.parse(arg), x = placeAt(allRows(spaces(), this.startData.pins).items, path);
    if (!x) return;
    const idle = idleIn(x).filter((e) => terminals.includes(e.terminal));
    for (const [name, args] of idleCommands(idle, spaces(), panes())) run(name, args);
    if (idle.length < terminals.length) notify({ title: `Closed ${idle.length} of ${terminals.length} sessions`, body: "The others are gone or no longer idle." });
  }

  // As closeIdle: a session with work that the question did not name stays open.
  /** @param {string} arg */
  closePicked(arg) {
    const { terminals, named } = JSON.parse(arg), all = panes();
    const open = pickableIn(allRows(spaces(), this.startData.pins).items).filter((e) => terminals.includes(e.terminal));
    const agreed = open.filter((e) => closing([e], all).every((x) => !x.busy || named.includes(x.terminal)));
    for (const [name, args] of idleCommands(agreed, spaces(), all)) run(name, args);
    if (agreed.length < open.length) notify({ title: `Closed ${agreed.length} of ${open.length} sessions`, body: "The others started work after the question." });
  }
}

/** The dialog with each tool's accounts, their usage and limits. @type {OverlaySpec} */
export const ACCOUNTS = { mod: "workbench-accounts", kind: "dialog", ...DIALOG_SIZE };

/** @param {RowFocus} focus @param {OverlaySpec} spec */
export function showOverlay(focus, spec) {
  focus.overlayOpening();
  openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
}
