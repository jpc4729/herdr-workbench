// The views of the sidebar: which one shows, and how they open and close. The bar at the left edge has a
// button for each one. Spaces and Sessions are two looks of one block, and the Explorer is a block of its own.
import { layout, run, setShared, shared } from "herdr";
import { blockShown, findNode } from "./layout.js";
import { SIDEBAR, hideSidebar, showSidebar } from "./sidebar.js";

/** @typedef {"spaces" | "sessions" | "files"} View */
/** A project of Spaces with its open checkouts, as the Explorer needs it. `on` is null for this computer. @typedef {{ key: string, name: string, places: { path: string, on: string | null, branch: string | null, label: string }[] }} Project */

/** @type {Record<View, string>} */
export const VIEW_NAMES = { spaces: "Spaces", sessions: "Sessions", files: "Explorer" };
const STACK = "sidebar-view", LIST = "spaces", EXPLORER = "files";
const VIEW = "workbench-spaces.view";
/** The projects in the order of Spaces. The bar writes them, because it always shows. */
export const PROJECTS = "workbench-spaces.projects";

/** @returns {Project[]} */
export function projectList() {
  const saved = shared(PROJECTS);
  return Array.isArray(saved) ? saved : [];
}

/** Whether Sessions takes the place of Spaces. */
export const inSessions = () => shared(VIEW) === "sessions";

/** The view of the sidebar, also while the sidebar is closed. @param {unknown} [root] @returns {View} */
export function currentView(root = layout()) {
  if (findNode(root, STACK)?.active === EXPLORER) return "files";
  return inSessions() ? "sessions" : "spaces";
}

/** Whether the list of Spaces and Sessions is on screen. @param {unknown} [root] */
export const listShown = (root = layout()) => blockShown(root, LIST);

/** @param {View} view */
export function openView(view) {
  const root = layout(), child = view === "files" ? EXPLORER : LIST;
  if (view !== "files" && inSessions() !== (view === "sessions")) setShared(VIEW, view);
  const stack = findNode(root, STACK);
  if (stack && stack.active !== child) run("layout.select", { stack: STACK, child });
  if (findNode(root, SIDEBAR.id)?.hidden) showSidebar();
}

/** A click on the button of a view: it opens the view, or closes the sidebar if the view already shows. @param {View} view */
export function toggleView(view) {
  const root = layout();
  if (!findNode(root, SIDEBAR.id)?.hidden && currentView(root) === view) hideSidebar();
  else openView(view);
}
