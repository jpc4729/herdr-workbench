// The Accounts dialog: the accounts of each tool with their usage, and the steps that connect, add and remove one. It
// shows the saved usage at once, of any age, and then asks the tools for what is old. `props.connect` has a tool, for a
// caller that wants the name of a new account first.
import { View } from "gpui-kit";
import { checking, closeOverlay, props, theme } from "herdr";
import { TOOLS } from "../../shared/tools.js";
import { focusAgain } from "../../shared/ui/keyboard.js";
import { dialogFrame } from "../../shared/ui/layout/dialog.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";
import { actionOf, keyOf, removable } from "./model/rows.js";
import { Accounts } from "./state/accounts.js";
import { Connect } from "./state/connect.js";
import { Cursor } from "./state/cursor.js";
import { Folders } from "./state/folders.js";
import { Logins } from "./state/logins.js";
import { Removal } from "./state/removal.js";
import { drawConnect } from "./view/connect.js";
import { drawFolders } from "./view/folders.js";
import { accountList } from "./view/rows.js";
import { drawRemoval } from "./view/removal.js";

/** @import { Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Account } from "../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { LoginTarget } from "./model/logins.js" */
/** @import { CursorRow } from "./model/rows.js" */

export default class AccountsDialog extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** The dialog has no room for the usage beside the names, or for its introduction. */
  narrow = false;
  short = false;
  /** The key of the account under the pointer. */
  hovered = "";
  /** The user has pressed a key or a button. */
  used = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const focus = () => this.handle.focus(), close = () => this.dismiss();
    this.accounts = new Accounts(() => this.cursor.place());
    this.logins = new Logins(this.accounts, () => this.removal.busy);
    this.cursor = new Cursor(this.accounts);
    this.connect = new Connect(this.accounts, (a) => this.logIn(a));
    /** @type {Folders} */
    this.folders = new Folders(this.accounts, { focus, close, added: (id, cx) => this.added(id, cx) });
    /** @type {Removal} */
    this.removal = new Removal(this.accounts, {
      focus, close, back: (cx) => this.back(cx), ended: (shown, cx) => this.removed(shown, cx), kept: (tool) => this.cursor.unfold(tool),
    });
    this.handle = cx.focus_handle();
    /** Of the button that starts the removal of the chosen account. */
    this.button = cx.focus_handle();
    /** What gets the keyboard back after a step. @type {FocusHandle} */
    this.opener = this.handle;
    this.handle.focus();
    if (checking()) return;
    focusAgain(cx, () => { if (!this.used) this.focus(); });
    // The ages go by the clock, and a try that fails later gets its login check.
    cx.timer.every(30_000, (cx) => {
      this.logins.check(cx);
      cx.notify();
    });
    cx.spawn((cx) => this.accounts.findTools(cx));
    cx.spawn((cx) => this.start(cx));
    const { connect } = props() ?? {};
    if (TOOLS.some(({ tool }) => tool === connect)) this.openConnect(connect);
  }

  /** Without a step, what goes on after the close tells its end as a note. */
  close() {
    this.leave();
  }

  dismiss() {
    closeOverlay(props().overlay);
  }

  // ---- The accounts ----------------------------------------------------------------

  /** @param {Context} cx */
  async start(cx) {
    await this.accounts.load(cx);
    if (this.accounts.failed) return;
    this.logins.findConnecting();
    this.cursor.find(this.logins.connecting);
    await this.removal.awaitEarlier(cx);
    this.logins.check(cx);
    this.refresh(cx);
  }

  /** Asks for old usage, or reads the accounts again after a failure. @param {Context} cx */
  refresh(cx) {
    if (this.accounts.failed) cx.spawn((cx) => this.start(cx));
    else if (!this.removal.busy) this.accounts.refresh(cx, (cx) => this.logins.check(cx));
  }

  /** From a button, which goes off. GPUI would drop the keyboard. @param {Context} cx */
  pressRefresh(cx) {
    this.handle.focus();
    this.refresh(cx);
  }

  /** Closes the dialog and logs `a` in with a terminal. @param {LoginTarget} a */
  logIn(a) {
    this.dismiss();
    this.logins.start(a);
  }

  // ---- The steps -------------------------------------------------------------------

  /** The step that shows in place of the list. */
  step() {
    return this.connect.tool ? this.connect : this.folders.way ? this.folders : this.removal.step ? this.removal : null;
  }

  focus() {
    if (this.connect.tool) this.connect.focus();
    else this.handle.focus();
  }

  /** A tool whose accounts have no names logs in at once. @param {string} tool */
  openConnect(tool) {
    if (!TOOLS.find((one) => one.tool === tool).connect) return this.logIn({ tool, connect: true });
    this.connect.open(tool);
    this.focus();
  }

  /** @param {Account} a @param {Context} cx */
  openRemove(a, cx) {
    if (this.removal.runs(a)) return;
    this.cursor.find(keyOf(a));
    this.opener = this.button.is_focused() ? this.button : this.handle;
    this.removal.open(a, cx);
    this.focus();
  }

  leave() {
    for (const step of [this.connect, this.folders, this.removal]) step.leave();
  }

  /** Leaves the step, to the row that it is about and to what opened it. @param {Context} cx */
  back(cx) {
    const { connect, folders, removal, cursor } = this, about = connect.tool ? connect.from : folders.way ? `/${folders.way}` : keyOf(removal.step.a);
    this.leave();
    cursor.find(about);
    this.logins.check(cx);
    (this.removes(cursor.row) ? this.opener : this.handle).focus();
    this.opener = this.handle;
    cx.notify();
  }

  /** @param {boolean} shown whether the step of the removal waits for it @param {Context} cx */
  removed(shown, cx) {
    if (!shown) return this.logins.check(cx);
    this.opener = this.handle; // a second Enter must not press a button
    this.back(cx);
  }

  /** The folder of the user is an account now. @param {string} id @param {Context} cx */
  added(id, cx) {
    this.back(cx);
    this.logins.added(id);
    this.cursor.find(id);
  }

  // ---- The rows --------------------------------------------------------------------

  /** Whether the row can open the step of a removal. @param {CursorRow | undefined} a @returns {a is Account} */
  removes(a) {
    return Boolean(a) && !("row" in a) && (removable(a) || a.status === "removing") && !this.removal.runs(a);
  }

  /** Does what an account needs: a login in a terminal, or the end of a removal. @param {Account} a @param {Context} cx */
  activate(a, cx) {
    if (this.removal.runs(a)) return;
    const action = actionOf(a, this.logins.of(a));
    if (action === "finish") this.openRemove(a, cx);
    else if (action) this.logIn(a);
  }

  /** Runs a row that is no account. @param {CursorRow} row @param {Context} cx */
  press(row, cx) {
    if (!("row" in row)) return;
    if (row.row === "connect") this.openConnect(row.tool);
    else if (row.row === "kept") this.cursor.fold(row.tool);
    else this.folders.open(row.row, cx);
  }

  /** A click on a row. @param {CursorRow} row @param {Context} cx */
  select(row, cx) {
    this.cursor.find(keyOf(row));
    this.handle.focus();
    this.press(row, cx);
    cx.notify();
  }

  /** @param {string} key @param {boolean} over @param {Context} cx */
  hover(key, over, cx) {
    if (!over && this.hovered !== key) return;
    this.hovered = over ? key : "";
    cx.notify();
  }

  // ---- The keys --------------------------------------------------------------------

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    this.used = true;
    // A button that has the keyboard takes its own Enter.
    const step = this.step(), pressed = !e.is_held && this.handle.is_focused();
    if (e.key === "escape") {
      if (step) this.back(cx);
      else this.dismiss();
    }
    else if (step instanceof Connect) return; // the field takes the keys, and its Enter submits
    else if (!(step ? step.key(e, pressed, cx) : this.listKey(e, pressed, cx))) return;
    cx.stop_propagation();
    cx.notify();
  }

  /** Whether the list used the key. @param {KeyEvent} e @param {boolean} pressed @param {Context} cx */
  listKey({ key, keystroke, is_held }, pressed, cx) {
    const { cursor } = this, { row } = cursor;
    if (keystroke === "ctrl-r") {
      if (!is_held) this.refresh(cx);
      return true;
    }
    if (!row) return false;
    if (key === "down" || key === "up") {
      cursor.move(key === "down" ? 1 : -1);
      this.handle.focus();
      return true;
    }
    if (!pressed || !["enter", "backspace", "delete"].includes(key)) return false;
    if (key !== "enter") {
      if (this.removes(row)) this.openRemove(row, cx);
    }
    else if ("row" in row) this.press(row, cx);
    else this.activate(row, cx);
    return true;
  }

  // ---- The dialog ------------------------------------------------------------------

  /** @param {Theme} t */
  draw(t) {
    const step = this.step();
    if (step instanceof Connect) return drawConnect(this, t);
    if (step instanceof Folders) return drawFolders(this, t);
    return step ? drawRemoval(this, t) : accountList(this, t);
  }

  render() {
    const t = /** @type {Theme} */ (theme()), size = overlaySize(this.openingSize);
    this.openingSize ??= size;
    const narrow = size.width < 390, short = size.height < 260;
    // The list can move the chosen row even when its place stays the same.
    if (this.step() || narrow !== this.narrow || short !== this.short) this.cursor.forget();
    [this.narrow, this.short] = [narrow, short];
    return dialogFrame("workbench-accounts", t, { tight: short || narrow }).track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx)).on_mouse_down("left", () => { this.used = true; }).children(this.draw(t));
  }
}
