// The small field over the text that asks for a line.
import { InputState } from "gpui-base";

/** @import { Context } from "gpui-kit" */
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
}
