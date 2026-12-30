// The question before a write that can lose work, and the agents that it names.
import { openOverlay, panes, terminals } from "herdr";

export const MOD = "workbench-changes";
export const CONFIRM_TIME = 60000; // a question answered later than this does nothing

/** One line, whatever is in a name. @param {string} text */
export const flat = (text) => text.replace(/[\r\n\t]/g, " ");
/** @param {number} n */
export const agentCount = (n) => n === 1 ? "1 agent works" : `${n} agents work`;

/**
 * The agents that work or wait in a checkout. `cwd` is another way to its folder, such as through a link. `above` is
 * the folder of the terminal, if the checkout is only one of the repositories below it. An agent there can edit them all.
 * @param {{ root: string, on: string | null, cwd?: string, above?: string }} checkout @param {boolean} [all] also the ones without a pane
 */
export function agentsIn({ root, on, cwd, above }, all = true) {
  /** @type {Map<string, string>} */
  const found = new Map();
  /** @param {string} dir */
  const slash = (dir) => dir.endsWith("/") ? dir : `${dir}/`;
  /** @param {string} dir */
  const inside = (dir) => Boolean(dir) && ([root, cwd].some((top) => top && slash(dir).startsWith(slash(top)))
    || Boolean(above) && slash(dir).startsWith(slash(above)) && slash(cwd).startsWith(slash(dir)));
  /** @param {string} status */
  const busy = (status) => status === "working" || status === "blocked";
  /** @param {string} address */
  const machineOf = (address) => address.includes("/") ? address.split("/")[0] : null;
  for (const p of panes()) if (p.terminal && busy(p.status) && machineOf(p.terminal) === on && inside(p.cwd)) found.set(p.terminal, p.name || p.title || p.terminal);
  // Herdr redraws a panel that reads the terminals at each new selection, so render() asks only for the panes.
  if (all) for (const k of terminals()) if (k.state === "live" && busy(k.status) && (k.machine || null) === on && inside(k.cwd) && !found.has(k.address)) found.set(k.address, k.title || k.address);
  return [...found.values()].map(flat);
}

/**
 * Asks through workbench-confirm. Returns the command that a yes sends to this copy of the mod.
 * @param {{ title: string, detail: string, verb: string, lines?: string[], destructive?: boolean }} question @param {string[]} agents
 */
export function ask({ lines = [], ...question }, agents) {
  const command = `yes-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const all = [...lines, ...agents.length ? [`${agentCount(agents.length)} here:`, ...agents.slice(0, 5)] : []];
  openOverlay({ mod: "workbench-confirm", kind: "dialog", width: 460, height: 210 + 27 * all.length, props: { ...question, lines: all, command: { name: `${MOD}.${command}` } } });
  return command;
}
