// What this window shows now: its space and tab, and the width of a block of its layout.
import { spaces } from "herdr";

/** @import { LayoutNode } from "../../../shared/window/layout/tree.js" */

export const activeSpace = () => spaces().find((space) => space.active);
export const activeTab = () => activeSpace()?.tabs.find((tab) => tab.active);
/** The space and the tab, to see that the user went elsewhere. */
export const shownPlace = () => `${activeSpace()?.id}/${activeTab()?.id}`;

/** @param {LayoutNode | null | undefined} node */
export const shownWidth = (node) => node?.hidden ? 0 : node?.size?.px ?? 0;
