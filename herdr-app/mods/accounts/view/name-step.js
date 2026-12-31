// The step that connects a new Claude Code or Codex account: its name, and why it cannot have that name. The name of a
// removed account connects it again.
import { InputState, h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { TOOLS, accountName, toolName } from "../../../shared/tools.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { SMALL } from "../../../shared/ui/look.js";
import { listedRow, nameError, newAccount } from "../login.js";
import { toolLogo } from "./logo.js";
import { ACTIONS, historyLine } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @typedef {import("../main.js").default} Accounts */

export class NameStep {
  /** The tool of the step, while it shows. @type {string | null} */
  tool = null;
  /** Why the typed name cannot connect. @type {string | null} */
  message = null;
  /** The account that has the typed name. @type {Account | null} */
  existing = null;
  /** Whether the field has the keyboard. */
  typing = true;

  /** Call in `init`: no native state can start during `render`. @param {Accounts} dialog */
  constructor(dialog) {
    this.dialog = dialog;
    // One input per tool, each with its own placeholder.
    /** @type {Record<string, InputState>} */
    this.inputs = {};
    for (const { tool, connect } of TOOLS.filter((one) => one.connect)) {
      const input = InputState.new({ placeholder: connect.placeholder });
      input.on("change", (_e, cx) => { this.clear(); cx.notify(); });
      input.on("submit", (_e, cx) => this.submit(cx));
      input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
      input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
      this.inputs[tool] = input;
    }
  }

  /** The message is about an earlier text. */
  clear() {
    this.message = this.existing = null;
  }

  /** @param {string} tool one that has names */
  open(tool) {
    this.tool = tool;
    this.inputs[tool].set_value("");
    this.clear();
  }

  close() {
    this.tool = null;
    this.clear();
  }

  /** Gives the keyboard to the field if the step shows. */
  focus() {
    for (const [tool, input] of Object.entries(this.inputs)) if (tool !== this.tool) input.blur();
    this.inputs[this.tool]?.focus();
  }

  /** The key of the row that the step came from, or of the account that has the typed name. */
  from() {
    return this.existing?.id ?? `${this.tool}/connect`;
  }

  /** The typed name, and the account that has it, if any. */
  typed() {
    const name = this.inputs[this.tool].value().trim();
    return { name, account: name ? listedRow(newAccount(this.tool, name), this.dialog.list ?? []) : null };
  }

  /** @param {Context} cx */
  submit(cx) {
    if (!this.tool || this.dialog.loading()) return;
    const { name, account } = this.typed();
    if (!name) return;
    this.message = nameError(name);
    if (!this.message && (!account || account.status === "removed")) {
      this.dialog.logIn(account ?? newAccount(this.tool, name));
      return;
    }
    if (!this.message) {
      this.existing = account;
      this.message = `${accountName(this.tool, account.id)} already exists. Press Esc to go to its row.`;
    }
    cx.notify();
  }

  /** @param {Theme} t */
  draw(t) {
    const { tool, message, dialog } = this, { name, account: known } = this.typed(), loading = dialog.loading();
    const { id } = newAccount(tool, name || TOOLS.find((one) => one.tool === tool).connect.placeholder), account = accountName(tool, id);
    const kept = known?.status === "removed" ? known : null, { text, about } = ACTIONS[kept ? "reconnect" : "login"];
    const help = message ?? (kept
      ? `${account} has kept history: ${historyLine({ email: kept.account, sessions: kept.sessions })}. Reconnect brings it back.`
      : `Shows as ${account}. Its ID for commands is ${id}.`);
    const field = textField({ id: "acc-name", input: this.inputs[tool], label: `Name of the new ${toolName(tool)} account`, typing: this.typing, wrong: Boolean(message), size: "dialog" }, t);
    const connect = textButton({ id: "acc-connect-login", text, about: about(account), kind: "primary", size: "dialog", off: !name, busy: loading, press: (cx) => this.submit(cx) }, t);
    return [
      dialogTitle(`Connect ${toolName(tool)} account`, () => dialog.close(), t, { back: (cx) => dialog.back(cx) }),
      v_flex().id("acc-step").flex_1().min_h(0).gap(12).overflow_y_scrollbar()
        .child(div().flex_none().line_height("18px").text_color(t.muted).child("Workbench sets up the account and opens a terminal. Log in there with your browser."))
        .child(h_flex().flex_none().gap(8).items_center().child(toolLogo(dialog.agents, tool, t)).child(field.flex_1().min_w(0)).child(connect))
        .child(div().flex_none().text_size(SMALL).line_height("16px").text_color(message ? t.blocked : t.muted)
          .role(message ? "alert" : "status").accessibility_label(help).child(help)),
    ];
  }
}
