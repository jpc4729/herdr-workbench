// The Git actions of a checkout: which ones can run now, and why not.
import { branchProblem, can as on, cannot as off, commits, transfers } from "../../../../shared/git/transfers.js";
import { stashBranch } from "./commands.js";

/** @import { Action } from "../../../../shared/git/menu.js" */
/** @import { Config, Facts, Git, Operation } from "./commands.js" */
/** @typedef {Record<string, Action>} Actions */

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
  const problem = branchProblem(git), could = transfers(git, { ffOnly: config.ffOnly, fetchedAgo });
  const up = git.upstream;
  const mine = net && (net.gitDir ? net.gitDir === git.gitDir : net.path === path);
  const waiting = net ? `Waiting for ${VERBS[net.op] ?? net.op}` : busy ? `${ING[busy]}…` : null;
  /** @param {string} op */
  const running = (op) => ({ enabled: false, busy: true, tip: `${ING[op]}${op === "fetch" ? ` ${repo}` : up ? ` ${op === "push" ? "to" : "from"} ${up}` : ""}`, hint: "running" });
  /** What cannot run at all says why, also while something else runs. @param {Action} action */
  const free = (action) => waiting && action.enabled ? off(waiting, "busy") : action;

  const pull = mine && (net.op === "pull" || net.op === "sync") ? running(net.op) : free(could.pull);
  const push = mine && net.op === "push" ? running("push") : free(could.push);
  const sync = mine && net.op === "sync" ? running("sync") : free(could.sync);
  const fetch = net?.op === "fetch" ? running("fetch") : net ? off(waiting, "busy") : on(`Fetch ${repo}`);

  /** @param {string} op */
  const local = (op) => (busy === op ? { ...running(op), tip: `${ING[op]}…` } : null);
  const sibling = stashing && stashing.path !== path ? `${ING[stashing.op]} in another checkout of ${repo}…` : null;
  let stash = local("stash");
  if (!stash) {
    if (git.conflict) stash = problem;
    else if (mine || busy) stash = off(waiting, "busy");
    else if (sibling) stash = off(sibling, "busy");
    else if (!facts) stash = off("Checking for changes…", "checking");
    else if (!facts.dirty) stash = off("No changes to stash", "clean");
    else stash = on("Stash the changes to tracked files");
  }
  let pop = local("pop");
  if (!pop) {
    const from = stashBranch(facts?.stash);
    if (git.conflict) pop = problem;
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
    : problem ?? on("Review changes to commit");
  return { finish, pull, push, fetch, sync, stash, pop, abort };
}
