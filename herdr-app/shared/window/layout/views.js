// The views of the sidebar: which one shows, and how they open and close. The bar at the left edge has a
// button for each one. Spaces and Sessions are two looks of one block, and the Explorer is a block of its own.
import { layout, run, setShared, shared } from "herdr";
import { blockShown, findNode } from "./tree.js";
import { SIDEBAR, hideSidebar, showSidebar } from "./sidebar.js";

/** @typedef {"spaces" | "sessions" | "files"} View */
/** A project of Spaces with its open checkouts, as the Explorer needs it. `on` is null for this computer. @typedef {{ key: string, name: string, places: { path: string, on: string | null, branch: string | null, label: string }[] }} Project */

/** @type {Record<View, string>} */
export const VIEW_NAMES = { spaces: "Spaces", sessions: "Sessions", files: "Explorer" };
const STACK = "sidebar-view", LIST = "spaces", EXPLORER = "files", AGENTS = { id: "agents" };
const VIEW = "workbench-spaces.view", FILES_FILTER = "workbench-files.filtering";
/** Whether Sessions hid the Agents block, and not the user. */
const HID = "workbench-spaces.hid-agents";
const PROJECTS = "workbench-spaces.projects";

/** The projects in the order of Spaces. @returns {Project[]} */
export function projectList() {
  const saved = shared(PROJECTS);
  return Array.isArray(saved) ? saved : [];
}

/** Spaces tells them, also from its bar, because the bar always shows. @param {Project[]} projects */
export const shareProjects = (projects) => { if (JSON.stringify(projects) !== JSON.stringify(projectList())) setShared(PROJECTS, projects); };

/** Whether Sessions takes the place of Spaces. */
export const inSessions = () => shared(VIEW) === "sessions";

/** The view of the sidebar, also while the sidebar is closed. @param {unknown} [root] @returns {View} */
export function currentView(root = layout()) {
  if (findNode(root, STACK)?.active === EXPLORER) return "files";
  return inSessions() ? "sessions" : "spaces";
}

/** Whether the filter of the Explorer is open. The title row of the sidebar has its button. */
export const filesFiltered = () => shared(FILES_FILTER) === true;

/** The Explorer tells it after each change. @param {boolean} open */
export const shareFilesFilter = (open) => { if (filesFiltered() !== open) setShared(FILES_FILTER, open); };

/** Whether the list of Spaces and Sessions is on screen. @param {unknown} [root] */
export const listShown = (root = layout()) => blockShown(root, LIST);

/** Sessions has each agent, so the Agents block below it would only repeat them. Gives what hides the block or shows it again, or null, because a render cannot change the layout. @param {unknown} [root] @returns {(() => void) | null} */
export function placeAgents(root = layout()) {
  const block = findNode(root, AGENTS.id), hide = currentView(root) === "sessions";
  if (!block || (hide ? block.hidden : !shared(HID))) return null;
  return () => {
    setShared(HID, hide);
    run(hide ? "layout.hide" : "layout.show", AGENTS);
  };
}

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
