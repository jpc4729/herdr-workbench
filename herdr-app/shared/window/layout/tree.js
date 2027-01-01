// Lookups in the tree of the window layout.

/** @typedef {{ id: unknown, hidden?: boolean, active?: unknown, size?: { px?: number }, min?: number, children?: LayoutNode[] }} LayoutNode */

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

/** The width of a block in px before the zoom, or 0 while it is closed. @param {unknown} root @param {string} id */
export function shownWidth(root, id) {
  const node = findNode(root, id);
  return node?.hidden ? 0 : node?.size?.px ?? 0;
}

/** Whether the block is on screen: nothing around it is hidden, and each stack shows its part. @param {unknown} root @param {string} id @returns {boolean} */
export function blockShown(root, id) {
  const node = /** @type {LayoutNode | null} */ (root);
  if (!node || node.hidden) return false;
  if (node.id === id) return true;
  return (node.children ?? []).some((child) => (node.active === undefined || node.active === child.id) && blockShown(child, id));
}
