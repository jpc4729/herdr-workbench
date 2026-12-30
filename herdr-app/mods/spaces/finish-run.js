// The commit flow of the sidebar: open the Finish dialog on the checkout, and run what it answers under GitEngine's lock.
// finish.js has the Git steps.
import { spaces, exec, notify, closeOverlay, home, appHome, readTextFile, shared, setShared } from "herdr";
import { repoLabel, tilde, workbenchRoot } from "../../shared/paths.js";
import { readBranchRule } from "../../shared/branch-name.js";
import { activeTerminal } from "../../shared/last-terminal.js";
import { reviewFinish, runFinish } from "./finish.js";
import { capital, errorText } from "./toasts.js";
import { gitOf, warnToast, worktreeRoot } from "./git-io.js";
import { terminalList } from "./sessions.js";
import { Refusal } from "./worktree-run.js";

/** @import { Context } from "gpui-kit" */
/** @import { FinishRequest, Snapshot } from "./finish.js" */
/** @import { GitEngine } from "./git.js" */
/** @import { Git } from "./git-commands.js" */
/** `above`: the terminal's folder, if the Git panel opened the checkout from the repositories below it. `cwd` is then its path in that folder, which can go through a link. @typedef {{folder: string, branch: string, root?: string, active?: boolean, git?: Git, above?: string, cwd?: string}} Selection */
/** @typedef {{command: string, op: "finish", expires: number, source: Snapshot, selected: Selection}} Review */
/** @typedef {{path: string, repo: string, pr?: {repo: string, number: string}}} Receipt */

const branchRule = () => readBranchRule(readTextFile, workbenchRoot(appHome()));

const REQUEST_TTL = 5_000;
const REVIEW_TTL = 10 * 60_000; // time to review paths and compose a message

// Use the same local terminal as the Git panel. A space's first terminal can have a
// different checkout from the one that it shows.
function finishPane() {
  const space = spaces().find((s) => s.active);
  return space && !space.machine ? activeTerminal(space) : null;
}

/** @param {Selection} selected @param {Snapshot} source */
function checkFinishTarget({ folder, branch, root, active, git }, source) {
  const pane = active && finishPane();
  if (source.branch !== branch || (root && root !== source.path)
    || (active && (pane?.cwd !== folder || pane.branch !== branch))
    || (git && (git.branch !== branch || git.gitDir !== source.gitDir || git.common !== source.common || git.upstream !== source.upstream))) {
    throw new Error("The checkout or branch changed. Review the branch again.");
  }
}

// An agent whose folder is above the checkout can edit it, but the sidebar does not count it there.
/** @param {GitEngine} engine @param {Pick<Selection, "above" | "cwd">} selected @param {string} path @param {string} gitDir */
async function refuseWorking(engine, { above, cwd }, path, gitDir) {
  await engine.refuseWorking(path, gitDir);
  /** @param {string} dir */
  const slash = (dir) => dir.endsWith("/") ? dir : `${dir}/`;
  const agents = !above ? [] : terminalList().filter((t) => !t.machine && t.state === "live" && (t.status === "working" || t.status === "blocked")
    && t.cwd && slash(t.cwd).startsWith(slash(above)) && [path, cwd].some((to) => to && slash(to).startsWith(slash(t.cwd))));
  if (agents.length) throw new Refusal("an agent works in the folder above it", agents.map((t) => t.title || t.address).join("\n"));
}

/** @param {Snapshot} source @param {string} action @param {Awaited<ReturnType<typeof runFinish>>} result */
function finishReceipt(source, action, result) {
  const { path, branch, url, backup } = result;
  const title = url ? `Opened PR #${url.split("/").pop()} from ${branch} into ${source.branch}`
    : action === "push" ? `Committed and pushed to ${source.target}` : `Committed staged changes locally on ${branch}`;
  const body = [tilde(path, home()), url, result.warning, backup && `Stash backup ${backup}`].filter(Boolean).join("\n");
  return { title, body };
}

/** What the Git panel asks for: the branch that it showed and the worktree root. Each request counts once, and only at once. @param {"finish" | "push"} command */
function takeRequest(command) {
  const key = `workbench-changes.${command}`;
  const req = /** @type {{at: number, path: string, branch: string, upstream?: string | null, above?: string, cwd?: string}} */ (shared(key));
  if (!req) return null;
  setShared(key, null);
  const age = Date.now() - req.at;
  const good = Number.isFinite(req.at) && age >= 0 && age <= REQUEST_TTL && typeof req.path === "string" && req.path.startsWith("/") && typeof req.branch === "string" && req.branch;
  return good ? req : { at: 0, path: "", branch: "" };
}
const STALE = "The branch selection expired. Select it again.";

/** Push in the Git panel. Its checkout needs no terminal and no changed file. @param {GitEngine} engine @param {Context} cx */
export function pushCommand(engine, cx) {
  const req = takeRequest("push");
  if (!req) return;
  if (!req.path) return warnToast(STALE);
  cx.spawn(async (cx) => {
    const git = await gitOf(req.path).catch(/** @returns {null} */ () => null);
    if (git?.branch !== req.branch || git.upstream !== req.upstream) return warnToast("Cannot push", "The checkout, branch or upstream changed. Look at Git again.");
    // As in the Finish dialog: a branch from origin/main can still follow it, and one click must not change main.
    if (git.pushTarget && git.pushTarget.remoteRef !== `refs/heads/${git.branch}`) return warnToast("Cannot push", `The upstream, ${git.upstream}, has a different branch name.`);
    await engine.request("push", req.path, cx, { git });
  });
}

