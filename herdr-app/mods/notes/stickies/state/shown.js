// Whether the Stickies show, which all windows share, and when this window reads them again.
import { setShared, shared, window as appWindow } from "herdr";
import { shownPlace } from "../../state/place.js";

/** @import { Context } from "gpui-kit" */
/** @import { Stickies } from "./stickies.js" */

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

export class Place {
  /** The tab whose Stickies are on screen. */
  shown = "";
  /** The last request for a new sticky that this copy saw. @type {unknown} */
  asked = undefined;

  /** @param {Stickies} stack */
  constructor(stack) {
    this.stack = stack;
  }

  /** Each tab change reads the cards again, because another window can have changed them. @param {Context} cx */
  follow(cx) {
    const { stack } = this;
    if (!stickiesShown()) {
      if (this.shown) stack.hide();
      this.shown = "";
      return;
    }
    const place = shownPlace(), asked = shared(NEW_STICKY);
    const adds = Boolean(asked) && asked !== this.asked && Date.now() - Number(asked) < FRESH;
    this.asked = asked;
    if (this.shown === place && !adds) return;
    this.shown = place;
    cx.spawn(async (cx) => {
      // The window in front takes a request first, and the others then find none.
      await cx.sleep(adds && appWindow()?.active === false ? BEHIND : 0);
      if (this.shown !== place) return;
      stack.show();
      if (adds && stack.open && shared(NEW_STICKY) === asked) {
        setShared(NEW_STICKY, null);
        stack.add(cx);
      }
      cx.notify();
    });
  }
}
