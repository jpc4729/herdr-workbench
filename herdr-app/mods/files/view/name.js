// The dialog for the name of a new or renamed file.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { closeOverlay, home, props } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { dialogFrame, dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { targetOf } from "../model/paths.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Kind } from "../model/paths.js" */
/** @import { NameDialog } from "../state/name.js" */

/** @type {Record<Kind, { title: string, verb: string }>} */
const WORDS = {
  file: { title: "New file", verb: "Create" },
  folder: { title: "New folder", verb: "Create" },
  rename: { title: "Rename", verb: "Rename" },
};

/** @param {NameDialog} dialog @param {Theme} t */
export function nameDialog(dialog, t) {
  const { title, verb } = WORDS[dialog.kind], { error } = dialog;
  const close = () => { closeOverlay(props().overlay); };
  const path = tilde(targetOf(dialog.kind, dialog.file), home());
  return dialogFrame("file-name", t)
    .on_key_down((e, cx) => {
      if (e.key !== "escape") return;
      close();
      cx.stop_propagation();
    })
    .child(dialogTitle(title, close, t))
    .child(div().id("file-name-where").flex_none().truncate().text_ellipsis_middle().text_color(t.muted).tooltip(path).child(dialog.place ? `In ${dialog.place}` : path))
    .child(v_flex().flex_1().min_h(0).gap(6)
      .child(textField({ id: "file-name-field", input: dialog.input, label: `${title}: name`, typing: dialog.typing, wrong: Boolean(error), size: "dialog" }, t))
      .child(div().id("file-name-error").role("alert").accessibility_label(error).flex_1().min_h(0).overflow_y_scroll().line_height("18px").text_color(t.blocked).child(error)))
    .child(buttonRow(
      textButton({ id: "name-cancel", text: "Cancel", size: "dialog", press: close }, t),
      textButton({ id: "name-save", text: verb, kind: "primary", size: "dialog", busy: dialog.busy, press: (cx) => dialog.submit(cx) }, t),
    ));
}
