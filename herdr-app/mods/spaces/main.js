// The sidebar of Spaces and Sessions. The layout shows this mod in four parts: the list, the title row above it, the bar at
// the left edge and the foot of the bar. state/host.js has what the bar and the list share.
import { View } from "gpui-kit";
import { checking, nextCommand, props, theme } from "herdr";
import { Bar, Foot } from "./bar/view/bar.js";
import { List } from "./list/view/list.js";
import { titleRow } from "./list/view/title.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

export default class Spaces extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { part } = props() ?? {};
    /** Null for the title row, which keeps nothing. */
    this.part = part === "top" ? null : part === "bar" ? new Bar(cx) : part === "foot" ? new Foot(cx) : new List(cx);
    if (!this.part || checking()) return;
    cx.spawn(async (cx) => {
      for (;;) this.part.command(await nextCommand(), cx);
    });
  }

  /** The foot shares nothing with the other parts. */
  close() {
    if (this.part && "close" in this.part) this.part.close();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    return this.part ? this.part.render(cx, t) : titleRow(t);
  }
}
