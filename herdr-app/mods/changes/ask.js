// The question before a write that can lose work, and the agents that it names.
import { panes, terminals } from "herdr";
import { agentLine, askFirst, firstLines } from "../../shared/ask.js";

/** @import { Context } from "gpui-kit" */
/** @import { Question } from "../../shared/ask.js" */
/** What a yes to the open question does, until when, and whether it still can. @typedef {{ command: string, act: (cx: Context) => void, until: number, holds: () => boolean }} Pending */

export const MOD = "workbench-changes";
const CONFIRM_TIME = 60000; // a question answered later than this does nothing
const AGENTS = 5; // the most that a question names

/** One line, whatever is in a name. @param {string} text */
export const flat = (text) => text.replace(/[\r\n\t]/g, " ");
/** @param {number} n */
export const agentCount = (n) => n === 1 ? "1 agent works" : `${n} agents work`;

/**
 * The agents that work or wait in a checkout. `cwd` is another way to its folder, such as through a link. `above` is
 * the folder of the terminal, if the checkout is only one of the repositories below it. An agent there can edit them all.
 * Each one is a line for a question, such as “Claude Code, “Fix rounding”, is working”.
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
  /** @param {string} address @param {{ program?: { name: string } | null, status: string }} agent @param {string} title */
  const add = (address, { program, status }, title) => found.set(address, flat(agentLine({ program: program?.name ?? "An agent", title: title === program?.name ? "" : title, status })));
  for (const p of panes()) if (p.terminal && busy(p.status) && machineOf(p.terminal) === on && inside(p.cwd)) add(p.terminal, p, p.name || p.title);
  // Herdr redraws a panel that reads the terminals at each new selection, so render() asks only for the panes.
  if (all) for (const k of terminals()) if (k.state === "live" && busy(k.status) && (k.machine || null) === on && inside(k.cwd) && !found.has(k.address)) add(k.address, /** @type {any} */ (k), k.title);
  return [...found.values()];
}

/** The question that is open in workbench-confirm. Only the last one counts, and it has one answer. */
export class Asked {
  /** @type {Pending | null} */
  pending = null;

  /** @param {Omit<Question, "command">} question @param {string[]} agents from agentsIn @param {(cx: Context) => void} act @param {() => boolean} [holds] */
  ask({ lines = [], ...question }, agents, act, holds = () => true) {
    const command = `yes-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    askFirst({ ...question, lines: [...lines, ...firstLines(agents, AGENTS)], command: { name: `${MOD}.${command}` } });
    this.pending = { command, act, until: Date.now() + CONFIRM_TIME, holds };
  }

  /** Runs the yes, and gives what to say if it comes too late. @param {string} command @param {Context} cx */
  answer(command, cx) {
    if (command !== this.pending?.command) return "";
    const { act, until, holds } = this.pending;
    this.pending = null;
    if (Date.now() > until || !holds()) return "The question expired. Nothing changed.";
    act(cx);
    return "";
  }
}
