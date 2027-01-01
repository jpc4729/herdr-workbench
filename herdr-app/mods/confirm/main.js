// Asks before something that can surprise or lose work, e.g. "Pull into main while 1 agent works there?". A clone of Herdr's
// confirm mod, under the Apache License 2.0 in LICENSE. shared/window/ask.js gives its props.
import { View, div } from "gpui-kit";
import { ScrollHandle, v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";
import { confirmView, confirmKey } from "./model.js";
import { letterColor } from "../../shared/git/checkout/letter-color.js";
import { buttonRow, textButton } from "../../shared/ui/controls/button.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { icon, spacesIcon } from "../../shared/ui/icon.js";
import { SMALL, font } from "../../shared/ui/look.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @typedef {ReturnType<typeof confirmView>["lines"][number]} Line */

const PAGE = 5; // lines, which the smallest window shows

export default class Confirm extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.openingSize = overlaySize();
    this.scroll = ScrollHandle.new();
    /** The line to which a key scrolled. @type {number} */
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  yes() {
    /** @type {{overlay: string, command: {name: string, args?: Record<string, unknown>}}} */
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, p.command.args ?? {});
  }

  no = () => { closeOverlay(props().overlay); };

  /** @param {Line} line @param {Theme} t */
  line({ text, as }, t) {
    const words = div().flex_1().min_w(0).line_height("18px").child(text); // all of it: two commands can differ only at the end
    const row = h_flex().flex_none().min_h(18).gap(8).items_center().text_color(t.foreground);
    if (!as) return row.child(words);
    if (as === "code") return row.child(words.font_family(font()).text_size(SMALL));
    if (as === "commit") return row.child(icon(spacesIcon("git-commit"), 14).text_color(t.muted)).child(words);
    return row.child(div().w(14).flex_none().text_center().text_color(letterColor(as)).child(as)).child(words);
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const { title, detail, lines, verb, destructive } = confirmView(props());
    const { width, height } = overlaySize(this.openingSize);
    const compact = height < 180 || width < 300;
    const heading = dialogTitle(title, this.no, t, { wraps: true });
    return dialogFrame("workbench-confirm", t, { tight: compact })
      .track_focus(this.handle)
      .accessibility_label(title)
      .on_key_down((e, cx) => {
        const key = confirmKey(e), last = lines.length + Number(compact), to = { up: this.at - 1, down: this.at + 1, pageup: this.at - PAGE, pagedown: this.at + PAGE, home: 0, end: last }[e.key];
        if (to !== undefined) { // a small window does not show all of it
          this.at = Math.max(0, Math.min(last, to));
          this.scroll.scroll_to_item(this.at);
          return cx.stop_propagation();
        }
        // A button with the keyboard takes Enter itself: Cancel must not confirm.
        if (!key || (key === "yes" && !this.handle.is_focused())) return;
        if (key === "yes") this.yes();
        if (key === "no") this.no();
        cx.stop_propagation();
      })
      .when(!compact, (el) => el.child(heading))
      .child(
        v_flex()
          .id("workbench-confirm-detail")
          .flex_1()
          .min_h(0)
          .gap(6)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .when(compact, (el) => el.child(heading))
          .child(div().flex_none().line_height("18px").text_color(t.muted).child(detail))
          .children(lines.map((line) => this.line(line, t))),
      )
      .child(buttonRow(
        textButton({ id: "no", text: "Cancel", size: "dialog", press: this.no }, t),
        textButton({ id: "yes", text: verb, kind: destructive ? "danger" : "primary", size: "dialog", press: () => this.yes() }, t),
      ));
  }
}
