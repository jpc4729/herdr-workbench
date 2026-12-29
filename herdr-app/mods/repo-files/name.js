// The dialog that asks for the name of a new or renamed file. It does the work
// itself, so that a name that is taken can be corrected here.
import { div } from "gpui-kit";
import { Button, Input, InputState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, theme } from "herdr";
import { baseName, errorMessage } from "../../shared/open.js";
import { popupSize } from "../../shared/popup.js";
import { folderOf } from "./menu.js";
import { badName, make } from "./work.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { File } from "./menu.js" */
/** @import { Kind } from "./work.js" */
/** What the dialog did. @typedef {{ kind: Kind, file: File, to: string }} Made */

/** @type {Record<Kind, { title: string, verb: string }>} */
const WORDS = {
  file: { title: "New file", verb: "Create" },
  folder: { title: "New folder", verb: "Create" },
  rename: { title: "Rename", verb: "Rename" },
};

/** @param {Kind} kind @param {File} file */
export const askName = (kind, file) => openOverlay({ mod: "workbench-files", kind: "dialog", ...popupSize(420, 190), props: { ask: kind, file } });

export class NameDialog {
  busy = false;
  error = "";

  constructor() {
    /** @type {{ ask: Kind, file: File }} */
    const { ask, file } = props(), old = ask === "rename" ? baseName(file.path) : "", dot = old.lastIndexOf(".");
    this.kind = ask;
    this.file = file;
    this.input = InputState.new({ value: old, placeholder: "Name" });
    this.input.set_value(old);
    // As in VS Code, typing keeps the ending.
    this.input.set_selected_range({ start: 0, end: dot > 0 && !file.dir ? dot : old.length });
    this.input.on("change", (_e, cx) => { this.error = badName(this.input.value().trim() || "a", ask); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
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
    const t = /** @type {Record<string, Color>} */ (theme()), { title, verb } = WORDS[this.kind];
    const close = () => { closeOverlay(props().overlay); };
    const where = this.kind === "rename" ? this.file.path : folderOf(this.file);
    /** @param {string} id @param {string} text @param {boolean} primary @param {(cx: Context) => void} press */
    const button = (id, text, primary, press) => Button.new(id).flex().h(32).px(14).items_center().rounded(8).border_1().border_color(primary ? t.solid : t.input)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).cursor_pointer().hover((s) => s.opacity(0.88)).focus((s) => s.border_color(t.accent))
      .accessibility_label(text).on_click((_e, cx) => press(cx)).child(text);
    return v_flex().id("file-name").size_full().min_h(0).p(18).gap(10).bg(t.popover).text_size(12.5).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        close();
        cx.stop_propagation();
      })
      .child(h_flex().flex_none().items_center().child(div().flex_1().text_size(15).font_semibold().child(title)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().id("file-name-where").flex_none().truncate().text_color(t.muted).tooltip(where).child(where))
      .child(Input.new(this.input).w_full().h(34).px(10).rounded(8).border_1().border_color(this.error ? t.blocked : t.accent).bg(t.background).text_color(t.foreground).accessibility_label(`${title}: name`))
      .child(h_flex().flex_1().min_h(0).gap(8).items_center()
        .child(div().id("file-name-error").role("status").flex_1().min_w(0).truncate().text_size(12).text_color(t.blocked).tooltip(this.error).child(this.error))
        .child(button("name-cancel", "Cancel", false, close))
        .child(button("name-save", verb, true, (cx) => this.submit(cx))));
  }
}
