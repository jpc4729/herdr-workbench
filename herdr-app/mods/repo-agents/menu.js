// The menu of an agent or sub-agent row.
import { agents, openOverlay, panes, run, terminals } from "herdr";
import { ask, endings } from "../../shared/close.js";
import { chooseSession, sessionChoices } from "../../shared/fork.js";
import { terminalTitle } from "../../shared/place.js";
import { popupSize, START_SIZE } from "../../shared/popup.js";

/** @import { Context } from "gpui-kit" */
/** @import { ForkProps } from "../../shared/fork.js" */
/** @import { Item } from "../../shared/popup-menu.js" */

/** @param {ForkProps} props */
const openStart = (props) => openOverlay({ mod: "workbench-start", kind: "popup", ...popupSize(START_SIZE.width, START_SIZE.height), props });

/** The groups for the menu. Without `cx`, only to measure them. @param {string} address @param {Context} [cx] @returns {Item[][]} */
export function agentItems(address, cx) {
  const term = terminals().find((t) => t.address === address), pane = panes().find((p) => p.terminal === address);
  if (!term && !pane) return [];
  const agent = agents().find((a) => a.address === address);
  const parent = term?.parent && terminals().find((t) => t.address === term.parent);
  const name = pane?.program?.name || term?.program?.name || "the agent";
  const title = pane ? terminalTitle(pane.title, address) || name : term?.labels?.name || term?.name || name;
  /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} args @returns {Item} */
  const item = (label, icon, command, args) => ({ label, icon, run: () => run(command, args) });
  const end = () => {
    // Without a pane, the terminal says itself whether it works.
    const ends = pane ? endings([pane]).filter((e) => e.busy) : [];
    ask({
      title: `End “${title}”?`, verb: "End", ends,
      detail: "This ends the agent and the sub-agents without a tab of their own. A saved session stays in its history.",
      command: { name: "terminal.kill", args: { terminal: address } },
    });
  };
  return [
    pane ? [
      item("Show", "square", "pane.focus", { pane: pane.pane }),
      item("Rename pane…", "square-pen", "pane.rename", { pane: pane.pane }),
      ...(agent ? [item(agent.pinned ? "Unpin" : "Pin to the top", agent.pinned ? "pin-off" : "pin", "terminal.pin", { terminal: address, pinned: !agent.pinned })] : []),
    ] : [
      item("Peek", "square", "terminal.peek", { terminal: address }),
      item("Open in a tab", "plus", "terminal.keep", { terminal: address, place: "tab" }),
    ],
    pane ? [
      item("Split right", "panel-right", "pane.split", { direction: "right", pane: pane.pane }),
      item("Split down", "panel-bottom", "pane.split", { direction: "down", pane: pane.pane }),
      ...(panes().filter((p) => p.tab === pane.tab).length > 1 ? [item("Move to its own tab", "layers", `workbench-tabs.own-tab:${pane.pane}`, {})] : []),
      ...(parent ? [item("Send back to parent", "layers", "terminal.park", { terminal: address })] : []),
    ] : [],
    sessionChoices((pane?.program ?? term?.program)?.key, address.includes("/"))
      .map(({ action, label, icon }) => ({ label, icon, run: () => chooseSession(cx, address, title, action, openStart) })),
    [{ label: "End agent…", icon: "x", run: end }],
  ].filter((group) => group.length);
}
