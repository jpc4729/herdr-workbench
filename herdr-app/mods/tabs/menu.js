// The menus of a tab and of a terminal. The tab bar runs their commands, so
// that a close, a move and a shortcut all go the same way.
import { panes, props, run, spaces, terminals } from "herdr";
import { leadOf, showsPreview } from "../../shared/label.js";
import { spacesIcon } from "../../shared/paths.js";
import { revealLabel } from "../../shared/reveal.js";
import { fileOf, inTab, pinned, savedFiles } from "./actions.js";

/** @import { Item } from "../../shared/popup-menu.js" */

/** @param {string} command @param {string[]} ids */
const tabs = (command, ids) => () => run(`workbench-tabs.${command}:${ids.length === 1 ? ids[0] : JSON.stringify(ids)}`);

/** The groups of the menu for these tabs of one space. @param {string[]} ids @returns {Item[][]} */
export function tabItems(ids) {
  const space = spaces().find((s) => s.tabs.some((t) => t.id === ids[0]));
  if (!space) return [];
  /** @param {string} label @param {string} icon @param {string} command @returns {Item} */
  const item = (label, icon, command) => ({ label, icon, run: tabs(command, ids), keys: `workbench-tabs.${command}` });
  const many = ids.length > 1, at = space.tabs.findIndex((t) => t.id === ids[0]), tab = space.tabs[at];
  const inside = inTab(tab.id), lead = leadOf(tab, inside), file = fileOf(lead);
  const others = space.tabs.filter((t) => !ids.includes(t.id) && !pinned(t.id));
  const files = space.tabs.some((t) => !pinned(t.id) && savedFiles(t.id));
  const allPinned = ids.every(pinned), free = ids.filter((id) => !pinned(id)).length;
  const close = [
    ...(free ? [item(many ? `Close ${free} tab${free === 1 ? "" : "s"}` : "Close", "x", "close")] : []),
    ...(others.length ? [item("Close others", "x", "close-others")] : []),
    ...(!many && space.tabs.slice(at + 1).some((t) => !pinned(t.id)) ? [item("Close to the right", "x", "close-right")] : []),
    ...(!many && files ? [item("Close saved files", "x", "close-files")] : []),
    ...(!many && space.tabs.some((t) => !pinned(t.id)) ? [item("Close all", "x", "close-all")] : []),
  ];
  const keep = [
    ...(!many && showsPreview(tab.id, inside) ? [item("Keep open", "check", "keep-open")] : []),
    item(allPinned ? "Unpin" : "Pin", allPinned ? "pin-off" : "pin", "pin"),
    ...(many ? [] : [{ label: "Rename…", icon: "square-pen", run: () => run("tab.rename", { id: tab.id }), keys: tab.active ? "tab.rename" : undefined }]),
  ];
  if (many) return [close, keep];
  /** @param {"right" | "down"} direction @returns {() => void} */
  const split = (direction) => () => {
    run("tab.select", { id: tab.id });
    run("pane.split", { direction, pane: lead.pane });
  };
  return [close, keep, [
    { label: "New tab", icon: "plus", run: () => run("tab.new", { space: space.id }), keys: "tab.new" },
    // This popup cannot see what closed. With nothing to reopen, the tab bar says so.
    { label: "Reopen closed tab", icon: spacesIcon("undo-2"), run: () => run("workbench-tabs.reopen-closed"), keys: "workbench-tabs.reopen-closed" },
    ...(lead ? [
      { label: "Split right", icon: "panel-right", run: split("right"), keys: "pane.split:right" },
      { label: "Split down", icon: "panel-bottom", run: split("down"), keys: "pane.split:down" },
    ] : []),
    ...(space.tabs.length > 1 && inside.length && inside.every((p) => p.terminal) ? [item(at ? "Join the tab at the left" : "Join the tab at the right", "layers", "join")] : []),
  ], [
    ...(file || lead?.cwd ? [item("Copy path", spacesIcon("copy"), "copy-path"), item("Copy relative path", spacesIcon("copy"), "copy-relative-path")] : []),
    ...((file ? !file.on : lead?.cwd && !space.machine) ? [item(revealLabel(), "folder", "reveal")] : []),
    ...(file ? [item("Show in Explorer", "mods/files/file.svg", "show-in-files")] : []),
  ]].filter((group) => group.length);
}

/** The groups of the menu of a terminal, as in Herdr's own menu mod, with a close that asks. @param {{ pane: string, terminal: string }} target @returns {Item[][]} */
function paneItems({ pane, terminal }) {
  const all = terminals(), term = all.find((t) => t.address === terminal), parent = term?.parent && all.find((t) => t.address === term.parent);
  const here = panes().find((p) => p.pane === pane);
  /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} args @param {string} [keys] @returns {Item} */
  const host = (label, icon, command, args, keys) => ({ label, icon, run: () => run(command, args), keys });
  const program = term?.labels?.["herdr.right-click"] === "program";
  return [
    // A terminal in a window of its own has no pane to split, move or close.
    here ? [
      host("Rename pane…", "square-pen", "pane.rename", { pane }),
      host("Split right", "panel-right", "pane.split", { direction: "right", pane }, "pane.split:right"),
      host("Split down", "panel-bottom", "pane.split", { direction: "down", pane }, "pane.split:down"),
      ...(inTab(here.tab).length > 1 ? [
        host(here.zoomed ? "Show all panes" : "Zoom", "square", "pane.zoom", { pane }, "pane.zoom"),
        host("Move to its own tab", "layers", `workbench-tabs.own-tab:${pane}`, {}),
      ] : []),
    ] : [],
    term ? [
      program ? host("Use Herdr right-click menu", "terminal", "terminal.right_click", { terminal, to: "menu" })
        : host("Send right-clicks to pane", "terminal", "terminal.right_click", { terminal, to: "program" }),
      ...(parent ? [host("Send back to parent", spacesIcon("undo-2"), "terminal.park", { terminal })] : []),
    ] : [],
    here ? [host("Close pane", "x", `workbench-tabs.close-pane:${pane}`, {}, "workbench-tabs.close-pane")] : [],
  ].filter((group) => group.length);
}

/** The groups for the props of an open menu: marked tabs, or the terminal that Herdr names. */
export const openItems = () => props().menu ? tabItems(props().menu) : paneItems(props().target);
