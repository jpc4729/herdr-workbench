// The agents that work or wait in a checkout. A Git action changes the files below them, so a question names them, and a
// commit or a removal waits for them.
import { liveAgents, placesOf } from "../../model/places.js";
import { terminalList } from "../../state/sidebar.js";
import { Refusal } from "../../model/toasts.js";
import { holds, isBusy } from "../../../../shared/git/agents.js";
import { within } from "../../../../shared/paths.js";
import { runGit } from "../data/git.js";
import { GIT_DIR_ARGS } from "../model/commands.js";
import { agentLines } from "./words.js";

/** @import { Git } from "../model/commands.js" */
/** @import { GitEngine } from "./engine.js" */
/** @import { Item } from "../../model/sidebar.js" */
/** @import { LiveAgent } from "../../model/places.js" */
/** `above`: the folder of the terminal, if the checkout is only below it. `cwd` is then the path of the checkout in that folder, which can go through a link. @typedef {{ above?: string, cwd?: string }} Above */

/** The live terminals of this computer with an agent that works or waits, also one with neither a pane nor a parent in Spaces. @returns {LiveAgent[]} */
const busyTerminals = () => terminalList().filter((t) => !t.machine && t.state === "live" && isBusy(t.status) && t.cwd)
  .map((t) => ({ path: t.cwd, cwd: t.cwd, status: /** @type {LiveAgent["status"]} */ (t.status), title: t.title ?? "", program: t.program?.name ?? null, terminal: t.address }));

/** The Git folder of the checkout with a folder, or null outside Git. The palette also works while the sidebar is closed and reads nothing. @param {Map<string, Git>} known @param {string} path */
async function checkoutDir(known, path) {
  if (known.has(path)) return known.get(path)?.gitDir;
  const read = await runGit(path, GIT_DIR_ARGS);
  if (read.code === 0) return read.stdout.replace(/\n$/, "");
  if (/not a git repository/i.test(read.stderr)) return null;
  throw new Error(`Cannot check the agents in ${path}.`);
}

/**
 * The agents in the checkout `path` with the Git folder `gitDir`. Named spaces can put folders of one checkout on different rows. With `below`, an agent in a
 * folder under it counts too, as in a repo nested there or in a worktree inside its own checkout, whose agents are on the row of the checkout.
 * @param {Map<string, Git>} known what the sidebar read of each row @param {Item[]} items @param {string} path @param {string} gitDir @param {boolean} [below]
 */
export async function agentsIn(known, items, path, gitDir, below = false) {
  const agents = [], matches = new Map([[path, true]]);
  /** @param {string} dir */
  const under = (dir) => below && within(dir, path);
  for (const row of placesOf(items)) {
    for (const agent of liveAgents(row)) {
      if (under(agent.cwd)) { agents.push(agent); continue; }
      if (!matches.has(agent.path)) matches.set(agent.path, under(agent.path) || await checkoutDir(known, agent.path) === gitDir);
      if (matches.get(agent.path)) agents.push(agent);
    }
  }
  return agents;
}

/** The agents in the folder above a checkout: they can edit it, but the sidebar does not count them there. @param {Above} selected @param {string} path */
export const agentsAbove = ({ above, cwd }, path) =>
  above ? busyTerminals().filter((t) => holds(t.cwd, above, [path, cwd])) : [];

/** Reads no Git, so that a removal can check once more right before it runs. @param {string} path @param {LiveAgent[]} [agents] those that are known */
export function checkTerminals(path, agents = []) {
  const all = agents.length ? agents : busyTerminals().filter((t) => within(t.cwd, path));
  if (all.length) throw new Refusal(all.length === 1 ? "an agent works or waits there" : `${all.length} agents work or wait there`, agentLines(all).join("\n"));
}

/** Refuses while an agent works or waits in the checkout or in a folder below it, whose spaces a removal closes too. @param {GitEngine} engine @param {string} path @param {string} gitDir */
export async function refuseWorking(engine, path, gitDir) {
  checkTerminals(path, await agentsIn(engine.git, engine.sidebar().items, path, gitDir, true));
}
