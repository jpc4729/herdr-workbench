// The dialog that asks for the name of a new or renamed file. It does the work
// itself, so that a name that is taken can be corrected here.
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { closeOverlay, home, openOverlay, props, run, theme } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { tilde } from "../../../shared/paths.js";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { dialogFrame, dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { popupSize } from "../../../shared/ui/layout/popup.js";
import { baseName } from "../../../shared/window/files/open.js";
import { badName, make, targetOf } from "../work.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { File } from "./menu.js" */
/** @import { Kind } from "../work.js" */
/** `place`: the folder below its project, as “shop-api/src”, or "" outside all of them. @typedef {{ ask: Kind, file: File, place: string }} Asked */
/** What the dialog did. @typedef {{ kind: Kind, file: File, to: string }} Made */

/** @type {Record<Kind, { title: string, verb: string }>} */
const WORDS = {
  file: { title: "New file", verb: "Create" },
  folder: { title: "New folder", verb: "Create" },
  rename: { title: "Rename", verb: "Rename" },
};

/** With room for an error of two lines below the field. @param {Asked} props */
export const openName = (props) => openOverlay({ mod: "workbench-files", kind: "dialog", ...popupSize(420, 222), props });

export class NameDialog {
  busy = false;
  error = "";
  typing = true;

  constructor() {
    const { ask, file, place } = /** @type {Asked} */ (props()), old = ask === "rename" ? baseName(file.path) : "", dot = old.lastIndexOf(".");
    this.kind = ask;
    this.file = file;
    this.place = place;
    this.input = InputState.new({ value: old, placeholder: "Name" });
    this.input.set_value(old);
    // As in VS Code, typing keeps the ending.
    this.input.set_selected_range({ start: 0, end: dot > 0 && !file.dir ? dot : old.length });
    this.input.on("change", (_e, cx) => {
      // The last part can be on its way to a name, such as the “.” of “.env”.
      this.error = badName(this.input.value().trim().replace(/(^|\/)\.{0,2}$/, "") || "a", ask);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.input.focus();
  }

  /** @param {Context} cx */
  submit(cx) {
    const name = this.input.value().trim();
    if (this.busy || !name) return;
    this.error = badName(name, this.kind);
    if (this.error) return cx.notify();
    this.busy = true;
    cx.notify();
    const { overlay } = props();
    cx.spawn(async (cx) => {
      try {
        const to = await make(this.kind, this.file, name);
        closeOverlay(overlay);
        /** @type {Made} */
        const made = { kind: this.kind, file: this.file, to };
        run(`workbench-files.made:${JSON.stringify(made)}`);
      } catch (e) {
        this.busy = false;
        this.error = errorMessage(e);
        cx.notify();
      }
    });
  }

  render() {
    const t = /** @type {Theme} */ (theme()), { title, verb } = WORDS[this.kind], { error } = this;
    const close = () => { closeOverlay(props().overlay); };
    const path = tilde(targetOf(this.kind, this.file), home());
    return dialogFrame("file-name", t)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        close();
        cx.stop_propagation();
      })
      .child(dialogTitle(title, close, t))
      .child(div().id("file-name-where").flex_none().truncate().text_ellipsis_middle().text_color(t.muted).tooltip(path).child(this.place ? `In ${this.place}` : path))
      .child(v_flex().flex_1().min_h(0).gap(6)
        .child(textField({ id: "file-name-field", input: this.input, label: `${title}: name`, typing: this.typing, wrong: Boolean(error), size: "dialog" }, t))
        .child(div().id("file-name-error").role("alert").accessibility_label(error).flex_1().min_h(0).overflow_y_scroll().line_height("18px").text_color(t.blocked).child(error)))
      .child(buttonRow(
        textButton({ id: "name-cancel", text: "Cancel", size: "dialog", press: close }, t),
        textButton({ id: "name-save", text: verb, kind: "primary", size: "dialog", busy: this.busy, press: (cx) => this.submit(cx) }, t),
      ));
  }
}
