// The Git actions of a checkout: which ones can run now and why not, and what the menu, the question before one and its
// toast say.
import { firstLines, shortName } from "../../../shared/ask.js";
import { GIT_ACTIONS } from "../../../shared/git/menu.js";
import { capital } from "../toasts.js";
import { agentLines } from "./agents.js";
import { stashBranch } from "./commands.js";

/** @import { Question } from "../../../shared/ask.js" */
/** @import { Action } from "../../../shared/git/menu.js" */
/** @import { Config, Facts, Git, Operation } from "./commands.js" */
/** @import { LiveAgent } from "../list/model.js" */
/** @typedef {Record<string, Action>} Actions */

// The names of the actions, which a warning uses too, are in shared/git/menu.js.
/** @type {Record<string, string>} the main button of the question before each action */
const ANYWAY = { pull: "Pull anyway", sync: "Sync anyway", stash: "Stash anyway", pop: "Pop stash anyway", "abort-merge": "Abort merge", "abort-rebase": "Abort rebase" };

/** @param {number} n */
const commits = (n) => `${n} ${n === 1 ? "commit" : "commits"}`;

// The count chip's tooltip, such as "1 commit to push to origin/main, 3
// commits to pull, as of the last fetch".
/** @param {Git} git */
export function countTip(git) {
  const push = git.ahead ? [`${commits(git.ahead)} to push to ${git.upstream}`] : [];
  const pull = git.behind ? [`${commits(git.behind)} to pull${git.ahead ? "" : ` from ${git.upstream}`}`] : [];
  return `${[...push, ...pull].join(", ")}, as of the last fetch`;
}

/** @type {Record<string, string>} */
const VERBS = { finish: "commit", fetch: "fetch", pull: "pull", push: "push", sync: "sync", stash: "stash", pop: "pop", remove: "worktree removal", "delete-remote": "remote branch deletion" };
/** @type {Record<string, string>} */
const ING = { finish: "Committing", fetch: "Fetching", pull: "Pulling", push: "Pushing", sync: "Syncing", stash: "Stashing", pop: "Popping the stash", "abort-merge": "Aborting the merge", "abort-rebase": "Aborting the rebase" };

/** Such as “Merge stopped: 1 file with conflicts”, whoever started it. @param {{ op: string, files: number }} conflict */
const stoppedTip = ({ op, files }) => `${capital(op)} ${files ? `stopped: ${files} ${files === 1 ? "file" : "files"} with conflicts` : "not finished, with no conflicts left"}`;

/** Why the checkout cannot pull or push, or null. @param {Git} git */
function upstreamProblem(git) {
  if (git.conflict) return { tip: stoppedTip(git.conflict), hint: git.conflict.files ? "conflicts" : "not finished" };
  if (git.detached) return { tip: "Detached HEAD: not on a branch", hint: "detached HEAD" };
  if (!git.upstream) return { tip: `${git.branch} has no upstream branch`, hint: "no upstream" };
  if (git.gone) return { tip: `${git.upstream} was deleted upstream`, hint: "upstream deleted" };
  return null;
}

