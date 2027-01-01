// The values of the form that adds a server to an account, and its two fields.
import { InputState } from "gpui-base";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { RIGHT, addsInTerminal, cannot, formError } from "../model/server.js";

/** @import { Context } from "gpui-kit" */
/** @import { Failure } from "../model/server.js" */
/** @import { Changes } from "./changes.js" */
/** @import { Reads } from "./reads.js" */
/** `sent`: the button goes off, and GPUI would drop the keyboard. `left`: the form closed by itself. @typedef {{ sent: () => void, left: (cx: Context) => void }} Panel */

export class Form {
  open = false;
  account = "";
  scope = "user";
  /** Whether the fields come from the page of a service. */
  filled = false;
  wrong = RIGHT;
  /** Why the last try failed. @type {{ title: string, error: Failure } | null} */
  failed = null;
  /** The field that has the keyboard. @type {"" | "name" | "address"} */
  typing = "";

  /** Call in `init`: no native state can start during `render`. @param {Reads} reads @param {Changes} changes @param {Panel} panel */
  constructor(reads, changes, panel) {
    this.reads = reads;
    this.changes = changes;
    this.panel = panel;
    this.inputs = { name: this.input("name", "sentry"), address: this.input("address", "https://… or a command") };
  }

  /** @param {"name" | "address"} name @param {string} placeholder */
  input(name, placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => { this.changed(cx); });
    input.on("submit", (_e, cx) => { this.submit(cx); });
    followTyping(input, (typing) => {
      if (typing) this.typing = name;
      else if (this.typing === name) this.typing = "";
    });
    return input;
  }

  /** An error is about the values from before. @param {Context} cx */
  changed(cx) {
    this.wrong = RIGHT;
    this.failed = null;
    cx.notify();
  }

  /** @param {string} account or "" for the first one that can have another server @param {{ name: string, target: string } | null} filled @param {Context} cx */
  show(account, filled, cx) {
    const { accounts } = this.reads, first = accounts.find(({ add, error }) => !add && !error) ?? accounts[0];
    this.open = true;
    this.filled = Boolean(filled);
    this.inputs.name.set_value(filled?.name ?? "");
    this.inputs.address.set_value(filled?.target ?? "");
    this.choose(account || first?.id || "", "user", cx);
    cx.timer.after(0, () => this.focus());
  }

  /** @param {string} account @param {string} scope @param {Context} cx */
  choose(account, scope, cx) {
    this.account = account;
    this.scope = scope;
    this.changed(cx);
  }

  hide() {
    this.open = false;
    this.typing = "";
  }

  /** The server is there, or why it is not. @param {Form["failed"]} failed */
  added(failed) {
    this.failed = failed;
    if (!failed) this.hide(); // also if the panel is hidden, or a second Add would say that the server exists
  }

  focus() {
    this.inputs[this.wrong.field || "name"].focus();
  }

  /** @param {Context} cx */
  submit(cx) {
    const { reads, changes, scope } = this, account = reads.accounts.find(({ id }) => id === this.account);
    if (!this.open || changes.busy || !account || account.error || account.add) return; // Enter in a field also comes here
    if (!reads.here) return; // another terminal shows, so the form is not on screen
    const name = this.inputs.name.value().trim(), target = this.inputs.address.value().trim(), args = [account.id, reads.folder, "add", name, scope, target];
    this.failed = null;
    this.wrong = formError(name, target);
    if (this.wrong.field) this.focus();
    else if (addsInTerminal(account.tool, target)) {
      changes.inTerminal(`Add · ${name}`, args);
      this.hide();
      this.panel.left(cx);
    } else {
      this.panel.sent();
      changes.start("add", cannot("add", name), args, cx);
    }
    cx.notify();
  }
}
