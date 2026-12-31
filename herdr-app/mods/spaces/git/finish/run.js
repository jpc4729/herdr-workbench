// The commit flow of the sidebar: open the Finish dialog on the checkout, and run what it answers under GitEngine's lock.
// commit.js has the Git steps.
import { spaces, exec, notify, closeOverlay, home, appHome, readTextFile, shared, setShared } from "herdr";
import { errorText } from "../../../../shared/errors.js";
import { repoLabel, tilde, workbenchRoot } from "../../../../shared/paths.js";
import { readBranchRule } from "../../../../shared/git/branch-name.js";
import { activeTerminal } from "../../../../shared/sessions/live/last-terminal.js";
import { FinishError, reviewFinish, runFinish } from "./commit.js";
import { DIALOG_SIZE } from "../../../../shared/ui/layout/popup.js";
import { Refusal } from "../../toasts.js";
import { agentLines, agentsAbove, refuseWorking } from "../checkout/agents.js";
import { gitOf, warnToast, worktreeRoot } from "../checkout/io.js";
import { STALE, takeRequest } from "../panel-request.js";
import { capital } from "../../../../shared/words.js";

/** @import { Context } from "gpui-kit" */
/** @import { FinishRequest, Snapshot } from "./commit.js" */
/** @import { Above } from "../checkout/agents.js" */
/** @import { GitEngine } from "../engine.js" */
/** @import { Asked } from "../questions.js" */
/** @import { Git } from "../checkout/commands.js" */
/** `above`: the terminal's folder, if the Git panel opened the checkout from the repositories below it. `cwd` is then its path in that folder, which can go through a link.
 * `given`: the message in the Git panel, and `asked` when it asked. `draft`: the answers of an expired dialog. @typedef {{folder: string, branch: string, root?: string, active?: boolean, git?: Git, above?: string, cwd?: string, given?: string, asked?: number, draft?: Draft}} Selection */
/** @typedef {{message: string, action?: string, branch?: string}} Draft */
/** What the Git panel asks for. @typedef {{at: number, path: string, branch: string, upstream?: string | null, above?: string, cwd?: string, message?: string}} PanelRequest */
/** “Review again” in the dialog. `path`: the root of the checkout. @typedef {Omit<Selection, "git"> & {at: number, path: string, draft: Draft}} Again */
/** @typedef {{op: "finish", source: Snapshot, selected: Selection}} Review */
/** @typedef {{path: string, repo: string, pr?: {repo: string, number: string}}} Receipt */

const branchRule = () => readBranchRule(readTextFile, workbenchRoot(appHome()));

const REVIEW_TTL = 10 * 60_000; // time to review paths and compose a message
// The end of the work closes its notice. This is for a sidebar that closes before.
const NOTICE_TTL = 15 * 60_000; // hooks can take ten

const KEPT = "workbench-spaces.messages", MAX_KEPT = 20;
/** A message whose commit did not happen. `given` is as in Selection, and `head` was the last commit then. @typedef {{message: string, given?: string, head?: string}} Kept */
/** By the root of the checkout. @returns {Record<string, Kept>} */
const keptMessages = () => /** @type {any} */ (shared(KEPT) ?? {});

/** @param {string} path @param {Kept | null} message null forgets it */
function keepMessage(path, message) {
  const { [path]: before, ...others } = keptMessages();
  if (!before && !message) return;
  setShared(KEPT, Object.fromEntries([...Object.entries(others), ...(message ? [[path, message]] : [])].slice(-MAX_KEPT)));
}

/** The message that the dialog starts with. The kept one is old after another commit, or after the user wrote a new one in the Git panel. @param {Snapshot} source @param {string} [given] */
function firstMessage({ path, head }, given = "") {
  const kept = keptMessages()[path];
  return kept && (!kept.head || kept.head === head) && (!given || given === kept.given) ? kept.message : given;
}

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

/** Refuses while an agent works or waits in the checkout, or in the folder above it that the Git panel shows. @param {GitEngine} engine @param {Above} selected @param {string} path @param {string} gitDir */
async function checkAgents(engine, selected, path, gitDir) {
  await refuseWorking(engine, path, gitDir);
  const agents = agentsAbove(selected, path);
  if (agents.length) throw new Refusal("an agent works or waits in the folder above it", agentLines(agents).join("\n"));
}

/** @param {Snapshot} source @param {string} action @param {Awaited<ReturnType<typeof runFinish>>} result */
function finishReceipt(source, action, result) {
  const { path, branch, url, backup } = result;
  const title = url ? `Opened PR #${url.split("/").pop()} from ${branch} into ${source.branch}`
    : action === "push" ? `Committed and pushed to ${source.target}` : `Committed staged changes locally on ${branch}`;
  const body = [tilde(path, home()), url, result.warning, backup && `Stash backup ${backup}`].filter(Boolean).join("\n");
  return { title, body };
}

/** “Review again” in a dialog that expired. The message waits, also if this review fails. @param {GitEngine} engine @param {Again} request @param {Context} cx */
function reviewAgain(engine, { at: _at, path, draft, ...selected }, cx) {
  if (draft.message.trim()) keepMessage(path, { message: draft.message, given: selected.given });
  cx.spawn(async () => {
    const git = selected.active ? undefined : await gitOf(selected.folder).catch(/** @returns {undefined} */ () => undefined);
    if (selected.above && finishPane()?.cwd !== selected.above) return warnToast(STALE);
    await openFinish(engine, { ...selected, git, draft });
  });
}

