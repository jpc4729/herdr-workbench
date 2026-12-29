// The form of the Connections panel that adds a server to an account.
import { Input, h_flex } from "gpui-base";
import { toolBrand } from "./brands.js";
import { accountName, addsInTerminal, scopes } from "./model.js";
import { buttons, caption, copying, note } from "./parts.js";
import { noAccounts } from "./table.js";

/** @import { Line } from "../../shared/lines.js" */
/** @import { Account, FormError } from "./model.js" */
/** @import { Theme } from "./parts.js" */
/** @import ConnectionsPanel from "./main.js" */
/** The values of the form, without those of its two fields. `filled` says that it comes from the page of a service. @typedef {{ account: string, scope: string, error: FormError, filled: boolean }} Form */

/** @param {ConnectionsPanel} panel @param {"name" | "address"} name @param {string} label @param {Form} form @param {Theme} t @returns {Line[]} */
function field(panel, name, label, { error }, t) {
  const id = `form-${name}`, input = panel.fields[name], wrong = error.field === name;
  return [caption(name === "name" ? "Name" : "Address or command", t), {
    stops: [{ id, press: () => input.focus() }],
    draw: (chosen) => h_flex().id(id).flex_none().h(28).mx(14).my(2).px(8).items_center().rounded(6).border_1().bg(t.background)
      .border_color(wrong ? t.blocked : chosen === id || panel.typing === name ? t.accent : t.muted)
      .child(Input.new(input).flex_1().h_full().text_size(12.5).text_color(t.foreground).accessibility_label(wrong ? `${label}. ${error.text}` : label)),
  }, ...wrong ? [note(`wrong-${name}`, error.text, t, { wrong: true })] : []];
}

/** @param {ConnectionsPanel} panel @param {Form} form @param {Account[]} accounts @param {Theme} t @returns {Line[]} */
export function adding(panel, form, accounts, t) {
  const account = accounts.find(({ id }) => id === form.account);
  if (!accounts.length) return noAccounts(t);
  // One read can miss the account. The form never takes another one, because Enter would add the server there.
  const tool = account?.tool ?? "", choices = account ? scopes(tool) : [], busy = panel.busy === "add", blocked = account ? account.error || account.add : "Choose an account.", failed = form.error.field ? "" : form.error.text;
  const help = [
    form.filled ? "The panel leaves out the parts that can have a key, so this can be incomplete." : "",
    addsInTerminal(tool, panel.fields.address.value().trim()) ? "Codex adds it in a terminal, because it can sign in at once."
      : "Do not put a key here. If the server needs one, add it to the file after this.",
  ].filter(Boolean).join(" ");
  return [
    caption("Account", t),
    buttons(accounts.map((item) => ({
      id: `to-${item.id}`, text: accountName(item), brand: toolBrand(item.tool), about: `Add it to ${accountName(item)}`, on: item.id === form.account,
      press: (cx) => {
        Object.assign(form, { account: item.id, scope: "user", error: { field: "", text: "" } });
        cx.notify();
      },
    })), t),
    ...field(panel, "name", "Name of the new server", form, t), ...field(panel, "address", "Address or command of the new server", form, t),
    ...choices.length > 1 ? [caption("Where it counts", t), buttons(choices.map(({ scope, text, about }) => ({
      id: `scope-${scope}`, text, about, on: scope === form.scope,
      press: (cx) => {
        form.scope = scope;
        cx.notify();
      },
    })), t)] : [],
    note("form-help", failed || blocked || help, t, { wrong: Boolean(failed || blocked) }), ...copying("form", failed, t),
    buttons([
      { id: "form-add", main: true, text: busy ? "Adding…" : "Add", about: account ? `Add the server to ${accountName(account)}` : "Choose an account first", off: Boolean(panel.busy || blocked), press: (cx) => panel.submit(cx) },
      { id: "form-cancel", text: "Cancel", about: "Add nothing (Esc)", press: (cx) => panel.back(cx) },
    ], t),
  ];
}
