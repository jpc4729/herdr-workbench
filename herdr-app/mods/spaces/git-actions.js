// The Git actions of a checkout: which ones can run now and why not, and what the menu, the question before one and its
// toast say.
import { stashBranch } from "./git-commands.js";

/** @import { Config, Facts, Git, Operation } from "./git-commands.js" */
/** @import { LiveAgent } from "./model.js" */
/** @typedef {{enabled: boolean, busy: boolean, tip: string, hint: string, checked?: boolean}} Action */
/** @typedef {Record<string, Action>} Actions */

// The same symbols as the herdr TUI: they differ by shape, not only by color.
/** @type {Record<string, string>} */
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
/** @param {string} s */
export const icon = (s) => ICON[s] ?? "·";

// The git actions' labels, one per action: the checkout menu shows them, the
// palette's "Git: …" entries in mod.json use the same words after their area,
// and a warning names the action by them.
/** @type {Record<string, string>} */
export const GIT_LABEL = { fetch: "Fetch all remotes", pull: "Pull", push: "Push", sync: "Sync", stash: "Stash changes", pop: "Pop stash" };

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

// Why the checkout `git` (with `conflict`) cannot pull or push: its pull
// tooltip and a short hint, or null when it can.
/** @param {Git} git */
function upstreamProblem(git) {
  if (git.conflict) return { tip: `Pull stopped with conflicts in ${git.conflict.files} ${git.conflict.files === 1 ? "file" : "files"}`, hint: "conflicts" };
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
    pull = off(`Can't fast-forward: ${n} on ${up}. Change the pull strategy in the Git dialog.`, "can't fast-forward");
  } else if (git.behind) pull = on(`Pull ${commits(git.behind)} from ${up}`, `↓${git.behind}`);
  else if (git.ahead) pull = on(`Nothing to pull as of last fetch · ${git.ahead} to push`);
  else pull = on(`Up to date with ${up} as of last fetch${fetchedAgo ? `, ${fetchedAgo}` : ""}`);

  const noTarget = off("The upstream is not a remote branch.", "no remote branch");
  let push;
  if (mine && net.op === "push") push = running("push");
  else if (problem) push = off(problem.tip, problem.hint);
  else if (waiting) push = off(waiting, "busy");
  else if (!git.pushTarget) push = noTarget;
  else if (!git.ahead) push = off("Nothing to push", "nothing to push");
  else if (git.behind) push = off(`Pull first: ${up} has ${commits(git.behind)} this branch lacks`, "pull first");
  else push = on(`Push ${commits(git.ahead)} to ${up}`, `↑${git.ahead}`);

  let fetch;
  if (net?.op === "fetch") fetch = running("fetch");
  else if (git.conflict) fetch = off(problem.tip, problem.hint);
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
  const abort = !abortOp ? null : local(abortOp) ?? (mine || busy ? off(waiting, "busy") : on(`Abort the ${git.conflict.op} and go back to before the pull`));
  const finish = busy === "finish" ? { ...running("finish"), tip: net?.progress ?? "Committing…" }
    : net || busy || stashing ? off(waiting ?? sibling ?? "Waiting for Git", "busy")
    : git.conflict || git.detached ? off(problem.tip, problem.hint)
    : on("Review changes to commit");
  return { finish, pull, push, fetch, sync, stash, pop, abort };
}

// One line per agent of liveAgents, such as "◐ Fix".
/** @param {LiveAgent[]} agents */
export const agentLines = (agents) => agents.map((a) => `${icon(a.status)} ${a.title}`);

// The primary button of the confirm before each op.
/** @type {Record<string, string>} */
const CONFIRM_VERB = { pull: "Pull anyway", sync: "Sync anyway", stash: "Stash anyway", pop: "Pop stash anyway", "abort-merge": "Abort merge", "abort-rebase": "Abort rebase" };

// The workbench-confirm dialog's props, but its command, before `op` (pull, sync,
// stash, pop, abort-merge or abort-rebase) in the checkout `label` at
// `shownPath` while `agents` (liveAgents', maybe none) work there: the title
// asks, the detail says what runs in one sentence, a line names each agent,
// and the verb names the primary button, in the blocked color for an abort,
// which drops the conflict fixes. `git` is its gitState and `config` its
// repo's repoConfig.
/** @param {string} op @param {{label: string, shownPath: string, git: Git, config: Config, agents: LiveAgent[]}} context */
export function confirmText(op, { label, shownPath, git, config, agents }) {
  const n = agents.length === 1 ? "1 agent works" : `${agents.length} agents work`;
  const stopped = op.startsWith("abort-") ? op.slice("abort-".length) : null;
  /** @type {Record<string, string>} */
  const titles = {
    pull: `Pull into ${label}`,
    sync: `Sync ${label}`,
    stash: `Stash the changes in ${label}`,
    pop: `Pop the stash into ${label}`,
  };
  const what = stopped ? `Abort the ${stopped} in ${label}` : titles[op];
  const incoming = git.behind ? commits(git.behind) : "new commits";
  /** @type {Record<string, string>} */
  const details = {
    pull: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}.`,
    sync: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}, then pushes.`,
    stash: `Takes the changes to tracked files out of ${shownPath}.`,
    pop: `Puts the newest stash back into ${shownPath}.`,
  };
  const does = stopped ? `Puts ${shownPath} back as it was before the ${stopped} and drops the conflict fixes made so far.` : details[op];
  return {
    title: agents.length ? `${what} while ${n} there?` : `${what}?`,
    detail: does,
    lines: agentLines(agents),
    verb: CONFIRM_VERB[op],
    destructive: Boolean(stopped),
  };
}

// A warning's title when the git action `name` can't run in the checkout
// `label`, such as "Can't pop stash in main: no stash", with `reason`, a short
// one, when there is one. An abort names what stopped, `stopped`.
/** @param {string} name @param {string} label @param {string} reason @param {string} stopped */
export function cantTitle(name, label, reason = "", stopped = null) {
  const verb = name === "abort" ? ["abort", stopped].filter(Boolean).join(" ") : GIT_LABEL[name]?.toLowerCase() ?? name;
  return `Can't ${verb} in ${label}${reason ? `: ${reason}` : ""}`;
}

// The warning when the action `name` is off in `label`, by its gitActions'
// `tip` and `hint`: the hint ends the title, and the tip is the body unless it
// only repeats the hint.
/** @param {string} name @param {string} label @param {Action} reason @param {string} [stopped] */
export const offWarning = (name, label, { tip, hint }, stopped = null) =>
  ({ title: cantTitle(name, label, hint, stopped), body: tip.toLowerCase() === hint.toLowerCase() ? undefined : tip });

// The toast after `op` worked in `label`, or null for none: `pulled` and
// `pushed` count the commits that came in and went out.
/** @param {string} op @param {string} label @param {{pulled?: number, pushed?: number}} [counts] */
export function doneToast(op, label, { pulled = 0, pushed = 0 } = {}) {
  if (op === "fetch") return `Fetched ${label}`;
  const into = pulled ? `Pulled ${commits(pulled)} into ${label}` : `${label} was already up to date`;
  if (op === "pull") return into;
  if (op === "push") return `Pushed ${commits(pushed)} from ${label}`;
  if (op === "sync") return pushed ? `Synced ${label}: ${pulled ? `pulled ${commits(pulled)}, ` : ""}pushed ${commits(pushed)}` : into;
  return null;
}
