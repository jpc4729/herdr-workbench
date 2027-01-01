// The rows of a menu that start an agent.
import { ICON } from "../ui/icon.js";
import { menuLogo } from "../ui/icons/status.js";

/** @import { Group, Item } from "../ui/layout/menu.js" */
/** @import { KnownAgent } from "../tools.js" */
/** @import { AgentList } from "./agents.js" */

const MISSING = 2; // how many agents show that are not installed

/** @param {KnownAgent} agent @param {Omit<Item, "icon">} item @returns {Item} */
export const agentItem = (agent, item) => ({ ...item, icon: menuLogo(agent) });

/** The installed agents, as `itemsOf` gives them, and what the user can do about the others. @param {AgentList} list @param {(agent: KnownAgent) => Item[]} itemsOf @returns {Group} */
export function agentGroup(list, itemsOf) {
  const { agents, check } = list, heading = { heading: "Start an agent" };
  const installed = agents.filter((agent) => agent.installed).flatMap(itemsOf);
  if (check === "failed") return [heading, ...installed, { heading: "Cannot check which agents are installed" }, { label: "Try again", icon: ICON.refresh, stays: true, run: (cx) => list.find(cx) }];
  if (!agents.length) return [heading, { heading: check === "done" ? "No agent is installed" : "Checking which agents are installed…" }];
  const missing = agents.filter((agent) => !agent.installed).slice(0, MISSING);
  return [heading, ...installed, ...missing.map((agent) => agentItem(agent, { id: agent.key, label: agent.name, hint: "Not installed", off: `Install ${agent.name} to use it here`, run() {} }))];
}
