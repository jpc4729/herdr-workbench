// The icons of the window. One thing or action has one icon, and one icon has one meaning, so a mod takes the icon of a
// meaning from ICON and adds a new meaning there. An icon with a plain name, such as a chevron, comes from `chromeIcon`.
import { svg } from "gpui-kit";

/** @import { Color } from "gpui-kit" */

/** An icon of Herdr's own. The path is relative to the Herdr home. @param {string} name */
export const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;
/** An icon of Workbench. The Spaces mod has them for all mods. @param {string} name */
export const spacesIcon = (name) => `mods/workbench-spaces/icons/${name}.svg`;
/** @param {string} name */
const paneIcon = (name) => `mods/pane/${name}.svg`;

export const ICON = {
  // Things
  spaces: spacesIcon("layers-filled"), rules: spacesIcon("scroll-text"), subagent: spacesIcon("corner-down-right"), history: spacesIcon("history"),
  file: "mods/files/file.svg", checkout: chromeIcon("git-branch"), pullRequest: spacesIcon("git-pull-request"), diff: chromeIcon("git-compare"), terminal: chromeIcon("terminal"),
  // Tabs and panes
  splitRight: paneIcon("split-right"), splitDown: paneIcon("split-down"), zoom: paneIcon("zoom"), unzoom: paneIcon("unzoom"),
  ownTab: spacesIcon("panels-top-left"), joinTab: spacesIcon("combine"), beside: chromeIcon("panel-right"), reopen: spacesIcon("rotate-ccw"),
  // Sessions and Git
  newWorktree: spacesIcon("git-branch-plus"), fork: spacesIcon("git-fork"), toParent: spacesIcon("corner-left-up"), stop: spacesIcon("circle-stop"), play: spacesIcon("play"),
  discard: spacesIcon("undo-2"), refresh: spacesIcon("refresh-cw"),
  // States
  warning: spacesIcon("triangle-alert"),
  // The views of Workbench
  insights: "mods/workbench-prompt-insights/chart.svg", sharpen: "mods/workbench-sharpen/pencil.svg", send: spacesIcon("arrow-up"),
  // The tree of files
  explorer: spacesIcon("crosshair"),
  // Any object
  add: chromeIcon("plus"), rename: chromeIcon("square-pen"), copy: spacesIcon("copy"), remove: spacesIcon("trash-2"), close: chromeIcon("x"), pin: chromeIcon("pin"),
  unpin: chromeIcon("pin-off"), filter: spacesIcon("list-filter"), search: chromeIcon("search"), more: spacesIcon("ellipsis"), reveal: chromeIcon("folder"),
  browser: spacesIcon("globe"), outside: spacesIcon("external-link"),
};

/** @param {string} path of ICON, `chromeIcon` or `spacesIcon` @param {number} [size] 12 in a row, 14 in a menu */
export const icon = (path, size = 12) => svg(path).size(size).flex_none();

/** Before what opens and closes in its place. @param {boolean} open @param {number} [size] */
export const chevron = (open, size) => icon(chromeIcon(`chevron-${open ? "down" : "right"}`), size);

/** For work that takes more than a second. @param {Color} tint @param {number} [size] */
export const spinner = (tint, size = 12) => icon(chromeIcon("spinner"), size).text_color(tint).spin(900);
