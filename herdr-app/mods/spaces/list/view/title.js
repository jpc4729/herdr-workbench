// The title row above the sidebar: the name of the view, and the buttons of what it offers.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, settings, window } from "herdr";
import { iconButton } from "../../../../shared/ui/controls/button.js";
import { ICON, chromeIcon } from "../../../../shared/ui/icon.js";
import { TEXT } from "../../../../shared/ui/look.js";
import { spacesIcon } from "../../../../shared/paths.js";
import { barWidth, toggleSidebar } from "../../../../shared/window/layout/sidebar.js";
import { VIEW_NAMES, currentView, filesFiltered } from "../../../../shared/window/layout/views.js";

/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { View } from "../../../../shared/window/layout/views.js" */
/** @typedef {{ id: string, icon: string, about: string, command: string }} TitleButton */

const FILTER = "files-filter";
/** @type {TitleButton} */
const NEW = { id: "space-new", icon: ICON.add, about: "Start a session in a repo, or an empty space", command: "workbench-spaces.new" };
/** @type {Record<View, TitleButton[]>} */
const BUTTONS = {
  spaces: [NEW],
  sessions: [NEW],
  files: [
    { id: "files-reveal", icon: ICON.explorer, about: "Show the open file", command: "workbench-files.reveal" },
    { id: "files-collapse-all", icon: spacesIcon("copy-minus"), about: "Close all folders", command: "workbench-files.collapse-all" },
    { id: FILTER, icon: ICON.filter, about: "Filter files", command: "workbench-files.filter" },
  ],
};
// The buttons of the window end here, in px from its left edge.
const LIGHTS = 64;

/** @param {Theme} t */
export function titleRow(t) {
  const root = /** @type {{ traffic_lights?: number[] } | null} */ (layout()), win = window(), view = currentView(root);
  const lights = win?.platform === "macos" && win.titlebar === "none" && !win.fullscreen ? root?.traffic_lights : null;
  const left = lights ? Math.max(0, (lights[0] + LIGHTS) / (Number(settings().zoom) || 1) - barWidth(root)) : 0;
  const size = { size: 26, glyph: 15, inRow: true };
  return h_flex().size_full().pt(8).pl(Math.max(16, left + 10)).pr(8).gap(2).items_center()
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT).font_semibold().text_color(t.foreground).child(VIEW_NAMES[view]))
    .children(BUTTONS[view].map(({ command, id, icon, about }) => {
      const on = id === FILTER && filesFiltered();
      return iconButton({ id, icon, about: on ? "Close the filter (Esc)" : about, on, ...size, press: () => run(command) }, t);
    }))
    .child(iconButton({ id: "sheet-sidebar-toggle", icon: chromeIcon("sidebar"), about: "Hide sidebar", ...size, press: toggleSidebar }, t));
}
