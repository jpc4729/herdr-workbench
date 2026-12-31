// What the new prompt and the threads share: a field that sends, the chip that says what a run reads, and why nothing was sent.
import { div } from "gpui-kit";
import { Textarea, h_flex } from "gpui-base";
import { iconButton, linkButton } from "../../../shared/ui/controls/button.js";
import { fieldFrame } from "../../../shared/ui/controls/field.js";
import { ICON, chromeIcon, icon } from "../../../shared/ui/icon.js";
import { SMALL, TEXT } from "../../../shared/ui/look.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { MessageField } from "../../../shared/ui/controls/message.js" */
/** @import { Repo, Session } from "../../../shared/sharpen/model.js" */
/** @import { Reads } from "../../../shared/sharpen/source.js" */
/** @import { Fields } from "../fields.js" */
/** `label` is for a screen reader, and `about` is the name of the button. @typedef {{ id: string, field: MessageField, label: string, about: string, chosen?: boolean }} Box */
/** `full` says all that Enter sends. `left` is the session that the user left out, and `leave` does that or takes it back. @typedef {{ full: string, left: Session | null, leave: (alone: boolean, cx: Context) => void }} Use */

/** The height of a control below a field, in px. */
export const CONTROL = 26;

/** The name in a row or a chip, with no owner. @param {Repo | null | undefined} repo */
export const shortRepo = (repo) => repo?.name.split("/").at(-1) ?? "";

/** @param {Box} box @param {Fields} fields @param {Theme} t */
export function sendField({ id, field, label, about, chosen = false }, fields, t) {
  const ready = fields.canSend(field), send = iconButton({
    id: `${id}-send`, icon: ICON.send, about, size: 24, glyph: 14, off: !ready,
    press: (cx) => {
      field.input.focus();
      field.send(field.input.value(), cx);
    },
  }, t).when(ready, (el) => el.text_color(t.accent));
  return fieldFrame(id, { typing: chosen || fields.typing === field }, t).flex_none().items_end()
    .child(div().flex_1().min_w(0).pl(10).py(6).child(Textarea.new(field.input).accessibility_label(label).w_full().text_size(TEXT).line_height("20px").text_color(t.foreground)))
    .child(div().flex_none().p(3).child(send));
}

/** @param {string} id @param {Reads} reads @param {Use} use @param {Theme} t */
export function sourceChip(id, { session, repo }, { full, left, leave }, t) {
  const [glyph, name] = session ? [ICON.terminal, session.name] : repo ? [chromeIcon("folder"), shortRepo(repo)] : [chromeIcon("file-text"), "Only your text"];
  return h_flex().min_w(0).gap(6).items_center().text_size(SMALL)
    .child(h_flex().id(id).role("status").accessibility_label(full).tooltip(full).min_w(0).h(CONTROL).pl(8).pr(session ? 0 : 8).gap(6).items_center().rounded(4).border_1().border_color(t.border).text_color(t.muted)
      .child(icon(glyph)).child(div().min_w(0).truncate().child(name))
      .when(Boolean(session), (el) => el.child(iconButton({ id: `${id}-leave`, icon: ICON.close, about: "Leave out the session", size: 24, glyph: 11, press: (cx) => leave(true, cx) }, t))))
    .when(!session && Boolean(left), (el) => el.child(linkButton({ id: `${id}-use`, text: "Use the session", about: `Use the session “${left?.name}”`, press: (cx) => leave(false, cx) }, t).h(24)));
}

/** @param {string} text @param {Theme} t */
export const problemNote = (text, t) => div().id("sharpen-problem").role("alert").text_color(t.blocked).child(text);
