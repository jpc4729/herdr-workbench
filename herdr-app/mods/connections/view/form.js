// The form of the Connections panel that adds a server to an account. It takes the place of the list.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { radioRows } from "../../../shared/ui/controls/choice.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { nameOf, toolOf } from "../../../shared/tools.js";
import { addsInTerminal, scopes } from "../model/server.js";
import { copyCommand, noAccounts } from "./parts.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Form } from "../state/form.js" */
/** @import { Panel } from "./parts.js" */

/** A label, its control and what is said about it. @param {string} label @param {Theme} t @param {Element[]} parts */
const part = (label, t, ...parts) => v_flex().flex_none().gap(4).child(div().text_size(SMALL).text_color(t.muted).font_semibold().child(label)).children(parts);

/** @param {Form} form @param {"name" | "address"} name @param {string} label @param {string} said for a screen reader @param {string[]} help @param {Theme} t */
function field({ typing, wrong, inputs }, name, label, said, help, t) {
  const bad = wrong.field === name;
  return part(label, t, textField({ id: `form-${name}`, input: inputs[name], label: bad ? `${said}. ${wrong.text}` : said, typing: typing === name, wrong: bad }, t),
    ...bad ? [div().id(`wrong-${name}`).role("alert").text_color(t.blocked).child(wrong.text)] : help.map((text) => div().text_color(t.muted).child(text)));
}

/** @param {Panel} panel @param {Theme} t */
export function drawForm(panel, t) {
  const { form, changes, reads: { accounts } } = panel, { failed, scope } = form, account = accounts.find(({ id }) => id === form.account), tool = toolOf(form.account), places = account ? scopes(tool) : [];
  const page = v_flex().id("connections-form").flex_1().min_h(0).overflow_y_scrollbar().px(PAD).pb(12).gap(14).line_height("18px");
  /** @param {string} text @param {string} about */
  const close = (text, about) => textButton({ id: "form-cancel", text, about, press: (cx) => panel.back(cx) }, t);
  if (changes.busy === "add") {
    const [name, target] = [form.inputs.name, form.inputs.address].map((input) => input.value().trim());
    return page.child(stateNote({ title: `Adding ${name}…`, text: `${target}, to ${nameOf(form.account)}`, kind: "loading" }, t)).child(buttonRow(close("Close", "Adding continues (Esc)")));
  }
  if (!accounts.length) return page.child(stateNote(noAccounts, t));
  // One read can miss the account. The form never takes another one, because Enter would add the server there.
  const blocked = account ? account.error || account.add : "Choose an account.";
  const help = [form.filled ? "The panel leaves out the parts that can have a key, so this can be incomplete." : "", "Do not put a key here. If the server needs one, add it to the file after this."].filter(Boolean);
  return page
    .child(part("Account", t, radioRows({
      id: "form-account", label: "Account", current: form.account, options: accounts.map(({ id, shown }) => ({ value: id, text: nameOf(id), about: shown })),
      choose: (id, cx) => form.choose(id, "user", cx),
    }, t), ...blocked ? [div().id("form-blocked").role("alert").text_color(t.blocked).child(blocked)] : []))
    .child(field(form, "name", "Name", "Name of the new server", [], t))
    .child(field(form, "address", "Address or command", "Address or command of the new server", help, t))
    .when(places.length > 1, (el) => el.child(part("Available in", t, radioRows({
      id: "form-scope", label: "Available in", lines: true, current: scope, options: places.map(({ scope, text, about }) => ({ value: scope, text, about })),
      choose: (scope, cx) => form.choose(form.account, scope, cx),
    }, t))))
    .when(Boolean(failed), (el) => el.child(stateNote({ title: failed.title, text: failed.error.message, kind: "failed", action: copyCommand("form", failed.error) }, t)))
    .when(addsInTerminal(tool, form.inputs.address.value().trim()), (el) => el.child(div().text_color(t.muted).child("Codex adds it in a terminal, because it can sign in at once.")))
    .child(buttonRow(
      close("Cancel", "Adds nothing (Esc)"),
      textButton({ id: "form-add", text: "Add", about: account ? `Adds the server to ${nameOf(account.id)}` : "Choose an account first", kind: "primary", off: Boolean(changes.busy || blocked), press: (cx) => form.submit(cx) }, t),
    ));
}
