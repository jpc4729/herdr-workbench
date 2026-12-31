// The Accounts dialog, over `workbench --list accounts`: the accounts of each tool
// with the usage that Workbench saved, of any age. It shows cached limits at once,
// then refreshes the due accounts. view/list.js draws the list, view/name-step.js connects a
// new account and view/remove-step.js removes one. `props.connect` has the tool of
// a new account, for a caller that wants its name step first.

import { View } from "gpui-kit";
import { ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, knownAgents, props, run, theme } from "herdr";
import { workbenchPath, workbenchRoot } from "../../shared/paths.js";
import { TOOLS } from "../../shared/tools.js";
import { dialogFrame } from "../../shared/ui/layout/dialog.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";
import { accountList } from "./view/list.js";
import { connecting, loginSpace } from "./login.js";
import { actionOf, ageState, cursorRows, due, firstCursor, installedTools, keyOf, removable, sections } from "./model.js";
import { NameStep } from "./view/name-step.js";
import { RemoveStep } from "./view/remove-step.js";
import { lastLine, listAccounts, readLogin } from "./workbench.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Account } from "../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { LoginStatus, LoginTarget } from "./login.js" */
/** @import { CursorRow, KnownAgent } from "./model.js" */
/** @typedef {{tried: number | null, status: LoginStatus}} LoginCheck */

const CONNECTING = "workbench-accounts.connecting";

