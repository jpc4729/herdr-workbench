// The rows of the + menu.
import { run } from "herdr";
import { ICON } from "../../../shared/ui/icon.js";
import { agentGroup, agentItem } from "../../../shared/window/agent-items.js";
import { agentsOn } from "../../../shared/window/agents.js";

/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @import { NewTab } from "../state/new-tab.js" */

const DIGITS = 9;

/** @param {NewTab} tab @returns {Group} */
function agentsOf(tab) {
  let at = 0;
  return agentGroup(agentsOn(tab.machine), (agent) => tab.choicesOf(agent).map(({ id, name, about, project, out, run }) => {
    const digit = at < DIGITS ? `${++at}` : "";
    return agentItem(agent, { id, label: name, about, digit, hint: [project && "This project", out && "Not logged in", digit].filter(Boolean).join(" · "), run });
  }));
}

/** @param {NewTab} tab @returns {Group[]} */
export function menuItems(tab) {
  /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} [args] @returns {Item} */
  const item = (label, icon, command, args) => ({ label, icon, keys: command, run: () => { run(command, args); } });
  const worktree = { off: tab.inRepo ? "" : "The folder of this tab is in no Git repository" };
  return [
    // The row of tabs asks for the file: the tasks of this menu stop when it closes.
    [item("New terminal", ICON.terminal, "tab.new", { space: tab.space?.id }), item("Open file…", ICON.file, "workbench-tabs.open-file")],
    agentsOf(tab),
    [item("New space", ICON.add, "space.new"), { ...item("New worktree…", ICON.newWorktree, "workbench-spaces.new-worktree"), ...worktree }, { ...item("Open worktree…", ICON.checkout, "workbench-spaces.open-worktree"), ...worktree }],
  ];
}
