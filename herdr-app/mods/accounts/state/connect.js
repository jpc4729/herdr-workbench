// The name of a new Claude Code or Codex account. The name of a removed account connects it again.
import { InputState } from "gpui-base";
import { TOOLS, accountName } from "../../../shared/tools.js";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { listedRow, nameError, newAccount } from "../model/logins.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { LoginTarget } from "../model/logins.js" */
/** @import { Accounts } from "./accounts.js" */

export class Connect {
  /** The tool of the step, while it shows. */
  tool = "";
  /** Why the typed name cannot connect. */
  message = "";
  /** The account that has the typed name. @type {Account | null} */
  existing = null;
  /** Whether the field has the keyboard. */
  typing = true;

  /** Call in `init`: no native state can start during `render`. @param {Accounts} accounts @param {(a: LoginTarget) => void} logIn */
  constructor(accounts, logIn) {
    this.accounts = accounts;
    this.logIn = logIn;
    /** One for each tool, with its own placeholder. @type {Record<string, InputState>} */
    this.inputs = Object.fromEntries(TOOLS.filter(({ connect }) => connect).map(({ tool, connect }) => [tool, this.input(connect.placeholder)]));
  }

  /** @param {string} placeholder */
  input(placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => { this.clear(); cx.notify(); });
    input.on("submit", (_e, cx) => this.submit(cx));
    followTyping(input, (typing) => { this.typing = typing; });
    return input;
  }

  /** The message is about an earlier text. */
  clear() {
    [this.message, this.existing] = ["", null];
  }

  /** @param {string} tool one that has names */
  open(tool) {
    this.tool = tool;
    this.inputs[tool].set_value("");
    this.clear();
  }

  leave() {
    this.tool = "";
  }

  focus() {
    this.inputs[this.tool].focus();
  }

  /** The key of the row that the step is about. */
  get from() {
    return this.existing?.id ?? `${this.tool}/connect`;
  }

  /** The typed name, and the account that has it. */
  typed() {
    const name = this.inputs[this.tool].value().trim();
    return { name, account: name ? listedRow(newAccount(this.tool, name), this.accounts.list ?? []) : null };
  }

  /** @param {Context} cx */
  submit(cx) {
    if (!this.tool || this.accounts.loading) return;
    const { name, account } = this.typed();
    if (!name) return;
    this.message = nameError(name) ?? "";
    if (!this.message && (!account || account.status === "removed")) return this.logIn(account ?? newAccount(this.tool, name));
    if (!this.message) [this.existing, this.message] = [account, `${accountName(this.tool, account.id)} already exists. Press Esc to go to its row.`];
    cx.notify();
  }
}
