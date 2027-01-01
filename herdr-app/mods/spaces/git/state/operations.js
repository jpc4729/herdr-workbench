// The Git commands that write in a checkout, each under the locks of its repo, with one notice about how it ended. The
// engine checked the checkout and asked before it calls them.
import { appHome, notify, shared, window } from "herdr";
import { repoLabel } from "../../../../shared/paths.js";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { GIT_READS, autoFetchDue, fetchArgs, gitArgv, opArgs } from "../model/commands.js";
import { NET_TIMEOUT, checkStash, commitsIn, failedCommand, gitOf, headOf, runGit } from "../data/git.js";
import { follow } from "../data/publish.js";
import { checkNew, headsArgs, publishArgs } from "../model/publish.js";
import { doneToast } from "./words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Config, Facts, Git } from "../model/commands.js" */
/** @import { GitEngine } from "./engine.js" */

/** How often the sidebar looks for a repo whose auto-fetch is due. */
export const AUTOFETCH_TICK = 15_000;
const FETCH_AT_ONCE = 3; // repos that fetch on their own at the same time
// In ms: Git that takes longer fails. LOCAL is for a stash, a pop or an abort.
const FETCH_TIMEOUT = 60_000, LOCAL_TIMEOUT = 60_000;

/** @param {string} common @param {{ started?: number }} [last] */
const fetchDue = (common, last) => autoFetchDue(shared(`workbench-git.autofetch:${common}`), last?.started ?? 0, Date.now());

/** The commit may move during a pull, but its checkout and destination must not. @param {Git} a @param {Git} b */
export const sameTarget = (a, b) => a.gitDir === b.gitDir && a.branch === b.branch && a.upstream === b.upstream
  && a.publish?.remote === b.publish?.remote && a.pushTarget?.remote === b.pushTarget?.remote && a.pushTarget?.remoteRef === b.pushTarget?.remoteRef;

/** Fetches each repo on screen whose turn it is, while the window shows. @param {GitEngine} engine @param {Context} cx */
export function autoFetch(engine, cx) {
  if (!window()?.visible) return;
  for (const [path, git] of engine.git) {
    if (!git || !engine.configKnown.has(path) || !fetchDue(git.common, engine.fetched.get(git.common))) continue;
    cx.spawn((cx) => {
      if (engine.net.size < FETCH_AT_ONCE) return fetchRepo(engine, git.common, path, cx, true);
    });
  }
}

/**
 * Fetches the repo with the Git folder `common` in its checkout `path`, and reads its checkouts again. The error shows until the repo fetches or pulls again.
 * An `auto` fetch says only the first of several failures.
 * @param {GitEngine} engine @param {string} common @param {string} path @param {Context} cx @param {boolean} [auto]
 */
export async function fetchRepo(engine, common, path, cx, auto = false) {
  if (engine.net.has(common)) return;
  const started = Date.now(), last = engine.fetched.get(common);
  let r;
  engine.net.set(common, { op: "fetch", path });
  try {
    cx.notify();
    const config = await engine.configOf(path);
    if (auto) {
      // A folder can point to another repo since the sidebar last read it.
      const current = await runGit(path, GIT_READS.common).catch(/** @returns {null} */ () => null);
      if (current?.code !== 0 || current.stdout.replace(/\n$/, "") !== common) {
        engine.refreshGit([path], cx);
        return;
      }
      if (engine.configKnown.get(path) !== config || !window()?.visible || !fetchDue(common, last)) return;
    }
    r = await engine.runLogged(path, common, gitArgv(fetchArgs(config.ssh)), FETCH_TIMEOUT, cx);
  } finally {
    engine.net.delete(common);
    if (!r) cx.notify();
  }
  const ended = Date.now(), error = r.code === 0 ? null : gitError(r, "fetch"), label = repoLabel(path, common, appHome());
  engine.fetched.set(common, { started, ended, error, okAt: error ? last?.okAt : ended });
  if (error) {
    engine.noteFailure(path, common);
    if (!auto || !last?.error) engine.toastFailure("fetch", label, error);
  } else if (!auto) notify({ title: doneToast("fetch", label), level: "success" });
  // Only an action of the user should bypass the scan limit and the delay after a slow status.
  if (auto) engine.reads.queue(engine.checkoutsOf(common), "scan", cx);
  else engine.refreshRepo(common, cx, path);
  cx.notify();
}

/** @typedef {{ op: string, path: string, git: Git, config: Config, facts: Facts, label: string }} Job */
/** `step` is what ran last, for the message about a failure. `published` is what a branch without an upstream pushed, `known` if the remote had it, and `warning` what did not work after it. @typedef {{ r: import("herdr").ExecResult, step: string, pulled: number, pushed: number, published: { remote: string, branch: string, known: boolean } | null, warning?: string | null }} Outcome */

