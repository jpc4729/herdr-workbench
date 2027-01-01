// The menu of a document. The pane runs its commands.
import { run } from "herdr";
import { ICON } from "../../../shared/ui/icon.js";
import { ARTIFACTS } from "../../../shared/window/last-terminal.js";

/** @import { Group } from "../../../shared/ui/layout/menu.js" */

/** The page is a picture, so its text needs another way out. @param {boolean} several whether the session has more documents @param {boolean} mac @returns {Group[]} */
export const menuOf = (several, mac) => [
  [
    { label: "Copy the text", icon: ICON.copy, hint: mac ? "⌘C" : "Ctrl+C", run: () => run(`${ARTIFACTS}.copy`) },
    { label: "Open in the browser", icon: ICON.outside, hint: mac ? "⌘O" : "Ctrl+O", run: () => run(`${ARTIFACTS}.browser`) },
  ],
  ...several ? [[
    { label: "Previous artifact", icon: "chevron-left", hint: "←", run: () => run(`${ARTIFACTS}.previous`) },
    { label: "Next artifact", icon: "chevron-right", hint: "→", run: () => run(`${ARTIFACTS}.next`) },
  ]] : [],
];
