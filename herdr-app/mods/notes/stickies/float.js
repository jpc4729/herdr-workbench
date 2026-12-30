// The floating block with the Stickies. The same cards show everywhere, and each window has its own copy of this.
import { div } from "gpui-kit";
import { layout, notify, setShared, settings, shared, window as appWindow } from "herdr";
import { findNode } from "../../../shared/window/layout.js";
import { errorMessage } from "../../../shared/window/open.js";
import { barWidth } from "../../../shared/window/sidebar.js";
import { shownPlace, shownWidth } from "../place.js";
import { drawStickies } from "./draw.js";
import { Stickies } from "./stickies.js";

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

/** Herdr draws the frame and its insets. The prompt below the stack stays clear, also in a short window with the sidebar closed. */
function size() {
  const root = layout(), { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  const room = ["sidebar", "panel", "rail"].reduce((left, id) => left - shownWidth(findNode(root, id)), width / zoom - barWidth(root));
  const outerWidth = Math.min(302, room - 26); // cards of 288 px
  const outerHeight = Math.min(440, Math.max(124, height / zoom - 196));
  return { width: Math.max(0, outerWidth - 2), height: outerHeight - 12 };
}

export class Float {
  stack = new Stickies();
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
    return drawStickies(stack, { ...size(), over: this.over, point: (card, cx) => { this.over = card; cx.notify(); }, hide: toggleStickies }, t);
  }
}