// A palette command has no arguments and must never reuse a request of the Git panel.
/** @param {GitEngine} engine @param {string} command @param {Context} cx */
export function finishCommand(engine, command, cx) {
  const pane = finishPane();
  /** @type {string} */
  let root;
  if (command === "finish") {
    const req = takeRequest(command);
    if (!req) return;
    if (req.path && req.above) {
      cx.spawn(async () => {
        const git = await gitOf(req.path).catch(/** @returns {null} */ () => null);
        if (git?.branch !== req.branch || finishPane()?.cwd !== req.above) return warnToast(STALE);
        await openFinish(engine, { folder: req.path, branch: req.branch, git, above: req.above, cwd: req.cwd });
      });
      return;
    }
    if (!req.path || req.branch !== pane?.branch) return warnToast(STALE);
    root = req.path;
  }
  if (!pane?.branch) return warnToast("Select a local checkout on a branch.");
  cx.spawn(() => openFinish(engine, { folder: pane.cwd, branch: pane.branch, root, active: true }));
}

/** @param {GitEngine} engine @param {Snapshot} source */
function checkFinishLocks(engine, { common, gitDir }) {
  if (engine.net.has(common) || engine.busy.has(gitDir) || engine.stashing.has(common)) {
    throw new Error("Another Git operation is running in this repository.");
  }
}

/** @param {GitEngine} engine @param {Selection} selected */
export async function openFinish(engine, selected) {
  if (engine.openingFinish) return;
  const { folder, branch, active, git } = selected;
  if (!folder?.startsWith("/") || !branch || (!active && !git?.gitDir)) return warnToast("Select a local checkout on a branch.");
  engine.openingFinish = true;
  try {
    const [source, rule] = await Promise.all([reviewFinish(exec, folder), branchRule()]);
    await refuseWorking(engine, selected, source.path, source.gitDir);
    checkFinishTarget(selected, source);
    checkFinishLocks(engine, source);
    const command = engine.confirmation("finish");
    const expires = Date.now() + REVIEW_TTL;
    engine.pending = { op: "finish", command, expires, source, selected };
    // Do not send the effective remote URL, blob IDs or index to the dialog.
    const { entries, files, staged, untracked, partial, ahead, remote, target, pushBlock, prBlock } = source;
    engine.showOverlay({ mod: "workbench-finish", kind: "dialog", width: 560, height: 600, props: {
      command: { name: "workbench-spaces." + command }, expires, path: tilde(source.path, home()), branch,
      entries, files, staged, untracked, partial, all: Boolean(source.all), ahead, upstream: source.upstream, remote, target, pushBlock, prBlock, rule,
    } });
  } catch (e) {
    warnToast("Cannot review changes", e instanceof Refusal ? `${capital(e.message)}.\n${e.body}` : errorText(e));
  } finally {
    engine.openingFinish = false;
  }
}

/** @param {GitEngine} engine @param {Pick<Review, "source" | "selected" | "command">} review @param {FinishRequest} request @param {Context} cx */
export async function performFinish(engine, { source, selected, command }, request, cx) {
  const { path, common, gitDir } = source;
  try {
    if (selected.folder !== path && await worktreeRoot(selected.folder) !== path) throw new Error("The checkout changed. Review the branch again.");
    checkFinishTarget(selected, source);
    checkFinishLocks(engine, source);
  } catch (e) {
    return warnToast("Cannot commit changes", errorText(e));
  }
  const lock = { op: "finish", path, gitDir, progress: "" };
  const started = Date.now();
  const repo = repoLabel(path, common, appHome());
  const receipt = "git-receipt-" + command.split("-")[1];
  const action = { name: "workbench-spaces." + receipt };
  /** @type {string} */
  let toast;
  /** @param {string} title */
  const progress = (title) => {
    lock.progress = title;
    if (toast) closeOverlay(toast);
    toast = notify({ title, level: "info" });
    cx.notify();
  };
  // Log only the operation and result. Git output, hook output and
  // arguments can contain the commit message or credentials in URLs.
  /** @param {number} code @param {string} text */
  const log = (code, text) => engine.log({
    at: new Date(started).toISOString(), path, repo, code, ms: Date.now() - started,
    argv: ["workbench-spaces.finish", request.action], [code ? "stderr" : "stdout"]: text,
  }, cx);
  engine.net.set(common, lock);
  engine.busy.set(gitDir, lock.op);
  engine.stashing.set(common, lock);
  try {
    progress("Checking changes on " + source.branch + "…");
    const rule = request.action === "pr" ? await branchRule() : null;
    const result = await runFinish(engine.execWrite, source, request, { appDir: appHome(), rule, guard: (path, dir) => refuseWorking(engine, selected, path, dir), progress });
    if (result.url) engine.prs.delete(source.repo);
    const { title, body } = finishReceipt(source, request.action, result);
    engine.failed.delete(selected.folder);
    log(0, title + "\n" + body);
    const pr = result.url ? { repo: source.repo, number: result.url.split("/").pop() } : null;
    engine.rememberAction(receipt, { path, repo, pr });
    notify({ title, body, level: "success", timeout: 10_000, action });
  } catch (e) {
    const title = `Stopped on ${source.branch}`;
    const body = errorText(e).replace(/(?:https?|ssh|git):\/\/\S+/gi, "[remote]");
    engine.noteFailure(path, common);
    log(1, [lock.progress, e instanceof Error && "recovery" in e && e.recovery].filter(Boolean).join("\n"));
    engine.rememberAction(receipt, { path, repo });
    notify({ title, body, level: "error", timeout: 15_000, action });
  } finally {
    engine.net.delete(common);
    engine.busy.delete(gitDir);
    engine.stashing.delete(common);
    if (toast) closeOverlay(toast);
    engine.done(selected.folder, cx);
    engine.refreshRepo(common, cx, path, selected.folder);
    cx.notify();
  }
}
