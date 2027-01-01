// The agents that Herdr knows on each computer. The last list shows at once while Herdr looks again. Herdr's own menu shares it.
import { knownAgents } from "herdr";
import { setEntry, tableOf } from "../table.js";

/** @import { Context } from "gpui-kit" */
/** @import { KnownAgent } from "../tools.js" */

const KNOWN = "new-menu.agents";

export class AgentList {
  /** @type {"checking" | "done" | "failed"} */
  check = "checking";
  /** The last look, whose answer counts. @type {symbol | null} */
  look = null;

  /** @param {string} machine */
  constructor(machine) {
    this.machine = machine;
  }

  /** Also those that are not installed. None before the first answer. @returns {KnownAgent[]} */
  get agents() {
    return tableOf(KNOWN)[this.machine] ?? [];
  }

  /** @param {Context} cx */
  find(cx) {
    const look = this.look = Symbol();
    this.check = "checking";
    cx.notify();
    cx.spawn(async (cx) => {
      let agents = null;
      try { agents = await knownAgents({ on: this.machine || null }); } catch { /* the check says it */ }
      if (this.look !== look) return;
      // A shared value draws each mod again, so only a new list goes there.
      if (agents && JSON.stringify(agents) !== JSON.stringify(tableOf(KNOWN)[this.machine])) setEntry(KNOWN, this.machine, agents);
      this.check = agents ? "done" : "failed";
      cx.notify();
    });
  }
}

/** One for each computer. @type {Map<string, AgentList>} */
const lists = new Map();

/** @param {string} machine "" for this computer */
export function agentsOn(machine) {
  const list = lists.get(machine) ?? new AgentList(machine);
  lists.set(machine, list);
  return list;
}
