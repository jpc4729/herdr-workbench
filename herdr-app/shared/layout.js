// Row heights and widths of the sidebar, and lookups in the tree of the window layout.

// The rows of a VS Code list are 22 px high. Spaces uses single lines. Search adds an excerpt to a session.
export const ROW_HEIGHT = 22;
export const SESSION_HEIGHT = 44;
export const HIT_HEIGHT = 64;

// The rightmost button of the Agents header centers on the rows'
// "…" column, which every container row shows: the list's and a row's 8 px
// padding and half of the 20 px "…" put that center 26 px from the right edge,
// so the 26 px header button has 13 px after it.
export const HEADER_RIGHT = 13;

/** @typedef {{ id: unknown, hidden?: boolean, active?: unknown, size?: { px?: number }, children?: LayoutNode[] }} LayoutNode */

/** @param {unknown} node @param {string} id @returns {LayoutNode | null} */
export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if ("id" in node && node.id === id) return node;
  if (!("children" in node) || !Array.isArray(node.children)) return null;
  for (const child of node.children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/** Whether the block is on screen: nothing around it is hidden, and each stack shows its part. @param {unknown} root @param {string} id @returns {boolean} */
export function blockShown(root, id) {
  const node = /** @type {LayoutNode | null} */ (root);
  if (!node || node.hidden) return false;
  if (node.id === id) return true;
  return (node.children ?? []).some((child) => (node.active === undefined || node.active === child.id) && blockShown(child, id));
}

// Only a full-width sidebar block can stand in for the layout. Size events
// report window pixels, so use the tree until the block reports at this zoom.
export class SidebarWidth {
  /** @type {number | null} */
  measuredAt = null;

  /** @param {() => unknown} layout @param {() => Record<string, unknown>} settings */
  constructor(layout, settings) {
    this.layout = layout;
    this.zoom = () => Number(settings().zoom) || 1;
  }

  read() {
    if (this.measuredAt === this.zoom()) return this.width;
    this.measuredAt = null;
    return findNode(this.layout(), "sidebar")?.size?.px ?? Infinity;
  }

  /** @param {{width: number}} size @param {import("gpui-kit").Context} cx */
  measure = ({ width }, cx) => {
    const zoom = this.zoom();
    if (!(width > 0 && Number.isFinite(width))) {
      this.measuredAt = null;
      return;
    }
    const px = Math.round(width / zoom);
    if (this.measuredAt === zoom && this.width === px) return;
    this.measuredAt = zoom;
    this.width = px;
    cx.notify();
  };
}
