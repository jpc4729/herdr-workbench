// The message at the bottom of the panel and the two buttons to commit.
import { Textarea, v_flex } from "gpui-base";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { fieldFrame } from "../../../shared/ui/controls/field.js";
import { recallKeys, recalling } from "../../../shared/ui/controls/message.js";
import { PAD, TEXT } from "../../../shared/ui/look.js";
import { COMMIT } from "../state/actions.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Actions } from "../state/actions.js" */
/** @import { Checkout } from "../state/checkout.js" */
/** @import { Keyboard } from "./keyboard.js" */
/** `block` says why no commit can run, and `dialog` whether the sidebar can open its dialog, which also pushes and gets the message. @typedef {{ enabled: boolean, block: string, staged: boolean, dialog: boolean }} FormState */

const FIELD = "WorkbenchCommit";
export const KEYS = recallKeys(FIELD);

/** @param {{ checkout: Checkout, actions: Actions, keyboard: Keyboard }} panel @param {FormState} state @param {Theme} t @returns {Element} */
export function commitForm({ checkout, actions, keyboard }, { enabled, block, staged, dialog }, t) {
  const { draft } = checkout, busy = checkout.doing === COMMIT;
  return v_flex().id("changes-form").flex_none().px(PAD).py(10).gap(8).border_t(1).border_color(t.border)
    .child(recalling(fieldFrame("commit-message", { typing: draft.typing }, t), draft.field, FIELD).w_full().min_h(32).px(10).py(6).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        draft.stopTyping();
        keyboard.take();
        cx.stop_propagation();
        cx.notify();
      })
      .child(Textarea.new(draft.input).accessibility_label("Commit message. Cmd+Enter commits, Up in the empty field brings earlier messages").w_full().text_size(TEXT).line_height("18px").text_color(t.foreground)))
    .child(buttonRow(
      ...dialog ? [keyboard.own(textButton({
        id: "changes-finish", text: "Commit changes…", about: "Review the files, then commit, push, or open a pull request from a new worktree", off: checkout.busy, press: (cx) => {
          keyboard.endPress();
          actions.askSidebar("finish", cx);
        },
      }, t))] : [],
      textButton({
        id: "commit", text: busy ? "Committing…" : staged ? "Commit staged" : "Commit all", kind: "primary", busy, off: !enabled, press: (cx) => actions.commitWhenLoaded(cx),
        about: block || (staged ? "Commit only the staged files (⌘↵)" : "Stage and commit all files (⌘↵)"),
      }, t),
    ));
}
