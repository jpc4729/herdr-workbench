// How the sidebar opens and closes, and how wide it is. The bar at its left always shows.
import { layout, run } from "herdr";
import { zoom } from "../../ui/look.js";
import { findNode } from "./tree.js";

export const SIDEBAR = { id: "sidebar" };

export const hideSidebar = () => { run("layout.hide", SIDEBAR); };
export const showSidebar = () => { run("layout.show", SIDEBAR); };

export function toggleSidebar() {
  const sidebar = findNode(layout(), SIDEBAR.id);
  if (sidebar) (sidebar.hidden ? showSidebar : hideSidebar)();
}

/** The width of the bar beside the sidebar, or 0 in a layout without it. @param {unknown} root */
export const barWidth = (root) => findNode(root, "workbench-bar")?.size?.px ?? 0;

// Only a full-width sidebar block can stand in for the layout. Size events
// report window pixels, so use the tree until the block reports at this zoom.
export class SidebarWidth {
  /** @type {number | null} */
  measuredAt = null;

  read() {
    if (this.measuredAt === zoom()) return this.width;
    this.measuredAt = null;
    return findNode(layout(), SIDEBAR.id)?.size?.px ?? Infinity;
  }

  /** @param {{width: number}} size @param {import("gpui-kit").Context} cx */
  measure = ({ width }, cx) => {
    const by = zoom();
    if (!(width > 0 && Number.isFinite(width))) {
      this.measuredAt = null;
      return;
    }
    const px = Math.round(width / by);
    if (this.measuredAt === by && this.width === px) return;
    this.measuredAt = by;
    this.width = px;
    cx.notify();
  };
}
