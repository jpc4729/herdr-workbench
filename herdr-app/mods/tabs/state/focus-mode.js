// Focus mode: the tabs alone, without the sidebar and the panels.
import { layout, setShared, shared } from "herdr";
import { openPanels, showPanels } from "../../../shared/window/layout/panels.js";
import { SIDEBAR, hideSidebar, showSidebar } from "../../../shared/window/layout/sidebar.js";
import { findNode } from "../../../shared/window/layout/tree.js";

// Shared: what it hid, or null.
const FOCUS = "workbench-tabs.focus";

/** Hides the sidebar and the panels, or brings back what it hid. */
export function focusMode() {
  const hidden = /** @type {{ sidebar: boolean, panels: unknown[] } | null} */ (shared(FOCUS));
  const sidebar = findNode(layout(), SIDEBAR.id), panels = openPanels();
  // Something shows again already: the person wants the focus once more.
  if (hidden && (!sidebar || sidebar.hidden) && !panels.length) {
    setShared(FOCUS, null);
    if (hidden.sidebar) showSidebar();
    if (hidden.panels.length) showPanels(hidden.panels);
    return;
  }
  const shows = Boolean(sidebar && !sidebar.hidden);
  if (!shows && !panels.length) return;
  // Another space can show its panels while the sidebar is still hidden from before.
  setShared(FOCUS, { sidebar: shows || Boolean(hidden?.sidebar), panels });
  if (shows) hideSidebar();
  if (panels.length) showPanels([]);
}
