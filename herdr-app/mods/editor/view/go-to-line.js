// The small field over the text that asks for a line.
import { div } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { textField } from "../../../shared/ui/controls/field.js";
import { surface } from "../../../shared/ui/layout/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @typedef {(line: number, column: number, cx: Context) => void} GoTo */

export class GoToLine {
  /** While it is open. @type {InputState | null} */
  input = null;
  wrong = false;

  /** @param {GoTo} goTo */
  constructor(goTo) {
    this.goTo = goTo;
  }

  /** @param {Context} cx */
  open(cx) {
    if (this.input) return this.input.focus();
    const input = this.input = InputState.new({ placeholder: "Line, or line:column" });
    this.wrong = false;
    input.on("change", (_e, cx) => {
      if (this.input !== input || !this.wrong) return;
      this.wrong = false;
      cx.notify();
    });
    input.on("submit", (_e, cx) => {
      if (this.input !== input) return;
      const [, line, column = "1"] = /^\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$/.exec(input.value()) ?? [];
      this.wrong = !line;
      if (!line) return cx.notify();
      this.close(cx);
      this.goTo(Number(line), Number(column), cx);
    });
    input.on("blur", (_e, cx) => { if (this.input === input) this.close(cx); });
    input.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  close(cx) {
    const { input } = this;
    if (!input) return;
    this.input = null;
    cx.spawn(async () => { input.release(); }); // not inside its own event
    cx.notify();
  }

  release() {
    this.input?.release();
    this.input = null;
  }

  /** @param {Theme} t */
  render(t) {
    const { input, wrong } = this;
    return h_flex().absolute().top(8).left(0).right(0).justify_center().child(surface(v_flex(), t).id("go-to-line").w(240).p(6).gap(6)
      .child(textField({ id: "go-to-line-field", input, label: "Go to line, or line:column", typing: true, wrong }, t))
      .when(wrong, (el) => el.child(div().role("alert").px(2).line_height("18px").text_color(t.blocked).child("Type a line, such as 12 or 12:5."))));
  }
}
