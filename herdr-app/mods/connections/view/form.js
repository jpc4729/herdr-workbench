// The form of the Connections panel that adds a server to an account. It takes the place of the list.
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { radioRows } from "../../../shared/ui/controls/choice.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { addsInTerminal, cannot, formError, scopes, toolOf, who } from "../model.js";
import { copyCommand, noAccounts } from "./parts.js";
import { shownFolder } from "../data/reads.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Account, FormError } from "../model.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import ConnectionsPanel from "../main.js" */

/** @type {FormError} */
const RIGHT = { field: "", text: "" };

export class Form {
  open = false;
  account = "";
  scope = "user";
  /** Whether the fields come from the page of a service. */
  filled = false;
  wrong = RIGHT;
  /** Why the last try failed. @type {{ title: string, text: string } | null} */
  failed = null;
  /** The field that has the keyboard. @type {"" | "name" | "address"} */
  typing = "";

  /** Call in `init`: no native state can start during `render`. @param {ConnectionsPanel} panel */
  constructor(panel) {
    this.panel = panel;
    this.inputs = { name: this.input("name", "sentry"), address: this.input("address", "https://… or a command") };
  }

  /** @param {"name" | "address"} name @param {string} placeholder */
  input(name, placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => { this.changed(cx); });
    input.on("submit", (_e, cx) => { this.submit(cx); });
    input.on("focus", (_e, cx) => { this.typing = name; cx.notify(); });
    input.on("blur", (_e, cx) => { if (this.typing === name) this.typing = ""; cx.notify(); });
    return input;
  }

  release() {
    for (const input of Object.values(this.inputs)) input.release();
  }

  /** An error is about the values from before. @param {Context} cx */
  changed(cx) {
    this.wrong = RIGHT;
    this.failed = null;
    cx.notify();
  }

  /** @param {string} account or "" for the first one that can have another server @param {{ name: string, target: string } | null} filled @param {Context} cx */
  show(account, filled, cx) {
    const { accounts } = this.panel.reads, first = accounts.find(({ add, error }) => !add && !error) ?? accounts[0];
    Object.assign(this, { open: true, account: account || first?.id || "", scope: "user", filled: Boolean(filled) });
    this.inputs.name.set_value(filled?.name ?? "");
    this.inputs.address.set_value(filled?.target ?? "");
    this.changed(cx);
    cx.timer.after(0, () => this.focus());
  }

  close() {
    this.open = false;
    this.typing = "";
  }

  focus() {
    this.inputs[this.wrong.field || "name"].focus();
  }

  /** @param {Context} cx */
  submit(cx) {
    const { panel, scope } = this, { reads, changes } = panel, account = reads.accounts.find(({ id }) => id === this.account), { folder, machine } = shownFolder();
    if (!this.open || changes.busy || !account || account.error || account.add) return; // Enter in a field also comes here
    if (machine || folder !== reads.folder) return; // another terminal shows, so the form is not on screen
    const name = this.inputs.name.value().trim(), target = this.inputs.address.value().trim(), args = [account.id, folder, "add", name, scope, target];
    this.failed = null;
    this.wrong = formError(name, target);
    if (this.wrong.field) this.focus();
    else if (addsInTerminal(account.tool, target)) {
      changes.inTerminal(`Add · ${name}`, args);
      this.close();
      panel.focus(cx);
    }
    else {
      panel.handle.focus(); // the button goes off, and GPUI would drop the keyboard
      changes.start("add", cannot("add", name), args, cx);
    }
    cx.notify();
  }

  // ---- What it draws ---------------------------------------------------------------

  /** A label, its control and what is said about it. @param {string} label @param {Theme} t @param {Element[]} parts */
  part(label, t, ...parts) {
    return v_flex().flex_none().gap(4).child(div().text_size(SMALL).text_color(t.muted).font_semibold().child(label)).children(parts);
  }

  /** @param {"name" | "address"} name @param {string} label @param {string} said for a screen reader @param {string[]} help @param {Theme} t */
  field(name, label, said, help, t) {
    const { typing, wrong, inputs } = this, bad = wrong.field === name;
    return this.part(label, t, textField({ id: `form-${name}`, input: inputs[name], label: bad ? `${said}. ${wrong.text}` : said, typing: typing === name, wrong: bad }, t),
      ...bad ? [div().id(`wrong-${name}`).role("alert").text_color(t.blocked).child(wrong.text)] : help.map((text) => div().text_color(t.muted).child(text)));
  }

  /** @param {Account[]} accounts @param {Theme} t */
  draw(accounts, t) {
    const { panel, failed, scope } = this, account = accounts.find(({ id }) => id === this.account), tool = toolOf(this.account), places = account ? scopes(tool) : [], busy = panel.changes.busy === "add";
    const page = v_flex().id("connections-form").flex_1().min_h(0).overflow_y_scrollbar().px(PAD).pb(12).gap(14).line_height("18px");
    if (!accounts.length) return page.child(stateNote(noAccounts, t));
    // One read can miss the account. The form never takes another one, because Enter would add the server there.
    const blocked = account ? account.error || account.add : "Choose an account.";
    const help = [this.filled ? "The panel leaves out the parts that can have a key, so this can be incomplete." : "", "Do not put a key here. If the server needs one, add it to the file after this."].filter(Boolean);
    return page
      .child(this.part("Account", t, radioRows({
        id: "form-account", label: "Account", current: this.account, options: accounts.map(({ id, shown }) => ({ value: id, text: who(id), about: shown })),
        choose: (id, cx) => {
          Object.assign(this, { account: id, scope: "user" });
          this.changed(cx);
        },
      }, t), ...blocked ? [div().id("form-blocked").role("alert").text_color(t.blocked).child(blocked)] : []))
      .child(this.field("name", "Name", "Name of the new server", [], t))
      .child(this.field("address", "Address or command", "Address or command of the new server", help, t))
      .when(places.length > 1, (el) => el.child(this.part("Available in", t, radioRows({
        id: "form-scope", label: "Available in", lines: true, current: scope, options: places.map(({ scope, text, about }) => ({ value: scope, text, about })),
        choose: (scope, cx) => {
          this.scope = scope;
          this.changed(cx);
        },
      }, t))))
      .when(Boolean(failed), (el) => el.child(stateNote({ ...failed, kind: "failed", action: copyCommand("form", failed.text) }, t)))
      .when(addsInTerminal(tool, this.inputs.address.value().trim()), (el) => el.child(div().text_color(t.muted).child("Codex adds it in a terminal, because it can sign in at once.")))
      .child(buttonRow(
        textButton({ id: "form-cancel", text: "Cancel", about: "Adds nothing (Esc)", press: (cx) => panel.back(cx) }, t),
        textButton({ id: "form-add", text: busy ? "Adding…" : "Add", about: account ? `Adds the server to ${who(account.id)}` : "Choose an account first", kind: "primary", off: Boolean(panel.changes.busy || blocked), busy, press: (cx) => this.submit(cx) }, t),
      ));
  }
}
