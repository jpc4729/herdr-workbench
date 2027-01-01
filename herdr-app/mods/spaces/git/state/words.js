// What Git actions say to the user: the question before one, and the notice after it.
import { GIT_ACTIONS } from "../../../../shared/git/menu.js";
import { commits } from "../../../../shared/git/transfers.js";
import { agentLine, firstLines } from "../../../../shared/window/ask.js";
import { shortName } from "../../../../shared/words.js";

/** @import { Action } from "../../../../shared/git/menu.js" */
/** @import { Question } from "../../../../shared/window/ask.js" */
/** @import { LiveAgent } from "../../model/places.js" */
/** @import { Config, Git } from "../model/commands.js" */

/** @type {Record<string, string>} the main button of the question before each action */
const ANYWAY = { pull: "Pull anyway", sync: "Sync anyway", stash: "Stash anyway", pop: "Pop stash anyway", "abort-merge": "Abort merge", "abort-rebase": "Abort rebase" };

/** @param {LiveAgent[]} agents */
export const agentLines = (agents) => agents.map((agent) => agentLine(agent));

/**
 * The question before an action, without its command. `op` is pull, sync, stash, pop, abort-merge or abort-rebase, and `agents` work or wait in the checkout.
 * @param {string} op @param {{ label: string, shownPath: string, git: Git, config: Config, agents: LiveAgent[] }} context @returns {Omit<Question, "command">}
 */
export function confirmText(op, { label, shownPath, git, config, agents }) {
  const stopped = op.startsWith("abort-") ? op.slice("abort-".length) : null, name = shortName(label);
  /** @type {Record<string, string>} */
  const titles = { pull: `Pull into ${name}`, sync: `Sync ${name}`, stash: `Stash the changes in ${name}`, pop: `Pop the stash into ${name}` };
  const what = stopped ? `Abort the ${stopped} in ${name}` : titles[op];
  const incoming = `${git.behind ? commits(git.behind) : "new commits"} from ${git.upstream}`;
  const joins = config.rebase ? `Rebases your commits onto ${incoming} in ${shownPath}` : `Merges ${incoming} into ${shownPath}`;
  /** @type {Record<string, string>} */
  const details = {
    pull: `${joins}.`,
    sync: `${joins}, then pushes.`,
    stash: `Takes the changes to tracked files out of ${shownPath}.`,
    pop: `Puts the newest stash back into ${shownPath}.`,
  };
  const open = agents.length === 1 ? "1 agent is open" : `${agents.length} agents are open`;
  return {
    title: agents.length ? `${what} while ${open} there?` : `${what}?`,
    detail: stopped ? `Puts ${shownPath} back as it was before the ${stopped} and drops the conflict fixes made so far.` : details[op],
    lines: firstLines(agentLines(agents)),
    verb: ANYWAY[op],
    destructive: Boolean(stopped),
  };
}

/** The title when an action cannot run or failed, such as “Cannot pop stash in main: no stash”. An abort names what stopped. @param {string} op @param {string} label @param {string} [reason] a short one @param {string | null} [stopped] */
export function cannotTitle(op, label, reason = "", stopped = null) {
  const verb = op.startsWith("abort") ? ["abort", stopped ?? op.split("-")[1]].filter(Boolean).join(" ")
    : op in GIT_ACTIONS ? GIT_ACTIONS[/** @type {keyof typeof GIT_ACTIONS} */ (op)].label.toLowerCase() : op;
  return `Cannot ${verb} ${op === "remove" || op === "delete" ? "" : "in "}${label}${reason ? `: ${reason}` : ""}`;
}

/** The warning about an action that is off. The body is the reason in full, unless the title already says it. @param {string} op @param {string} label @param {Action} action @param {string | null} [stopped] */
export const offWarning = (op, label, { tip, hint }, stopped = null) =>
  ({ title: cannotTitle(op, label, hint, stopped), body: tip.toLowerCase() === hint.toLowerCase() ? undefined : tip });

/** The notice after an action that worked. `pulled` and `pushed` count the commits that came in and went out, and `published` is a branch without an upstream, `known` if the remote had it. @param {string} op @param {string} label @param {{ pulled?: number, pushed?: number, published?: { remote: string, branch: string, known: boolean } | null }} [counts] */
export function doneToast(op, label, { pulled = 0, pushed = 0, published = null } = {}) {
  const pull = pulled ? `Pulled ${commits(pulled)} into ${label}` : `${label} was already up to date`;
  /** @type {Record<string, string>} */
  const titles = {
    fetch: `Fetched ${label}`, pull, push: published ? `${published.known ? "Pushed" : "Published"} ${published.branch} to ${published.remote}` : `Pushed ${commits(pushed)} from ${label}`,
    sync: pushed ? `Synced ${label}: ${pulled ? `pulled ${commits(pulled)}, ` : ""}pushed ${commits(pushed)}` : pull,
    stash: `Stashed the changes in ${label}`, pop: `Popped the stash into ${label}`,
  };
  return titles[op] ?? `Aborted the ${op.split("-")[1]} in ${label}`;
}
