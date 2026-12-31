// The button of the Git panel at the top right, beside the tabs.
import { svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { checking, layout, run, settings } from "herdr";
import { MARK, TEXT, focusRing } from "../../../shared/ui/look.js";
import { rowTabs } from "../../../shared/window/files/global.js";
import { findNode } from "../../../shared/window/layout/tree.js";
import { PANELS, enabledPanels, openPanels, togglePanel } from "../../../shared/window/layout/panels.js";
import { withKey } from "../../../shared/window/shortcut.js";
import { barWidth } from "../../../shared/window/layout/sidebar.js";
import { BUTTON, EDGE, captionSizes, lightsRoom, tabsWidth, textWidth } from "../../../shared/window/layout/tabs.js";
import { panelIcon } from "./icons.js";
import { activeSpace, shownWidth } from "./place.js";

/** @import { Panel } from "../../../shared/window/layout/panels.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */

const HEIGHT = BUTTON;
const ICONS = HEIGHT + 10; // Git and the end
const SIDE = 8; // beside the icon and the name, inside the ring of the keyboard
const ACTIVE_TAB = 145; // below this, workbench-tabs leaves parts of the active tab out

/** The room for the buttons that leaves the tabs their own. @param {number} zoom @param {number} tabs */
function roomBeside(zoom, tabs) {
  if (checking()) return 1000;
  const root = layout(), sidebar = shownWidth(findNode(root, "sidebar")), left = barWidth(root) + sidebar;
  // The window's buttons, "Show sidebar" and "+".
  const around = Math.max(EDGE, lightsRoom(left)) + captionSizes().all + (sidebar ? 0 : BUTTON) + BUTTON;
  return Math.max(ICONS, Math.floor(window.viewport_size().width / zoom - left - around - tabs));
}

/** @param {Panel} panel @param {boolean} on @param {boolean} named whether its name shows beside the icon @param {Theme} t */
function panelButton(panel, on, named, t) {
  const { id, name } = panel, tip = withKey(name, `workbench-notes.${id}`);
  return focusRing(Button.new(`panel-${id}`), t).selected(on).tooltip(tip).accessibility_label(tip)
    .h(HEIGHT).flex().flex_none().items_center().justify_center().rounded(4).cursor_pointer().text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
    .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => togglePanel(id))
    .when(named, (el) => el.px(SIDE).gap(6)).when(!named, (el) => el.w(HEIGHT))
    .child(svg(panelIcon(panel, on)).size(MARK).flex_none()).when(named, (el) => el.child(name));
}

export class Toolbar {
  /** @param {Theme} t */
  render(t) {
    const root = layout(), zoom = Number(settings().zoom) || 1, open = openPanels(root), enabled = enabledPanels(), space = activeSpace(), row = space ? rowTabs(space) : { tabs: [], panes: [] };
    const panels = PANELS.filter(({ id, top }) => top && enabled.includes(id));
    // All names go at once, when an open tab would not fit beside them. The icons leave at least the active tab its room.
    const room = roomBeside(zoom, ACTIVE_TAB), beside = roomBeside(zoom, Math.max(ACTIVE_TAB, tabsWidth(row.tabs, row.panes)));
    // Each button has a gap of 2, and the bar 8 more at its end.
    const named = beside >= panels.reduce((sum, { name }) => sum + 40 + textWidth(name), 0) + 8;
    return h_flex().id("repo-tools").size_full().min_w(0).items_end().justify_end().text_size(TEXT)
      // The names are an estimate. If they need more room, they scroll.
      .child(h_flex().id("toolbar-buttons").h(32).flex_none().max_w(room).gap(2).pr(10).items_center().overflow_x_scroll()
        .on_size_change(({ width }) => {
          const px = Math.ceil(width / zoom);
          if (px > 0 && px !== findNode(root, "repo-tools")?.size?.px) run("layout.resize", { id: "repo-tools", px });
        })
        .children(panels.map((panel) => panelButton(panel, open.includes(panel.id), named, t))));
  }
}