/** @param {GitEngine} engine @param {Job} job @param {Outcome} done @param {Context} cx */
async function pull(engine, { path, git, config }, done, cx) {
  done.step = "pull";
  const before = await headOf(path);
  done.r = await engine.runLogged(path, git.common, gitArgv(opArgs("pull", config.ssh)), NET_TIMEOUT, cx);
  if (done.r.code !== 0) return;
  done.pulled = await commitsIn(path, before);
  // A pull fetches too, so the error of the last fetch is old.
  engine.fetched.set(git.common, { ...engine.fetched.get(git.common), error: null, okAt: Date.now() });
}

/** @param {GitEngine} engine @param {Job} job @param {Outcome} done @param {Context} cx */
async function push(engine, job, done, cx) {
  const { path, git, config } = job;
  done.step = "push";
  if (git.publish) return publish(engine, job, done, cx);
  done.r = await engine.runLogged(path, git.common, gitArgv(opArgs("push", config.ssh, git.pushTarget)), NET_TIMEOUT, cx);
  if (done.r.code === 0) done.pushed = git.ahead;
}

/** The remote gets the branch as a new one, and the branch then follows it. One that is `known` only moves forward. @param {GitEngine} engine @param {Job} job @param {Outcome} done @param {Context} cx */
async function publish(engine, { path, git: { common, branch, commit, publish: { remote, known } }, config }, done, cx) {
  /** @param {string[]} args */
  const run = (args) => engine.runLogged(path, common, gitArgv(args), NET_TIMEOUT, cx);
  const target = { remote, branch, commit, isNew: !known };
  if (!known) {
    done.r = await run(headsArgs(config.ssh, remote, `refs/heads/${branch}`));
    if (done.r.code !== 0) return;
    checkNew(done.r.stdout, target);
  }
  done.r = await run(publishArgs(config.ssh, target));
  if (done.r.code !== 0) return;
  done.published = { remote, branch, known };
  if (!known) done.warning = await follow((args) => runGit(path, args), target);
}

/** Pushes only after a pull that worked, and only if the branch is then ahead. @param {GitEngine} engine @param {Job} job @param {Outcome} done @param {Context} cx */
async function sync(engine, job, done, cx) {
  await pull(engine, job, done, cx);
  if (done.r.code !== 0) return;
  done.step = "sync";
  const git = await gitOf(job.path);
  if (!git || !sameTarget(job.git, git) || git.gone || git.behind || git.conflict) {
    throw new Error("Cannot verify the branch and upstream after the pull. Nothing was pushed.");
  }
  if (git.ahead) await push(engine, { ...job, git }, done, cx);
}

/** A stash, a pop or an abort. A pop takes only the stash that was checked. @param {GitEngine} engine @param {Job} job @param {Outcome} done @param {Context} cx */
async function local(engine, { op, path, git, config, facts }, done, cx) {
  if (op === "pop") await checkStash(path, facts.stashSha);
  done.r = await engine.runLogged(path, git.common, gitArgv(opArgs(op, config.ssh)), LOCAL_TIMEOUT, cx);
}

/** @type {Record<string, typeof local>} */
const NETWORK = { pull, push, sync };

/**
 * Runs `op` in a checkout: a pull, push or sync as the only network command of the repo, else as the only command of the checkout, and a stash or a pop also
 * as the only one of the repo. @param {GitEngine} engine @param {Job} job @param {Context} cx
 */
export async function perform(engine, job, cx) {
  const { op, path, git, label } = job, { common, gitDir } = git, scan = engine.reads.scans.get(path);
  const network = op in NETWORK, stashes = op === "stash" || op === "pop", net = engine.net.get(common);
  if (engine.busy.has(gitDir) || (net && (network || net.gitDir === gitDir)) || (stashes && engine.stashing.has(common))) return;
  if (network) engine.net.set(common, { op, path, gitDir });
  else engine.busy.set(gitDir, op);
  if (stashes) engine.stashing.set(common, { op, path });
  /** @type {Outcome} */
  const done = { r: null, step: op, pulled: 0, pushed: 0, published: null };
  try {
    cx.notify();
    await (NETWORK[op] ?? local)(engine, job, done, cx);
  } catch (e) {
    done.r = failedCommand(e);
  } finally {
    if (network) engine.net.delete(common);
    else engine.busy.delete(gitDir);
    if (stashes) engine.stashing.delete(common);
  }
  const { r, step } = done, same = engine.reads.scans.get(path) === scan;
  if (r.code === 0) {
    if (same) engine.failed.delete(path);
    notify({ title: doneToast(op, label, done), ...(done.warning ? { body: done.warning, level: "warning" } : { level: "success" }) });
  } else {
    const error = gitError(r, step);
    // A read of the checkout after this one drops it once the checkout changed.
    if (engine.shown.has(path) && same) engine.failed.set(path, { op: step, error, at: Date.now() });
    engine.noteFailure(path, common);
    engine.toastFailure(step, label, error);
  }
  engine.done(path, cx);
  engine.refreshRepo(common, cx, path);
  cx.notify();
}
