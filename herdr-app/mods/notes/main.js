// Notes is also the frame of the window: the Git button beside the tabs, the rail at the right edge with the commands of
// all panels, and the floating Stickies. Each of these three blocks has its own copy of this view.
import { View, div } from "gpui-kit";
import { props, theme } from "herdr";
import { location } from "../../shared/sessions/live/last-terminal.js";
import { Rail } from "./view/rail.js";
import { Float } from "./stickies/float.js";
import { Toolbar } from "./view/toolbar.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

export default class Notes extends View {
  /** @type {Rail | Toolbar | Float | null} */
  block = null;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const part = props()?.part;
    this.block = part === "rail" ? new Rail(cx) : part === "tools" ? new Toolbar() : part === "stickies" ? new Float() : null;
  }

  async close() {
    if (this.block && "close" in this.block) await this.block.close();
  }

  /** @param {Context} cx */
  render(cx) {
    location(); // remember the last terminal, also while the panels that follow it are hidden
    return this.block?.render(/** @type {Theme} */ (theme()), cx) ?? div();
  }
}
