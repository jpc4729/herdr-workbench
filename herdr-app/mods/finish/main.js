// The Commit dialog. The sidebar owns the Git snapshot and runs a confirmed action once.
// This dialog gets only display data and the command for that review.
import { View, div } from "gpui-kit";
import { checking, props, theme } from "herdr";
import { buttonRow, textButton } from "../../shared/ui/controls/button.js";
import { focusAgain } from "../../shared/ui/keyboard.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";
import { Form } from "./state/form.js";
import { drawForm } from "./view/form.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

const TITLE = "Commit changes";

export default class Finish extends View {
  moved = false; // the user went to another control

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.size = overlaySize();
    const form = this.form = new Form(props()), { command, expires } = form.review, { input } = form.message;
    if (checking() || !command) return;
    cx.timer.after(Math.max(0, expires - Date.now()), (cx) => cx.notify());
    input.focus();
    focusAgain(cx, () => { if (!this.moved && !form.typing) input.focus(); });
  }

  render() {
    const t = /** @type {Theme} */ (theme()), { form } = this, tight = overlaySize(this.size).height < 190;
    const root = dialogFrame("workbench-finish", t, { tight }).accessibility_label(TITLE)
      .on_key_down((e, cx) => {
        if (e.key === "tab") this.moved = true;
        if (e.key !== "escape") return;
        form.cancel();
        cx.stop_propagation();
      })
      .on_mouse_down("left", () => { this.moved = true; })
      .when(!tight, (el) => el.child(dialogTitle(TITLE, form.cancel, t)));
    if (!form.review.command && !checking()) return root.child(div().child("Select a branch in the Workbench layout."));
    const reply = form.reply(), { label, expired, request } = reply;
    return root.child(drawForm(form, reply, tight, t)).child(buttonRow(
      textButton({ id: "cancel", text: "Cancel", size: "dialog", press: form.cancel }, t),
      textButton({
        id: "confirm", text: label, kind: "primary", size: "dialog", off: !request && !expired, press: () => form.confirm(),
        about: expired ? "Reads the branch again and commits nothing" : "Also with ⌘↵ in the message",
      }, t),
    ));
  }
}
