// How the row of tabs divides its width, and where a popup opens below it. All in px before the zoom.
import { layout, settings, window as appWindow } from "herdr";
import { findNode } from "../../../shared/window/layout/tree.js";
import { SIDEBAR, barWidth } from "../../../shared/window/layout/sidebar.js";
import { BUTTON, EDGE, TAB, captionSizes, lightsRoom } from "../../../shared/window/layout/tabs.js";

/** @import { Point } from "gpui-kit" */
/** @typedef {ReturnType<typeof rowSizes>} RowSizes */

export const TAB_HEIGHT = 32;
/** The count of hidden tabs, and what is around the one at the left and the one at the right. */
export const COUNT = { width: 40, left: 4, right: 10 };
// The shown tab leaves this room for the counts at both sides, also while they do not show: they come and go with its width.
const COUNTS = 2 * COUNT.width + COUNT.left + COUNT.right;
/** Below this, a tab leaves out the gray texts after its name. */
const TIGHT = 180;

const zoom = () => Number(settings().zoom) || 1;

/** The width of the sidebar, or 0 if it is closed. @param {unknown} root */
function sidebarWidth(root) {
  const sidebar = findNode(root, SIDEBAR.id);
  return sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0;
}

/**
 * How the row divides its width. `edge` is the room at its end. In Workbench a toolbar follows, whose buttons bring their own padding.
 * @param {{ width: number, tabs: number, edge: number }} row in window px, and how many tabs it has
 */
export function rowSizes({ width, tabs, edge }) {
  const root = layout(), w = appWindow(), row = width / zoom(), lights = lightsRoom(barWidth(root) + sidebarWidth(root));
  const captions = captionSizes(w), closed = Boolean(findNode(root, SIDEBAR.id)?.hidden), restore = closed ? BUTTON : 0;
  const compact = row - Math.max(EDGE, lights) - edge - captions.all - restore - BUTTON < 90;
  const left = Math.max(compact ? 4 : EDGE, lights), right = compact ? Math.min(4, edge) : edge;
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
