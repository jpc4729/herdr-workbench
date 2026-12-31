// The Checks panel: what the agent of the shown session checked, what nobody checked, and how good the result is.
// The agent writes the report, and the session record proves it. report.js reads it. The panel only shows it:
// nothing here guesses, and nothing sends a prompt.
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, checking, home, nextCommand, run, settings, theme } from "herdr";
import { remember } from "../../shared/storage/saved-sets.js";
import { dataHome, tilde } from "../../shared/paths.js";
import { shownTerminal } from "../../shared/sessions/live/last-terminal.js";
import { SessionData } from "../../shared/sessions/session.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { TEXT } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/layout/panel.js";
import { stateLine, tryAgain } from "../../shared/ui/layout/state.js";
import { Opening, panelShown } from "../../shared/window/layout/panels.js";
import { Outputs } from "./outputs.js";
import { SavedReports, currentOf } from "./report.js";
import { reportLines, resultNote } from "./view/rows.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Shown } from "../../shared/sessions/session.js" */
/** @import { Check, Current } from "./report.js" */

export default class ChecksPanel extends View {
  /** In px, of the panel. */
  width = 360;
  /** The checks that the user opened or closed, by the session and their text, so that a newer report keeps them. @type {Map<string, boolean>} */
  folds = new Map();
  outputs = new Outputs(() => this.saved.shown());

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.session = new SessionData("checks");
    this.session.follow(cx);
    this.saved = new SavedReports(() => panelShown("checks"));
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.opening = new Opening("checks");
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  close() {
    this.saved.close();
    this.outputs.clear();
    this.handle.release();
    this.lines.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify(); // draw the chosen row
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key }, cx) {
    if (key === "escape") {
      const beside = shownTerminal();
      if (beside) run("pane.focus", { pane: beside.pane.pane });
    // A button that has the keyboard itself, as after a click, presses itself.
    } else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    cx.stop_propagation();
  }

  /** @param {{ width: number }} size in px of the window @param {Context} cx */
  measure(size, cx) {
    const width = Math.floor(size.width / (Number(settings().zoom) || 1));
    if (width === this.width) return;
    this.width = width;
    cx.notify();
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.handle.focus(); // the button can go away, and GPUI would drop the keyboard
    this.session.retry(cx);
  }

  /** @param {Current} current @param {Shown} shown @param {Theme} t @param {Context} cx */
  report(current, shown, t, cx) {
    const { work } = shown, owner = work?.status === "ok" && [work.session.tool, work.session.profile, work.session.id];
    const keyOf = (/** @type {Check} */ { text }) => JSON.stringify([owner, text]);
    const isOpen = (/** @type {Check} */ check) => this.folds.get(keyOf(check)) ?? check.failed;
    this.outputs.update(current, shown, isOpen, cx);
    return reportLines({
      current, width: this.width, isOpen,
      ready: (name) => this.outputs.ready(name),
      fold: (check, open, cx) => {
        remember(this.folds, keyOf(check), open);
        if (open && check.command) this.outputs.retry(check.command);
        this.outputs.update(current, shown, isOpen, cx);
        cx.notify();
      },
      outputOf: (command) => this.outputs.of(command),
    }, t);
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), shown = this.session.now(cx);
    const { current, why, again } = currentOf(this.saved.now(cx), shown, tilde(`${dataHome(appHome())}/data/checks`, home()));
    if (!current) this.outputs.clear();
    this.opening.now(cx, (cx) => this.focus(cx));
    const action = again ? tryAgain("Read the session again", (cx) => this.readAgain(cx)) : undefined;
    return v_flex().id("checks").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Checks").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx)).on_size_change((size, cx) => this.measure(size, cx))
      .child(panelHeader("Checks", t)).when(Boolean(current), (el) => el.child(resultNote(current, shown, t)))
      .child(this.lines.draw("checks-list", current ? this.report(current, shown, t, cx) : [stateLine({ ...why, action }, t)], !checking() && this.handle.is_focused(), cx));
  }
}
