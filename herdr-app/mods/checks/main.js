// The Checks panel: what the agent of the shown session checked, what nobody checked, and how good the result is.
// The agent writes the report, and the session record proves it. The panel only shows it:
// nothing here guesses, and nothing sends a prompt.
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, theme } from "herdr";
import { focusTerminal } from "../../shared/window/last-terminal.js";
import { SessionData } from "../../shared/sessions/session.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { TEXT, zoom } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/layout/panel.js";
import { stateLine, tryAgain } from "../../shared/ui/layout/state.js";
import { Opening } from "../../shared/window/layout/panels.js";
import { changedText, provedAt } from "./model/words.js";
import { ShownReport } from "./state/report.js";
import { reportLines, resultNote } from "./view/report.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

export default class ChecksPanel extends View {
  /** In px, of the panel. */
  width = 360;
  report = new ShownReport();

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const since = () => this.report.current ? provedAt(this.report.current) : 0;
    this.session = new SessionData("checks", { since, look: (shown) => this.report.current && changedText(shown, since()) });
    this.session.follow(cx);
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.opening = new Opening("checks");
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify(); // draw the chosen row
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key }, cx) {
    if (key === "escape") focusTerminal();
    // A button that has the keyboard itself, as after a click, presses itself.
    else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    cx.stop_propagation();
  }

  /** @param {{ width: number }} size in px of the window @param {Context} cx */
  measure(size, cx) {
    const width = Math.floor(size.width / zoom());
    if (width === this.width) return;
    this.width = width;
    cx.notify();
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.focus(cx); // the button can go away, and GPUI would drop the keyboard
    this.session.retry(cx);
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), shown = this.session.now(cx);
    const why = this.report.now(shown, cx), { current } = this.report;
    this.opening.now(cx, (cx) => this.focus(cx));
    const action = why?.again ? tryAgain("Read the session again", (cx) => this.readAgain(cx)) : undefined;
    return v_flex().id("checks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Checks").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx)).on_size_change((size, cx) => this.measure(size, cx))
      .child(panelHeader("Checks", t)).when(Boolean(current), (el) => el.child(resultNote(current, shown, t)))
      .child(this.lines.draw("checks-list", why ? [stateLine({ ...why, action }, t)] : reportLines(this.report, this.width, t), !checking() && this.handle.is_focused(), cx));
  }
}