export default class Accounts extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** The child of the list that the last frame scrolled to. @type {number | null} */
  shown;
  /** The dialog has no room for the usage beside the names, or for its introduction. */
  narrow = false;
  short = false;
  /** The accounts whose tools are checking their login. @type {Set<string>} */
  activeChecks = new Set();
  nextCheck = 0;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The accounts, once Workbench gives them. @type {Account[] | null} */
    this.list = null;
    /** Why the last read of them failed. @type {string | null} */
    this.failed = null;
    /** The tools that Herdr reports installed, once it answers. @type {Set<string> | null} */
    this.installed = null;
    /** @type {KnownAgent[]} */
    this.agents = [];
    /** The place of the cursor in `rows`, which are the rows of the last frame. @type {number} */
    this.at = 0;
    /** @type {CursorRow[]} */
    this.rows = [];
    this.moved = false; // the user moved the cursor
    /** The keys of the accounts that a refresh probes now. @type {Set<string> | null} */
    this.refreshing = null;
    /** Those that an ended refresh probed. @type {Set<string>} */
    this.refreshed = new Set();
    /** A refresh that Workbench failed. @type {{keys: Set<string>, reason: string} | null} */
    this.refreshError = null;
    /** @type {Promise<void>} */
    this.probed = Promise.resolve(); // ends with the last refresh
    /** The last login check of each account. @type {Map<string, LoginCheck>} */
    this.logins = new Map();
    /** The account of a login started from the dialog. @type {string | null} */
    this.connectingKey = null;
    /** Its key, once its tool says it is logged in. @type {string | null} */
    this.connected = null;
    /** The tools whose kept history is open. @type {Set<string>} */
    this.open = new Set();
    /** The key of the row under the pointer. @type {string | null} */
    this.hovered = null;
    this.naming = new NameStep(this);
    this.removal = new RemoveStep(this);
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    // The dialog takes the keyboard after it opens, as the shipped dialogs do.
    cx.timer.after(600, () => this.focus());
    // Ages and the Refresh button go by the clock, and a try that fails while
    // the dialog is open gets its login check.
    cx.timer.every(30_000, (cx) => {
      this.checkLogins(cx);
      cx.notify();
    });
    cx.spawn((cx) => this.findTools(cx));
    cx.spawn((cx) => this.start(cx));
    const { connect } = props() ?? {};
    if (TOOLS.some(({ tool }) => tool === connect)) this.openConnect(connect);
  }

  /** @param {Context} cx */
  async findTools(cx) {
    try {
      this.agents = await knownAgents();
    } catch {
      this.agents = [];
    }
    this.installed = installedTools(this.agents);
    // An installed tool's section can come before the cursor's row.
    if (this.list) this.placeCursor();
    cx.notify();
  }

  /** @param {Context} cx */
  async start(cx) {
    await this.load(cx);
    if (this.failed) return;
    this.findConnecting();
    await this.removal.awaitEarlier(cx);
    this.checkLogins(cx);
    this.refresh(cx);
  }

  /** @param {Context} cx */
  async load(cx) {
    try {
      this.list = await listAccounts();
      this.failed = null;
      this.placeCursor();
    } catch (e) {
      // The old list can still include a removed account, even during a retry.
      this.list = null;
      this.placeCursor();
      this.failed = lastLine(e);
    }
    cx.notify();
  }

  loading() {
    return !this.list && !this.failed;
  }

  /** Reads the accounts again after a failure. @param {Context} cx */
  retry(cx) {
    this.failed = null;
    cx.notify();
    cx.spawn((cx) => this.start(cx));
  }

  // The account of the saved login, while it is recent; an old entry goes.
  findConnecting() {
    const entry = localStorage.getItem(CONNECTING);
    const a = connecting(entry, this.list, Date.now() / 1000);
    this.connectingKey = a ? keyOf(a) : null;
    if (entry && !a) localStorage.removeItem(CONNECTING);
  }

  /** @param {CursorRow} a */
  loginOf(a) {
    const check = this.logins.get(keyOf(a));
    return check && check.tried === a.tried ? check.status : null;
  }

  /** @param {Account} a */
  loginResult(a) {
    return keyOf(a) === this.connected ? "connected" : this.loginOf(a);
  }

  // Asks the tool of each account whose last try failed, and of the account of
  // a login started here, whether it is logged in, once each.
  /** @param {Context} cx */
  checkLogins(cx) {
    this.nextCheck = 0;
    this.continueChecks(cx);
  }

  /** Limit simultaneous tool processes, also when another refresh ends. @param {Context} cx */
  continueChecks(cx) {
    // A tool that starts now would have the account open during a removal.
    if (!this.list || this.removal.step || this.removal.running.size) return;
    const now = Date.now() / 1000, list = this.list;
    while (this.activeChecks.size < 4 && this.nextCheck < list.length) {
      const a = list[this.nextCheck++];
      const key = keyOf(a), mine = key === this.connectingKey, previous = this.logins.get(key);
      if (a.status || a.state === "out" || a.state === "unreadable") continue;
      if (previous && (mine || previous.tried === a.tried)) continue;
      if (!mine && this.refreshState(a, now) !== "failed") continue;
      if (this.activeChecks.has(key)) continue;
      this.activeChecks.add(key);
      cx.spawn(async (cx) => {
        try { await this.checkLogin(a, cx); }
        finally {
          this.activeChecks.delete(key);
          // A refresh can replace the list while this account is still busy.
          if (this.list !== list) this.nextCheck = 0;
          this.continueChecks(cx);
        }
      });
    }
  }

  /** @param {Account} a @param {Context} cx */
  async checkLogin(a, cx) {
    const key = keyOf(a);
    /** @type {LoginCheck} */
    const check = { tried: a.tried, status: null };
    this.logins.set(key, check);
    const status = await readLogin(a);
    if (this.logins.get(key) !== check) return;
    check.status = status;
    if (key === this.connectingKey) {
      this.connectingKey = null;
      if (status === "ok") {
        this.connected = key;
        localStorage.removeItem(CONNECTING);
      }
    }
    this.placeCursor();
    cx.notify();
  }

  // Probes the due accounts, if any and no refresh or removal runs, and keeps the
  // cursor on its account. After a failed read it reads the accounts first.
  /** @param {Context} cx */
  refresh(cx) {
    if (this.failed) return this.retry(cx);
    if (!this.list || this.refreshing || this.removal.step || this.removal.running.size) return;
    const now = Date.now() / 1000, keys = new Set(this.list.filter((a) => due(a, now)).map(keyOf));
    if (!keys.size) return;
    this.refreshing = keys;
    this.refreshError = null;
    cx.notify();
    this.probed = new Promise((ended) => cx.spawn(async (cx) => {
      try {
        this.list = await listAccounts(true);
      } catch (e) {
        this.refreshError = { keys, reason: lastLine(e) };
      }
      this.refreshing = null;
      this.refreshed = keys;
      this.placeCursor();
      ended();
      cx.notify();
      this.checkLogins(cx);
    }));
  }

  /** Ends when no refresh probes the account. @param {Account} a */
  probeOf(a) {
    return this.refreshing?.has(keyOf(a)) ? this.probed : Promise.resolve();
  }

  /** @param {Account} a @param {number} now */
  refreshState(a, now) {
    const key = keyOf(a);
    if (this.refreshing?.has(key)) return "refreshing";
    return this.failReason(a) ? "failed" : ageState(a, now, this.refreshed.has(key));
  }

  /** @param {Account} a */
  failReason(a) {
    return this.refreshError?.keys.has(keyOf(a)) ? this.refreshError.reason : undefined;
  }

  sections() {
    return this.list ? sections(this.list, this.installed) : [];
  }

  // Until the user moves it, the cursor is on the connected account, else on
  // the first that needs action.
  placeCursor() {
    const current = this.moved && this.rows[this.at];
    const rows = cursorRows(this.sections(), this.open);
    const selected = current ? keyOf(current) : this.connected;
    const at = rows.findIndex((a) => keyOf(a) === selected);
    this.at = at >= 0 ? at : firstCursor(rows, (a) => this.loginOf(a));
    this.rows = rows;
  }

  /** Puts the cursor on a row of the list, if it has one with this key. @param {string} key */
  moveTo(key) {
    const at = cursorRows(this.sections(), this.open).findIndex((a) => keyOf(a) === key);
    if (at >= 0) this.at = at;
  }

  // Opens a space that logs `a` in with Workbench, and closes the dialog.
  /** @param {LoginTarget} a */
  logIn(a) {
    if (a.id) localStorage.setItem(CONNECTING, JSON.stringify({ tool: a.tool, id: a.id, at: Date.now() / 1000 }));
    this.close();
    const appDir = appHome();
    run("space.new", loginSpace(a, workbenchPath(appDir), workbenchRoot(appDir), appDir));
  }

  close() {
    closeOverlay(props().overlay);
  }

  /** The step that shows in place of the list. */
  step() {
    return this.naming.tool ? this.naming : this.removal.step ? this.removal : null;
  }

  // The keyboard goes to the name step's input while it shows, else to the list.
  focus() {
    this.naming.focus();
    if (!this.naming.tool) this.handle.focus();
  }

  // The name step of a new account of `tool`. A tool whose accounts have no names logs in at once.
  /** @param {string} tool */
  openConnect(tool) {
    if (!this.naming.inputs[tool]) return this.logIn({ tool, connect: true });
    this.moved = true;
    this.naming.open(tool);
    this.focus();
  }

  /** @param {Account} a @param {Context} cx */
  openRemove(a, cx) {
    if (this.removal.runs(a)) return;
    this.moved = true;
    this.removal.open(a, cx);
    this.focus();
  }

  /** Leaves the step, to the row that it is about. @param {Context} cx */
  back(cx) {
    this.moveTo(this.removal.step ? keyOf(this.removal.step.a) : this.naming.from());
    this.naming.close();
    this.removal.close();
    this.checkLogins(cx);
    this.focus();
    cx.notify();
  }

  // The row's action: a login in a terminal, or the end of a removal.
  /** @param {Account} a @param {Context} cx */
  activate(a, cx) {
    if (this.removal.runs(a)) return;
    const action = actionOf(a, this.loginOf(a));
    if (action === "finish") this.openRemove(a, cx);
    else if (action) this.logIn(a);
  }

  /** Runs a row of a tool: it connects an account, or opens and closes the kept history. @param {CursorRow} row */
  press(row) {
    if (!("row" in row)) return;
    if (row.row === "connect") this.openConnect(row.tool);
    else if (!this.open.delete(row.tool)) this.open.add(row.tool);
  }

  /** What a click on a row does. @param {CursorRow} row @param {number} at @param {Context} cx */
  select(row, at, cx) {
    [this.at, this.moved] = [at, true];
    this.handle.focus();
    this.press(row);
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    // A button that has the keyboard takes its own Enter.
    const step = this.step(), pressed = !e.is_held && this.handle.is_focused();
    if (e.key === "escape") {
      if (step) this.back(cx);
      else this.close();
    }
    // The input takes the keys of the name step, and its Enter submits.
    else if (step === this.naming) return;
    else if (!(step ? this.removal.key(e, pressed, cx) : this.listKey(e, pressed, cx))) return;
    cx.stop_propagation();
    cx.notify();
  }

  /** Whether the list used the key. @param {KeyEvent} e @param {boolean} pressed @param {Context} cx */
  listKey({ key, keystroke, is_held }, pressed, cx) {
    const count = this.rows.length;
    if (keystroke === "ctrl-r") {
      if (!is_held) this.refresh(cx);
      return true;
    }
    if (!count) return false;
    if (key === "down" || key === "up") {
      [this.at, this.moved] = [(this.at + (key === "down" ? 1 : count - 1)) % count, true];
      this.handle.focus();
      return true;
    }
    if (!pressed || !["enter", "backspace", "delete"].includes(key)) return false;
    const a = this.rows[this.at];
    if ("row" in a) {
      if (key === "enter") this.press(a);
    }
    else if (key === "enter") this.activate(a, cx);
    else if (removable(a) || a.status === "removing") this.openRemove(a, cx);
    return true;
  }

  /** Scrolls to the item of the cursor when it moves. @param {number} child -1 for none */
  reveal(child) {
    if (child >= 0 && child !== this.shown) this.scroll.scroll_to_item(child);
    this.shown = child;
  }

  /** @param {Theme} t */
  drawList(t) {
    const shown = this.sections();
    this.rows = cursorRows(shown, this.open);
    this.at = Math.max(0, Math.min(this.at, this.rows.length - 1));
    return accountList(this, shown, t);
  }

  render() {
    const t = /** @type {Theme} */ (theme()), size = overlaySize(this.openingSize), step = this.step();
    this.openingSize ??= size;
    const narrow = size.width < 390, short = size.height < 260;
    // Reflow can move the selected row even when its index stays the same.
    if (step || narrow !== this.narrow || short !== this.short) this.shown = null;
    [this.narrow, this.short] = [narrow, short];
    return dialogFrame("workbench-accounts", t, { tight: short || narrow }).track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .children(step ? step.draw(t) : this.drawList(t));
  }
}
