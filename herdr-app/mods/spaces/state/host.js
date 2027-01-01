// What all parts of Spaces share: the Git engine, the session history, the pins and the accounts. Herdr sends
// commands only to parts on screen, and a list that does not show draws nothing. So the bar, which always shows,
// takes the commands and does the background work while the list is hidden. While it shows, the list does both,
// because its rows show the results.
import { openOverlay, run, spaces } from "herdr";
import { finishCommand } from "../git/state/finish.js";
import { GitEngine } from "../git/state/engine.js";
import { AUTOFETCH_TICK, autoFetch } from "../git/state/operations.js";
import { panelCommand } from "../git/state/panel-request.js";
import { worktreeCommand } from "../git/state/worktree.js";
import { placeAt, shownPlace, startContext } from "../model/places.js";
import { closeIdle, closePicked } from "./closing.js";
import { IDS_EVERY, SessionHistory } from "./history.js";
import { LiveAccounts } from "./live-accounts.js";
import { SETTLE, SpaceOrder } from "./order.js";
import { Told } from "./told.js";
import { allRows, show, sidebar } from "./sidebar.js";
import { StartData } from "./start-data.js";
import { PANELS, enablePanels, openPanel, openPanels } from "../../../shared/window/layout/panels.js";
import { popupSize } from "../../../shared/ui/layout/popup.js";
import { accountsPopup } from "../../../shared/window/accounts.js";
import { startPopup } from "../../../shared/window/start.js";
import { VIEW_NAMES, listShown, openView } from "../../../shared/window/layout/views.js";

/** @import { RowFocus } from "../../../shared/ui/lists/focus.js" */
/** @import { Context } from "gpui-kit" */
/** @import { OverlaySpec } from "herdr" */
/** @import { View } from "../../../shared/window/layout/views.js" */
/** @import { Choices } from "../../../shared/sessions/accounts.js" */
/** What the popup of Start opens with. @typedef {{step?: string, repo?: string, path?: string, worktree?: string, branch?: string, folder?: string, label?: string, profiles?: Choices | null, session?: {title: string, profile: string, id?: string, from?: {id: string, profile: string, folder: string}[]}}} Start */
/** @typedef {"bar" | "list"} PartName */
/** What a part of the window does for the host. `gitEnded` runs after a Git operation in the folder. @typedef {{ showOverlay: (spec: OverlaySpec) => void, openStart: (props: Start) => void, gitEnded?: (path: string, cx: Context) => void }} Part */

/** In ms. After a change of the space, the panels of that space come back first. */
const PANELS_BACK = 300;

