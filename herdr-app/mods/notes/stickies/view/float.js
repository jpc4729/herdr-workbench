// The floating block with the Stickies. The same cards show everywhere, and each window has its own copy of this.
import { div } from "gpui-kit";
import { Resize } from "../state/resize.js";
import { Place, toggleStickies } from "../state/shown.js";
import { ROWS, Stickies } from "../state/stickies.js";
import { drawStickies, rowsIn } from "./stickies.js";
import { resizable } from "./resize.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */

export class Float {
  stack = new Stickies();
  place = new Place(this.stack);
  resize = new Resize();

  close() {
    return this.stack.close();
  }

  /** @param {Theme} t @param {Context} cx */
  render(t, cx) {
    const { stack, resize } = this;
    this.place.follow(cx);
    if (!stack.open && !stack.error) {
      resize.cancel();
      return div();
    }
    const size = resize.size();
    stack.setRows(size.fixed ? rowsIn(size.height) : ROWS, cx);
    return resizable(resize, drawStickies(stack, { ...size, hide: toggleStickies }, t), size.width, t);
  }
}