// A palette command has no arguments and must never reuse a request of the Git panel.
/** @param {GitEngine} engine @param {string} command @param {Context} cx */
export function finishCommand(engine, command, cx) {
  const pane = finishPane();
  /** @type {{root?: string, given?: string, asked?: number}} */
  let from = {};
  if (command === "finish") {
    /** @type {Again | null} */
    const again = takeRequest("workbench-finish.again");
    if (again) return again.path ? reviewAgain(engine, again, cx) : warnToast(STALE);
    /** @type {PanelRequest | null} */
    const req = takeRequest("workbench-changes.finish");
    if (!req) return;
    const panel = { given: req.message, asked: req.at };
    if (req.path && req.above) {
      cx.spawn(async () => {
        const git = await gitOf(req.path).catch(/** @returns {null} */ () => null);
        if (git?.branch !== req.branch || finishPane()?.cwd !== req.above) return warnToast(STALE);
        await openFinish(engine, { folder: req.path, branch: req.branch, git, above: req.above, cwd: req.cwd, ...panel });
      });
      return;
    }
    if (!req.path || req.branch !== pane?.branch) return warnToast(STALE);
    from = { root: req.path, ...panel };
  }
  if (!pane?.branch) return warnToast("Select a local checkout on a branch.");
  cx.spawn(() => openFinish(engine, { folder: pane.cwd, branch: pane.branch, active: true, ...from }));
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
  const { folder, branch, active, git, root, above, cwd, given, asked, draft } = selected;
  if (!folder?.startsWith("/") || !branch || (!active && !git?.gitDir)) return warnToast("Select a local checkout on a branch.");
  engine.openingFinish = true;
  try {
    const [source, rule] = await Promise.all([reviewFinish(exec, folder), branchRule()]);
    await checkAgents(engine, selected, source.path, source.gitDir);
    checkFinishTarget(selected, source);
    checkFinishLocks(engine, source);
    const { command, expires } = engine.ask("finish", { op: /** @type {const} */ ("finish"), source, selected }, REVIEW_TTL);
    const message = draft?.message ?? firstMessage(source, given);
    // Do not send the effective remote URL, blob IDs or index to the dialog.
    const { entries, files, staged, untracked, partial, ahead, remote, target, pushBlock, prBlock } = source;
    engine.showOverlay({ mod: "workbench-finish", kind: "dialog", ...DIALOG_SIZE, props: {
      command: { name: "workbench-spaces." + command }, expires, path: tilde(source.path, home()), branch,
      entries, files, staged, untracked, partial, all: Boolean(source.all), ahead, upstream: source.upstream, remote, target, pushBlock, prBlock, rule,
      draft: { ...draft, message }, again: { path: source.path, folder, branch, active, root, above, cwd, given, asked },
    } });
  } catch (e) {
    warnToast("Cannot commit changes", e instanceof Refusal ? `${capital(e.message)}.\n${e.body}` : errorText(e));
  } finally {
    engine.openingFinish = false;
  }
}

/** @param {GitEngine} engine @param {Pick<Asked<Review>, "source" | "selected" | "command">} review @param {FinishRequest} request @param {Context} cx */
export async function performFinish(engine, { source, selected, command }, request, cx) {
  const { path, common, gitDir } = source;
  /** The next dialog of the checkout with the changes has the message. Without `head`, it has it also after another commit. @param {string} [at] @param {string} [head] */
  const keep = (at = path, head = source.head) => keepMessage(at, { message: request.message, given: selected.given, head });
  /** The message has its commit. The Git panel empties its field if it gave it. */
  const used = () => {
    keepMessage(path, null);
    if (selected.asked) setShared("workbench-changes.committed", selected.asked);
  };
  try {
    if (selected.folder !== path && await worktreeRoot(selected.folder) !== path) throw new Error("The checkout changed. Review the branch again.");
    checkFinishTarget(selected, source);
    checkFinishLocks(engine, source);
  } catch (e) {
    keep();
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
    toast = notify({ title, level: "info", timeout: NOTICE_TTL });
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
    const result = await runFinish(engine.execWrite, source, request, { appDir: appHome(), rule, guard: (path, dir) => checkAgents(engine, selected, path, dir), progress });
    if (result.url) engine.prs.delete(source.repo);
    used();
    const { title, body } = finishReceipt(source, request.action, result);
    engine.failed.delete(selected.folder);
    log(0, title + "\n" + body);
    const pr = result.url ? { repo: source.repo, number: result.url.split("/").pop() } : null;
    engine.questions.remember(receipt, { path, repo, pr });
    notify({ title, body, level: "success", timeout: 10_000, action });
  } catch (e) {
    const stopped = e instanceof FinishError ? e : null;
    if (stopped?.committed) used();
    else keep(stopped?.path, stopped?.committed === null ? "" : source.head);
    const title = stopped?.committed === null ? `Look if the commit is on ${source.branch}` : `${stopped?.committed ? "Stopped" : "Nothing was committed"} on ${source.branch}`;
    const body = errorText(e).replace(/(?:https?|ssh|git):\/\/\S+/gi, "[remote]");
    engine.noteFailure(path, common);
    log(1, [lock.progress, stopped?.recovery].filter(Boolean).join("\n"));
    engine.questions.remember(receipt, { path, repo });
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
