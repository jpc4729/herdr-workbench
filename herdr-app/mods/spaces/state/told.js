// What the list that draws tells the others: its projects to the Explorer, and how many agents need the user to the bar.
import { setShared, shared } from "herdr";
import { shareProjects } from "../../../shared/window/layout/views.js";
import { projectsOf } from "../model/projects.js";

/** @import { Context } from "gpui-kit" */
/** @import { State } from "./sidebar.js" */

const NEEDS = "workbench-spaces.needs";
/** How many agents need the user. */
export const needsYou = () => Number(shared(NEEDS)) || 0;

export class Told {
  /** What the last draw had, until it is told. @type {State | null} */
  next = null;

  /** Writes only what changed, once the draw is over. Until the first read of the pins, the Explorer keeps the last projects. @param {State} state @param {boolean} pinsKnown @param {Context} cx */
  tell(state, pinsKnown, cx) {
    const waiting = this.next;
    this.next = state;
    if (waiting) return;
    cx.timer.after(0, () => {
      const { items, waiting } = this.next, needs = waiting.find(([status]) => status === "blocked")?.[1] ?? 0;
      this.next = null;
      if (needs !== needsYou()) setShared(NEEDS, needs);
      if (pinsKnown) shareProjects(projectsOf(items));
    });
  }
}
