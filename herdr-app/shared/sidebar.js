// How the sidebar opens and closes. The bar at its left always shows.
import { layout, run, shared } from "herdr";
import { findNode } from "./layout.js";

/** @import { LayoutNode } from "./layout.js" */

export const SIDEBAR = { id: "sidebar" };
const DEFAULT_SIDEBAR_WIDTH = 268;
const NARROWEST = 200; // as in workbench.jq

export const hideSidebar = () => { run("layout.hide", SIDEBAR); };
export const showSidebar = () => { run("layout.show", SIDEBAR); };

export function toggleSidebar() {
  const sidebar = findNode(layout(), SIDEBAR.id);
  if (sidebar) (sidebar.hidden ? showSidebar : hideSidebar)();
}

/** The width of the bar beside the sidebar, or 0 in a layout without it. @param {unknown} root */
export const barWidth = (root) => findNode(root, "workbench-bar")?.size?.px ?? 0;

/** An older version folded the sidebar to a narrow rail. That becomes a closed sidebar with its old width. @param {LayoutNode | null} sidebar */
export function closeRail(sidebar) {
  const width = sidebar?.size?.px;
  if (width === undefined || width >= NARROWEST) return;
  const old = Number(shared(JSON.stringify(["sidebar.width", shared("layout")])));
  run("layout.resize", { ...SIDEBAR, px: old >= NARROWEST ? old : DEFAULT_SIDEBAR_WIDTH });
  if (!sidebar.hidden) hideSidebar();
}
