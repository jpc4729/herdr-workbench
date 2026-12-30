// The agents that work or wait in a checkout. A Git action changes the files below them, so a question names them, and a
// commit or a removal waits for them.
import { spaces } from "herdr";
import { agentLine } from "../../../shared/ask.js";
import { liveAgents } from "../list/model.js";
import { terminalList } from "../list/sessions.js";
import { Refusal } from "../toasts.js";
import { runGit } from "./io.js";
import { GIT_DIR_ARGS } from "./commands.js";

/** @import { Git } from "./commands.js" */
/** @import { GitEngine } from "./engine.js" */
/** @import { Item, LiveAgent } from "../list/model.js" */
/** `above`: the folder of the terminal, if the checkout is only below it. `cwd` is then the path of the checkout in that folder, which can go through a link. @typedef {{ above?: string, cwd?: string }} Above */

/** @param {LiveAgent[]} agents */
export const agentLines = (agents) => agents.map(({ program, title, status }) => agentLine({ program: program ?? "An agent", title: title === program ? "" : title, status }));

/** @param {string} dir */
const slash = (dir) => dir.endsWith("/") ? dir : `${dir}/`;
/** Whether a folder is another one or below it. @param {string | null | undefined} dir @param {string} top */
const within = (dir, top) => Boolean(dir) && slash(dir).startsWith(slash(top));

/** The live terminals of this computer with an agent that works or waits, also one with neither a pane nor a parent in Spaces. @returns {LiveAgent[]} */
const busyTerminals = () => terminalList().filter((t) => !t.machine && t.state === "live" && (t.status === "working" || t.status === "blocked") && t.cwd)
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
  for (const row of items.flatMap(({ group, place }) => group?.places ?? [place])) {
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
  above ? busyTerminals().filter((t) => within(t.cwd, above) && [path, cwd].some((to) => to && within(to, t.cwd))) : [];

/** Reads no Git, so that a removal can check once more right before it runs. @param {string} path @param {LiveAgent[]} [agents] those that are known */
export function checkTerminals(path, agents = []) {
  const all = agents.length ? agents : busyTerminals().filter((t) => within(t.cwd, path));
  if (all.length) throw new Refusal(all.length === 1 ? "an agent works or waits there" : `${all.length} agents work or wait there`, agentLines(all).join("\n"));
}

/** Refuses while an agent works or waits in the checkout or in a folder below it, whose spaces a removal closes too. @param {GitEngine} engine @param {string} path @param {string} gitDir */
export async function refuseWorking(engine, path, gitDir) {
  checkTerminals(path, await agentsIn(engine.git, engine.sidebar(spaces()).items, path, gitDir, true));
}
