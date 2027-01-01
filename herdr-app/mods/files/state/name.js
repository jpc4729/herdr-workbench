// The dialog that asks for the name of a new or renamed file. It does the work
// itself, so that a name that is taken can be corrected here.
import { InputState } from "gpui-base";
import { closeOverlay, props, run } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { outlive } from "../../../shared/window/outlive.js";
import { baseName } from "../../../shared/paths.js";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { make } from "../data/files.js";
import { badName } from "../model/paths.js";

/** @import { Context } from "gpui-kit" */
/** @import { File, Kind } from "../model/paths.js" */
/** `place`: the folder below its project, as “shop-api/src”, or "" outside all of them. @typedef {{ ask: Kind, file: File, place: string }} Asked */
/** What the dialog did. @typedef {{ kind: Kind, file: File, to: string }} Made */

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
    followTyping(this.input, (typing) => { this.typing = typing; });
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
        const to = await outlive(cx, () => make(this.kind, this.file, name));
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
}
