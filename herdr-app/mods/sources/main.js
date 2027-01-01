// The Rules & skills panel: which rules, skills, roles and plugins the shown session loads, and from which folder each one comes,
// with the verify recipe of the repository.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, home, nextCommand, theme, window } from "herdr";
import { tilde } from "../../shared/paths.js";
import { viewTabs } from "../../shared/ui/controls/tabs.js";
import { panelHeader } from "../../shared/ui/layout/panel.js";
import { Filter } from "../../shared/ui/lists/filter.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { PAD, TEXT } from "../../shared/ui/look.js";
import { Opening, panelShown } from "../../shared/window/layout/panels.js";
import { TABS } from "./model.js";
import { Recipe } from "./state/recipe.js";
import { recipePage } from "./view/recipe.js";
import { SessionSources } from "./state/sources.js";
import { sourceLines } from "./view/sources.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Target } from "./state/sources.js" */

const TICK = 500;

export default class SourcesPanel extends View {
  session = new SessionSources((cx) => this.follow(cx));
  recipe = new Recipe();

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.toolsHandle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "rules and skills", lines: this.lines, back: (cx) => this.focus(cx) });
    this.opening = new Opening("sources");
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.focus(cx);
        else if (this.recipe.input && command === this.recipe.discardCommand) this.closeRecipe(cx, true);
      }
    });
  }

  close() {
    return this.recipe.close();
  }

  /** @param {Context} cx */
  focus(cx) {
    (this.recipe.input ?? this.handle).focus();
    cx.notify();
  }

  /** @param {Context} cx */
  follow(cx) {
    if (window()?.visible === false || !panelShown("sources")) return;
    const target = this.session.target();
    this.recipe.follow(target.machine ? "" : target.folder, cx);
    this.session.follow(target, cx);
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.handle.focus(); // the button can go away, and GPUI would drop the keyboard
    this.session.forget();
    this.recipe.forget();
    this.follow(cx);
    cx.notify();
  }

  /** The edits stay for the next time, unless `discard`. @param {Context} cx @param {boolean} [discard] */
  closeRecipe(cx, discard) {
    if (this.recipe.shut(discard)) this.recipeClosed(cx);
    else cx.notify();
  }

  /** The shown folder can be another one since the edit started. @param {Context} cx */
  recipeClosed(cx) {
    this.follow(cx);
    this.focus(cx);
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    if (this.recipe.input) {
      if (event.key !== "escape") return; // the text has the keys
      this.closeRecipe(cx);
    } else {
      const focused = this.handle.is_focused(), used = this.filter.key(event, focused, cx);
      if (used === "text" || !used && !this.lines.key(event.key, focused, cx)) return;
    }
    cx.stop_propagation();
  }

  /** The list, with the tools above it. @param {Target} target @param {Theme} t @param {Context} cx @returns {Element[]} */
  list(target, t, cx) {
    const { session, recipe, filter } = this, { sources } = session.result, place = tilde(target.folder, home());
    const which = sources ? [target.pid ? target.name : "New session", sources.account || "no account", place].filter(Boolean).join(" · ") : place;
    const lines = sourceLines(session, target, recipe, filter, {
      again: (cx) => this.readAgain(cx),
      edit: (cx) => { recipe.edit(); cx.notify(); },
    }, t);
    return [
      div().id("sources-session").flex_none().px(PAD).pb(8).truncate().line_height("18px").text_color(t.muted).tooltip(which).child(which),
      div().flex_none().px(PAD - 3).pb(4).child(viewTabs({
        id: "sources-tools", label: "What each tool loads here", options: TABS, current: target.tool, handle: this.toolsHandle,
        choose: (tool, cx) => {
          session.choose(tool);
          this.follow(cx);
          cx.notify();
        },
      }, t)),
      ...filter.open ? [filter.field(t)] : [],
      this.lines.draw("sources-list", lines, !checking() && (filter.typing || this.handle.is_focused()), cx),
    ];
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { recipe } = this;
    this.opening.now(cx, (cx) => this.focus(cx));
    const root = v_flex().id("sources").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Rules & skills").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx));
    if (!recipe.input) return root.child(panelHeader("Rules & skills", t, { controls: [this.filter.button(t)] })).children(this.list(this.session.target(), t, cx));
    return root.child(panelHeader("Verify recipe", t, { back: { about: "Back to Rules & skills. Your edits stay", press: (cx) => this.closeRecipe(cx) } })).child(recipePage(recipe, (cx) => this.recipeClosed(cx), t));
  }
}
