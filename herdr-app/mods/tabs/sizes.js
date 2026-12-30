// The sizes of the row of tabs, and where a popup opens below it. All in px before the zoom.
import { layout, settings, window as appWindow } from "herdr";
import { findNode } from "../../shared/window/layout.js";
import { SIDEBAR, barWidth } from "../../shared/window/sidebar.js";

/** @import { Point } from "gpui-kit" */
/** @typedef {ReturnType<typeof rowSizes>} RowSizes */

export const TAB_HEIGHT = 32;
/** An icon button of the row. */
export const BUTTON = 28;
/** The count of hidden tabs, and what is around the one at the left and the one at the right. */
export const COUNT = { width: 40, left: 4, right: 10 };
/** Of a tab: its padding and its gaps, and the feet of the shown one. The first ones are for a narrow one. */
export const TAB = { narrow: 4, side: 13, gap: 7, foot: 7 };
// The shown tab leaves this room for the counts at both sides, also while they do not show: they come and go with its width.
const COUNTS = 2 * COUNT.width + COUNT.left + COUNT.right;
/** Below this, a tab leaves out the gray texts after its name. */
const TIGHT = 180;
const LIGHTS = 64; // the window buttons of macOS

const zoom = () => Number(settings().zoom) || 1;

/** The width of the sidebar, or 0 if it is closed. @param {unknown} root */
function sidebarWidth(root) {
  const sidebar = findNode(root, SIDEBAR.id);
  return sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0;
}

/** The buttons of the window that the row draws itself, on Linux and Windows. @param {ReturnType<typeof appWindow>} w */
export function captionSizes(w) {
  const windows = w?.platform === "windows", size = windows ? BUTTON : 22;
  return { windows, size, all: w?.buttons ? 3 * size + 2 * 8 + 16 : 0 };
}

/**
 * How the row divides its width. `edge` is the room at its end. In Workbench a toolbar follows, whose buttons bring their own padding.
 * @param {{ width: number, tabs: number, edge: number }} row in window px, and how many tabs it has
 */
export function rowSizes({ width, tabs, edge }) {
  const root = /** @type {{ traffic_lights?: number[] } | null} */ (layout()), w = appWindow(), row = width / zoom();
  // The bar is narrower than the window buttons, so without the sidebar the tabs start after them.
  const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
    ? Math.max(0, (root.traffic_lights[0] + LIGHTS) / zoom() - barWidth(root) - sidebarWidth(root)) : 0;
  const captions = captionSizes(w), closed = Boolean(findNode(root, SIDEBAR.id)?.hidden), restore = closed ? BUTTON : 0;
  const compact = row - Math.max(11, lights) - edge - captions.all - restore - BUTTON < 90;
  const left = Math.max(compact ? 4 : 11, lights), right = compact ? Math.min(4, edge) : edge;
  // The room for tabs, and the most of the shown one without its feet.
  const room = row - left - right - restore - (w?.buttons && compact ? 3 * 20 + 2 * 4 : captions.all) - BUTTON;
  const most = room - (compact ? 0 : 2 * TAB.foot), widest = Math.max(Math.min(most, 127), most - (tabs > 1 ? COUNTS : 0));
  return { compact, left, right, start: left + restore, closed, widest, narrow: room < 145, tight: widest < TIGHT };
}

/** Where a popup opens below the row, `x` from its start, in the px of the window. @param {number} x @param {number} width @returns {Point} */
export function belowRow(x, width) {
  const root = layout(), by = zoom(), start = barWidth(root) + sidebarWidth(root);
  const { width: all } = window.viewport_size();
  return { x: Math.max(0, Math.min((start + x) * by, all - (width + 8) * by)), y: (findNode(root, "workbench-tabs")?.size?.px ?? TAB_HEIGHT) * by };
}