/** Opens a popup or dialog, after noting whether these rows had the keyboard: the "focus" after it closes gives it back only then. @param {RowFocus} focus @param {OverlaySpec} spec */
export function showOverlay(focus, spec) {
  focus.overlayOpening();
  openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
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
  /** The open parts. Of each kind, the newest one counts. @type {Record<PartName, Part[]>} */
  parts = { bar: [], list: [] };
  listShown = true; // at the last draw of the bar or the last command
  order = new SpaceOrder();
  told = new Told();
  startData = new StartData();

  constructor() {
    this.open();
  }

  /** @param {GitEngine["questions"]} [questions] */
  open(questions) {
    this.engine = new GitEngine(() => allRows(), (path, cx) => {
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
  /** @param {Part} part */
  leave(part) {
    const { bar, list } = this.parts, { engine, sessions } = this, { questions } = engine;
    for (const parts of [bar, list]) if (parts.includes(part)) parts.splice(parts.indexOf(part), 1);
    sessions.close();
    engine.close();
    if (bar.length || list.length) {
      this.open(questions);
      this.sessions.inherit(sessions);
      this.startData.renew();
      this.told = new Told();
    } else if (current === this) current = null;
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

  /** Whether this part takes a command that came now, or draws now. The list can have opened or closed since the last draw. @param {Part} part @param {unknown} [root] the layout */
  takes(part, root) {
    this.listShown = listShown(root);
    return this.works(part);
  }

  /** The background work of a part, which rests while another part does it. @param {Part} part @param {Context} cx */
  start(part, cx) {
    /** @param {number} ms @param {(cx: Context) => void} work */
    const every = (ms, work) => cx.timer.every(ms, (cx) => { if (this.works(part)) work(cx); });
    every(IDS_EVERY, (cx) => this.sessions.lookAgain(cx));
    every(SETTLE, (cx) => { if (this.order.due) cx.notify(); });
    every(AUTOFETCH_TICK, (cx) => {
      this.engine.questions.expire();
      autoFetch(this.engine, cx);
    });
  }

  /** The rows for a redraw of the part that works, and all that follows them. @param {Context} cx @param {ReturnType<LiveAccounts["names"]>} [accountOf] for the rows that name the account */
  draw(cx, accountOf) {
    const { startData } = this;
    startData.refreshPins(cx);
    const state = sidebar(startData.pins, accountOf), { items, order, terminals, reports } = state;
    this.order.follow(spaces().map((s) => s.id), order);
    this.sessions.refresh(items, cx, terminals, reports);
    this.accounts.refresh(terminals, cx);
    this.told.tell(state, startData.pinsAt > 0, cx);
    return state;
  }

  // The workbench-start popup. The header of its main.js explains the
  // `props`. This adds what each step needs of the app as it is now.
  /** @param {Start} props @returns {OverlaySpec} */
  startSpec(props) {
    const { items, open } = sidebar(this.startData.pins);
    return startPopup({ ...props, open, ...startContext(items), engine: this.engine.questions.copyId });
  }

  /** The commands that need no list, from a key, the palette or another mod. @param {string} command @param {Part} part @param {Context} cx */
  command(command, part, cx) {
    const { engine, sessions, startData } = this;
    if (command === "new") part.openStart({});
    if (command === "new-worktree" || command === "open-worktree") this.openWorktrees(command === "new-worktree", part);
    if (command.startsWith("view-") && command.slice(5) in VIEW_NAMES) openView(/** @type {View} */ (command.slice(5)));
    if (command === "accounts") part.showOverlay(accountsPopup());
    if (command === "reopen-closed") sessions.reopenLast(cx);
    if (command.startsWith("reopen-closed:")) sessions.reopenTerminal(command.slice(14), cx);
    if (command.startsWith("close-idle:")) closeIdle(command.slice(11), startData.pins);
    if (command.startsWith("close-picked:")) closePicked(command.slice(13), startData.pins);
    if (command.startsWith("forget:")) sessions.forget(command.slice(7), cx);
    if (command === "show-panels") enablePanels(PANELS.map((panel) => panel.id));
    if (command === "finish" || command === "finish-current") finishCommand(engine, command, cx);
    if (command === "git") panelCommand(engine, cx);
    if (command.startsWith("git-") || command.endsWith("-confirmed")) engine.gitCommand(command, cx);
    if (command.startsWith("worktree-")) worktreeCommand(engine, command, cx);
  }

  /** The worktrees of the repository that shows. Herdr's own dialog has those of another computer or of a folder outside the projects. @param {boolean} create @param {Part} part */
  openWorktrees(create, part) {
    const { items, shown } = sidebar(this.startData.pins), group = items.find((item) => item.group?.selected)?.group;
    if (group) return part.openStart({ repo: group.key, path: group.path, ...(create ? { step: "branch" } : {}) });
    const space = shown?.space ?? spaces().find((s) => s.active)?.id;
    if (space) part.showOverlay({ mod: "worktree", kind: "dialog", ...(create ? popupSize(460, 280) : popupSize(560, 480)), props: { space, folder: shown?.cwd, action: create ? "new" : "open" } });
  }

  /** The Git panel on a checkout, where it marks the files with conflicts. The panel follows the terminal on screen, so a session of the checkout shows first. @param {string} path @param {Context} cx */
  openConflict(path, cx) {
    const { items, shown } = sidebar(this.startData.pins), entry = placeAt(items, path)?.entries[0];
    if (!entry || shownPlace(items, shown)?.path === path) return openPanel("changes");
    show(entry);
    cx.timer.after(PANELS_BACK, () => openPanel("changes"));
  }
}
