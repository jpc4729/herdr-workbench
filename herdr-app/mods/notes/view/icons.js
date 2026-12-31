// The icons of what the rail and the top bar open. The filled one says “open” also without the color.

/** @import { Panel } from "../../../shared/window/layout/panels.js" */

/** @param {string} id of the button */
export const filled = (id) => `mods/workbench-notes/filled/${id}.svg`;

/** @param {Pick<Panel, "id" | "icon">} panel @param {boolean} open */
export const panelIcon = ({ id, icon }, open) => open ? filled(`panel-${id}`) : icon;
