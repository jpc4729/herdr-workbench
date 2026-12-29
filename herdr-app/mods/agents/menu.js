// The menu of an agent or sub-agent row.
import { agents, openOverlay, panes, run, spaces, terminals } from "herdr";
import { ask, endings, shortName } from "../../shared/close.js";
import { chooseSession, sessionChoices } from "../../shared/fork.js";
import { rowName } from "../../shared/live.js";
import { spacesIcon } from "../../shared/paths.js";
import { childTitle, isChild, renameCommand } from "../../shared/place.js";
import { popupSize, START_SIZE } from "../../shared/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { ForkProps } from "../../shared/fork.js" */
/** @import { Terminal } from "../../shared/live.js" */
/** @import { Item } from "../../shared/popup-menu.js" */

/** @param {ForkProps} props */
const openStart = (props) => openOverlay({ mod: "workbench-start", kind: "popup", ...popupSize(START_SIZE.width, START_SIZE.height), props });

/** The groups for the menu. Without `cx`, only to measure them. @param {string} address @param {Context} [cx] @returns {Item[][]} */
export function agentItems(address, cx) {
  const all = /** @type {Terminal[]} */ (terminals()), term = all.find((t) => t.address === address), pane = panes().find((p) => p.terminal === address);
  if (!term && !pane) return [];
  const agent = agents().find((a) => a.address === address);
  const parent = term?.parent && all.find((t) => t.address === term.parent);
  const session = !isChild(address, all, panes());
  const title = pane ? rowName(pane, spaces(), panes(), all) : childTitle(term);
  // The row of a sub-agent shows the name of its pane, never that of the tab.
  const [rename, renamed] = pane && session ? renameCommand(pane, spaces(), panes()) : ["pane.rename", { pane: pane?.pane }];
  /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} args @returns {Item} */
  const item = (label, icon, command, args) => ({ label, icon, run: () => run(command, args) });
  const end = () => {
    // Without a pane, the terminal says itself whether it works.
    const ends = pane ? endings([pane], () => title).filter((e) => e.busy) : [];
    ask({
      title: `End “${shortName(title)}”?`, verb: "End", ends,
      detail: "This ends the agent and the sub-agents without a tab of their own. A saved session stays in its history.",
      command: { name: "terminal.kill", args: { terminal: address } },
    });
  };
  return [
    pane ? [
      item("Show", "square", "pane.focus", { pane: pane.pane }),
      item(session ? "Rename…" : "Rename pane…", "square-pen", rename, renamed),
      ...(agent ? [item(agent.pinned ? "Unpin" : "Pin to the top", agent.pinned ? "pin-off" : "pin", "terminal.pin", { terminal: address, pinned: !agent.pinned })] : []),
    ] : [
      item("Peek", spacesIcon("eye"), "terminal.peek", { terminal: address }),
      item("Open in a tab", "plus", "terminal.keep", { terminal: address, place: "tab" }),
    ],
    pane ? [
      item("Split right", "panel-right", "pane.split", { direction: "right", pane: pane.pane }),
      item("Split down", "panel-bottom", "pane.split", { direction: "down", pane: pane.pane }),
      ...(panes().filter((p) => p.tab === pane.tab).length > 1 ? [item("Move to its own tab", "layers", `workbench-tabs.own-tab:${pane.pane}`, {})] : []),
      ...(parent ? [item("Send back to parent", spacesIcon("undo-2"), "terminal.park", { terminal: address })] : []),
    ] : [],
    sessionChoices((pane?.program ?? term?.program)?.key, address.includes("/"))
      .map(({ action, label, icon }) => ({ label, icon, run: () => chooseSession(cx, address, title, action, openStart) })),
    [{ label: "End agent…", icon: "x", run: end }],
  ].filter((group) => group.length);
}
