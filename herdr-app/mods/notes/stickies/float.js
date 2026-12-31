// The floating block with the Stickies. The same cards show everywhere, and each window has its own copy of this.
import { div } from "gpui-kit";
import { notify, setShared, shared, window as appWindow } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { shownPlace } from "../view/place.js";
import { drawStickies, rowsIn } from "./draw.js";
import { Resize } from "./resize.js";
import { ROWS, Stickies } from "./stickies.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Card } from "./stickies.js" */

const SHOWN = "workbench-notes.stickies";
const NEW_STICKY = "workbench-notes.new-sticky"; // when the palette asked for one
const FRESH = 5000; // an older request is from before a restart
const BEHIND = 200;

export const stickiesShown = () => shared(SHOWN) === true;
export const toggleStickies = () => setShared(SHOWN, !stickiesShown());
export function newSticky() {
  setShared(NEW_STICKY, Date.now());
  setShared(SHOWN, true);
}

export class Float {
  stack = new Stickies();
  resize = new Resize();
  /** The tab whose Stickies are on screen. */
  place = "";
  /** The last request for a new sticky that this copy saw. @type {unknown} */
  asked = undefined;
  /** @type {Card | null} */
  over = null;

  async close() {
    const { stack } = this;
    stack.hide();
    if (!stack.pending.size) return;
    const failures = stack.retryPending();
    try {
      await stack.flushes.finish();
    } catch (e) {
      failures.push(errorMessage(e));
    }
    if (failures.length) {
      const body = failures.join("\n");
      notify({ level: "error", title: "Cannot save all stickies", body });
      throw Error(body);
    }
  }

  /** Each tab change reads the cards again, because another window can have changed them. @param {Theme} t @param {Context} cx */
  render(t, cx) {
    const { stack } = this;
    if (!stickiesShown()) {
      if (this.place) stack.hide();
      this.place = "";
      this.resize.drag = null;
      return div();
    }
    const place = shownPlace(), asked = shared(NEW_STICKY);
    const adds = Boolean(asked) && asked !== this.asked && Date.now() - Number(asked) < FRESH;
    this.asked = asked;
    if (this.place !== place || adds) {
      this.place = place;
      cx.spawn(async (cx) => {
        // The window in front takes a request first, and the others then find none.
        await cx.sleep(adds && appWindow()?.active === false ? BEHIND : 0);
        if (this.place !== place) return;
        stack.show();
        if (adds && stack.open && shared(NEW_STICKY) === asked) {
          setShared(NEW_STICKY, null);
          stack.add(cx);
        }
        cx.notify();
      });
    }
    if (!stack.open && !stack.error) return div();
    const size = this.resize.size(), rows = size.fixed ? rowsIn(size.height) : ROWS;
    if (rows !== stack.rows) cx.spawn(async (cx) => {
      await cx.sleep(0); // a text field cannot change while the view draws
      stack.setRows(rows);
      cx.notify();
    });
    return this.resize.around(drawStickies(stack, { ...size, over: this.over, point: (card, cx) => { this.over = card; cx.notify(); }, hide: toggleStickies }, t), size.width, t);
  }
}