// What each git action of a checkout can do now. `s` holds `git`, its
// gitState with `conflict` ({ op, files } or null); `config`, its repo's
// repoConfig; `net`, its repo's network operation { op, path } or null;
// `busy`, the local operation running in the checkout or null; `stashing`, its
// repo's running stash or pop { op, path } or null, as refs/stash is shared by
// the repo's checkouts; `path`, the checkout; `repo`, its repo's name;
// `facts`, { dirty, stash } or null before they load; and `fetchedAgo`, when
// its repo last fetched, or null. Each action is { enabled, busy, tip, hint }:
// `busy` while it runs, `tip` its tooltip and screen reader label, `hint` the
// menu's right-hand text.
/** @param {{git: Git, config: Config, net: Operation, busy: string, stashing?: Operation, path: string, repo: string, facts: Facts, fetchedAgo: string}} state @returns {Actions} */
export function gitActions({ git, config, net, busy, stashing = null, path, repo, facts, fetchedAgo }) {
  const problem = upstreamProblem(git);
  const up = git.upstream;
  const mine = net && (net.gitDir ? net.gitDir === git.gitDir : net.path === path);
  const waiting = net ? `Waiting for ${VERBS[net.op] ?? net.op}` : busy ? `${ING[busy]}…` : null;
  /** @param {string} tip @param {string} hint */
  const off = (tip, hint = tip) => ({ enabled: false, busy: false, tip, hint });
  /** @param {string} tip @param {string} hint */
  const on = (tip, hint = "") => ({ enabled: true, busy: false, tip, hint });
  /** @param {string} op */
  const running = (op) => ({ enabled: false, busy: true, tip: `${ING[op]}${op === "fetch" ? ` ${repo}` : up ? ` ${op === "push" ? "to" : "from"} ${up}` : ""}`, hint: "running" });

  let pull;
  if (mine && (net.op === "pull" || net.op === "sync")) pull = running(net.op);
  else if (problem) pull = off(problem.tip, problem.hint);
  else if (waiting) pull = off(waiting, "busy");
  else if (git.behind && git.ahead && config.ffOnly) {
    const n = git.ahead === 1 ? "1 local commit isn't" : `${git.ahead} local commits aren't`;
    pull = off(`Cannot fast-forward: ${n} on ${up}. Change the pull strategy in the Git settings.`, "cannot fast-forward");
  } else if (git.behind) pull = on(`Pull ${commits(git.behind)} from ${up}`, `↓${git.behind}`);
  else if (git.ahead) pull = on(`Nothing to pull as of last fetch · ${git.ahead} to push`);
  else pull = on(`Up to date with ${up} as of last fetch${fetchedAgo ? `, ${fetchedAgo}` : ""}`);

  const noTarget = off("The upstream is not a remote branch.", "no remote branch");
  let push;
  if (mine && net.op === "push") push = running("push");
  else if (problem && (up || !git.publish || git.conflict)) push = off(problem.tip, problem.hint);
  else if (git.publish?.block) push = off(git.publish.block, problem.hint);
  else if (waiting) push = off(waiting, "busy");
  else if (git.publish) push = on(`Publish ${git.branch} to ${git.publish.remote} as a new branch`, "publish");
  else if (!git.pushTarget) push = noTarget;
  else if (!git.ahead) push = off("Nothing to push", "nothing to push");
  else if (git.behind) push = off(`Pull first: ${up} has ${commits(git.behind)} this branch lacks`, "pull first");
  else push = on(`Push ${commits(git.ahead)} to ${up}`, `↑${git.ahead}`);

  let fetch;
  if (net?.op === "fetch") fetch = running("fetch");
  else if (net) fetch = off(waiting, "busy");
  else fetch = on(`Fetch ${repo}`);

  const sync = pull.busy && net.op === "sync" ? pull
    : pull.enabled && !git.pushTarget ? noTarget
    : pull.enabled ? on(`Pull from ${up}, then push if the pull works`, [git.ahead && `↑${git.ahead}`, git.behind && `↓${git.behind}`].filter(Boolean).join(" "))
    : off(pull.tip, pull.hint);

  /** @param {string} op */
  const local = (op) => (busy === op ? { ...running(op), tip: `${ING[op]}…` } : null);
  const sibling = stashing && stashing.path !== path ? `${ING[stashing.op]} in another checkout of ${repo}…` : null;
  let stash = local("stash");
  if (!stash) {
    if (git.conflict) stash = off(problem.tip, problem.hint);
    else if (mine || busy) stash = off(waiting, "busy");
    else if (sibling) stash = off(sibling, "busy");
    else if (!facts) stash = off("Checking for changes…", "checking");
    else if (!facts.dirty) stash = off("No changes to stash", "clean");
    else stash = on("Stash the changes to tracked files");
  }
  let pop = local("pop");
  if (!pop) {
    const from = stashBranch(facts?.stash);
    if (git.conflict) pop = off(problem.tip, problem.hint);
    else if (mine || busy) pop = off(waiting, "busy");
    else if (sibling) pop = off(sibling, "busy");
    else if (!facts) pop = off("Checking the stash…", "checking");
    else if (!facts.stash) pop = off("No stash", "no stash");
    else if (git.detached || from !== git.branch) pop = off(`The newest stash is from ${from ?? "another checkout"}`, `newest stash is from ${from ?? "elsewhere"}`);
    else pop = on(`Pop the newest stash: ${facts.stash}`);
  }
  const abortOp = git.conflict ? `abort-${git.conflict.op}` : null;
  const abort = !abortOp ? null : local(abortOp) ?? (mine || busy ? off(waiting, "busy") : on(`Abort the ${git.conflict.op} and go back to how it was before`));
  const finish = busy === "finish" ? { ...running("finish"), tip: net?.progress ?? "Committing…" }
    : net || busy || stashing ? off(waiting ?? sibling ?? "Waiting for Git", "busy")
    : git.conflict || git.detached ? off(problem.tip, problem.hint)
    : on("Review changes to commit");
  return { finish, pull, push, fetch, sync, stash, pop, abort };
}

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

/** The notice after an action that worked. `pulled` and `pushed` count the commits that came in and went out, and `published` is the remote that got a new branch. @param {string} op @param {string} label @param {{ pulled?: number, pushed?: number, published?: string }} [counts] */
export function doneToast(op, label, { pulled = 0, pushed = 0, published = "" } = {}) {
  const pull = pulled ? `Pulled ${commits(pulled)} into ${label}` : `${label} was already up to date`;
  /** @type {Record<string, string>} */
  const titles = {
    fetch: `Fetched ${label}`, pull, push: published ? `Published ${label} to ${published}` : `Pushed ${commits(pushed)} from ${label}`,
    sync: pushed ? `Synced ${label}: ${pulled ? `pulled ${commits(pulled)}, ` : ""}pushed ${commits(pushed)}` : pull,
    stash: `Stashed the changes in ${label}`, pop: `Popped the stash into ${label}`,
  };
  return titles[op] ?? `Aborted the ${op.split("-")[1]} in ${label}`;
}
