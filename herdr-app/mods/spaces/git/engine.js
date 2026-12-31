// The Git commands of the sidebar, for a row, the palette and the Git panel: what can run in a checkout, the question
// before it, and the answer. One engine is there for all parts of Spaces, and the copies in other windows share its
// locks. checkout/checkouts.js reads, operations.js writes, finish/run.js commits and worktree/run.js removes a worktree.
import { appHome, exec, home, notify, setShared, shared, spaces } from "herdr";
import { question } from "../../../shared/window/ask.js";
import { errorText } from "../../../shared/errors.js";
import { repoConfig } from "../../../shared/git/config.js";
import { logPath, repoLabel, tilde } from "../../../shared/paths.js";
import { ago } from "../../../shared/time.js";
import { DIALOG_SIZE } from "../../../shared/ui/layout/popup.js";
import { placeAt, shownPlace } from "../list/model.js";
import { cannotTitle, confirmText, gitActions, offWarning } from "./actions.js";
import { agentsAbove, agentsIn } from "./checkout/agents.js";
import { Checkouts } from "./checkout/checkouts.js";
import { logLine, stashMoved } from "./checkout/commands.js";
import { performFinish } from "./finish/run.js";
import { GIT_TIMEOUT, failedCommand, factsOf, gitOf, warnToast, writeLog } from "./checkout/io.js";
import { locksOf } from "./checkout/locks.js";
import { browsePr, copyRepoPath, copyWorktree, openInCode, viewPr } from "./open.js";
import { fetchRepo, perform, sameTarget } from "./operations.js";
import { EXPIRED, Questions } from "./questions.js";

/** @import { Context } from "gpui-kit" */
/** @import { OverlaySpec, SpaceInfo } from "herdr" */
/** @import { Sidebar } from "../list/model.js" */
/** @import { Above } from "./checkout/agents.js" */
/** @import { Config, Facts, Git, LogEntry } from "./checkout/commands.js" */
/** @import { FinishRequest } from "./finish/commit.js" */
/** @typedef {{ step: string, repo: string, path: string, worktree?: string, branch?: string }} StartProps */
/** The checkout as the user saw it, so that the action runs only on that one. `command`: the user already said yes. @typedef {Above & { git?: Git, stashSha?: string, command?: string }} Selected */

const FINISH_KEY = "workbench-spaces.finish";
/** For this long after a failure, “Show Git output” opens that checkout and not the one on screen. */
const FAILED_RECENT = 120_000;
/** These ask first while an agent works or waits in the checkout, and an abort always asks, because it drops work. */
const ASKS = new Set(["pull", "sync", "stash", "pop", "abort"]);

export class GitEngine extends Checkouts {
  /**
   * @param {(spaces: SpaceInfo[]) => Sidebar} sidebar the rows, for the label and the agents of a checkout and for the one on screen
   * @param {(path: string, cx: Context) => void} done runs after each command in a checkout
   * @param {(props: StartProps) => void} openStart opens the start popup, for the actions of a worktree
   * @param {(spec: OverlaySpec) => void} showOverlay
   * @param {Questions} [questions] those of the engine before
   */
  constructor(sidebar, done, openStart, showOverlay, questions = new Questions()) {
    super();
    this.sidebar = sidebar;
    this.done = done;
    this.openStart = openStart;
    this.showOverlay = showOverlay;
    this.questions = questions;
    this.owner = { expires: Infinity };
    const { net, busy, stashing } = locksOf(this.owner);
    this.net = net;
    this.busy = busy;
    this.stashing = stashing;
    /** The commands that write now. @type {Set<{ timeout: number }>} */
    this.running = new Set();
    /** The last write of the log, which the next one waits for. @type {Promise<unknown>} */
    this.logging = Promise.resolve();
    /** The last failure, for “Show Git output”. @type {{ path: string, repo: string, at: number } | null} */
    this.lastFailed = null;
    /** While openFinish reads the changes for its dialog. */
    this.openingFinish = false;
  }

  /** A closed engine writes nothing and asks nothing: the one after it goes on with the same questions. */
  checkOpen() {
    if (this.owner.expires !== Infinity) throw new Error("The sidebar closed.");
  }

  // Herdr can cancel our tasks while their commands keep running, so the locks of a closed engine end only when even its
  // longest command must be done.
  close() {
    this.owner.expires = Date.now() + Math.max(GIT_TIMEOUT, ...[...this.running].map((command) => command.timeout));
    this.questions = new Questions();
    super.close();
  }

  /** @type {typeof exec} */
  execWrite = async (command, args, options) => {
    this.checkOpen();
    const run = { timeout: options?.timeout ?? 30_000 };
    this.running.add(run);
    try {
      return await exec(command, args, options);
    } finally {
      this.running.delete(run);
    }
  };

  /** Runs `env` with `argv` (see gitArgv and wtArgv) in a checkout and logs it. A program that cannot start gives code -1 with the reason. @param {string} path @param {string} common @param {string[]} argv @param {number} timeout @param {Context} cx */
  async runLogged(path, common, argv, timeout, cx) {
    const started = Date.now(), r = await this.execWrite("env", argv, { cwd: path, timeout }).catch(failedCommand);
    this.log({ at: new Date(started).toISOString(), repo: repoLabel(path, common, appHome()), path, argv: ["env", ...argv], code: r.code, ms: Date.now() - started, stdout: r.stdout, stderr: r.stderr }, cx);
    return r;
  }

  /** The task reports a write that failed, and the next write goes on. @param {LogEntry} entry @param {Context} cx */
  log(entry, cx) {
    const line = logLine(entry);
    this.logging = this.logging.catch(() => {}).then(() => writeLog(logPath(appHome()), line));
    cx.spawn(() => this.logging);
  }

  /** @param {string} path @param {string} common */
  noteFailure(path, common) {
    this.lastFailed = { path, repo: repoLabel(path, common, appHome()), at: Date.now() };
  }

  /** A click on it shows the Git output. @param {string} op @param {string} label @param {string} error */
  toastFailure(op, label, error) {
    notify({ title: cannotTitle(op, label), body: error, level: "error", action: { name: "workbench-spaces.git-output" } });
  }

  /** What each action can do now, from what the sidebar knows. `facts` is for Stash and Pop. @param {string} path @param {Git} git @param {Facts} facts @param {Config} config */
  actionsOf(path, git, facts, config = this.configKnown.get(path) ?? repoConfig("")) {
    return gitActions({
      git, config, path, facts,
      net: this.net.get(git.common) ?? null,
      busy: this.busy.get(git.gitDir) ?? null,
      stashing: this.stashing.get(git.common) ?? null,
      repo: repoLabel(path, git.common, appHome()),
      fetchedAgo: this.fetchedAgo(git.common),
    });
  }

  /** How long ago the repo last fetched or pulled here. @param {string} common */
  fetchedAgo(common) {
    const okAt = this.fetched.get(common)?.okAt;
    return okAt ? ago(okAt, Date.now()) : null;
  }

  /** @param {string} path */
  labelOf(path) {
    return placeAt(this.sidebar(spaces()).items, path)?.label ?? path.split("/").pop();
  }

  // What the menu of a row opens and copies.
  openInCode = openInCode;
  copyWorktree = copyWorktree;
  copyRepoPath = copyRepoPath;

  /** @param {string} path @param {ReturnType<GitEngine["prOf"]>} selected */
  viewPr(path, selected) {
    return viewPr(this, path, selected);
  }

  /**
   * Runs an action (pull, push, fetch, sync, stash, pop or abort) in a local checkout. It reads the checkout again first, says why an action is off, and asks
   * if an agent works or waits there, unless `selected` is the yes to that.
   * @param {string} op @param {string} path @param {Context} cx @param {Selected} [selected]
   */
  async request(op, path, cx, selected = {}) {
    const git = await gitOf(path).catch(/** @returns {undefined} */ () => undefined); // Git cannot start in a folder that is gone
    const label = this.labelOf(path), stopped = git?.conflict?.op;
    /** @param {string} body */
    const warn = (body) => warnToast(cannotTitle(op, label, "", stopped), body);
    if (!git) return warn(git === null ? "This folder is not in a Git repo." : "Git did not answer.");
    if (op === "abort" && selected.git && selected.git.conflict?.op !== stopped) return warn("The stopped operation changed. Open the menu again.");
    if (selected.git && !sameTarget(selected.git, git)) return warn("The checkout, branch or upstream changed. Try again.");
    const config = await this.configOf(path, Infinity);
    /** @type {Facts} */
    let facts = null;
    /** @type {Awaited<ReturnType<typeof agentsIn>>} */
    let agents = [];
    try {
      if (op === "stash" || op === "pop") facts = await factsOf(path);
      if (ASKS.has(op) && !selected.command) agents = await this.agentsAt(path, git, selected);
      this.checkOpen();
    } catch (e) {
      return warn(errorText(e));
    }
    const moved = op === "pop" && selected.stashSha !== undefined && stashMoved(selected.stashSha, facts.stashSha);
    if (moved) return warn(moved);
    const action = this.actionsOf(path, git, facts, config)[op];
    if (!action) return warn(op === "abort" ? "No merge or rebase stopped here." : `There is no Git action ${op}.`);
    if (!action.enabled) {
      const { title, body } = offWarning(op, label, action, stopped);
      return action.busy ? undefined : warnToast(title, body);
    }
    const step = op === "abort" ? `abort-${stopped}` : op;
    if (agents.length || (op === "abort" && !selected.command)) {
      const { command } = this.ask(op, { op, path, git, stashSha: facts?.stashSha });
      const text = confirmText(step, { label, shownPath: tilde(path, home()), git, config, agents });
      return this.showOverlay(question({ ...text, command: { name: `workbench-spaces.${command}` } }));
    }
    if (op === "fetch") await fetchRepo(this, git.common, path, cx);
    else await perform(this, { op: step, path, git, config, facts, label }, cx);
  }

  /** The agents that a question about a checkout names. @param {string} path @param {Git} git @param {Above} selected */
  async agentsAt(path, git, selected) {
    const here = await agentsIn(this.git, this.sidebar(spaces()).items, path, git.gitDir);
    return [...here, ...agentsAbove(selected, path).filter((agent) => !here.some(({ terminal }) => terminal === agent.terminal))];
  }

  /** @type {Questions["ask"]} */
  ask(name, request, ttl) {
    this.checkOpen();
    return this.questions.ask(name, request, ttl);
  }

  /** A command of the palette or of a notice, or the answer to a question. @param {string} command @param {Context} cx */
  gitCommand(command, cx) {
    if (command.startsWith("git-receipt-")) return this.openReceipt(command, cx);
    if (command.endsWith("-confirmed")) return this.confirmed(command, cx);
    const op = command.slice("git-".length), last = this.lastFailed;
    if (op === "output" && last && Date.now() - last.at <= FAILED_RECENT) return this.openGit(op, last.repo, last.path);
    const view = this.sidebar(spaces()), x = shownPlace(view.items, view.shown);
    if (!x) return notify({ title: "No checkout shown", body: "Git commands act on the checkout of the shown session.", level: "info" });
    if (op === "output" || op === "settings") return this.openGitFor(op, x.path);
    cx.spawn((cx) => this.request(op, x.path, cx));
  }

  /** The click on the notice after a commit. @param {string} command @param {Context} cx */
  openReceipt(command, cx) {
    const receipt = this.questions.take(command);
    if (!receipt || "step" in receipt) return;
    if (receipt.pr) cx.spawn(() => browsePr(receipt.path, receipt.pr));
    else this.openGit("output", receipt.repo, receipt.path);
  }

  /** @param {string} command @param {Context} cx */
  confirmed(command, cx) {
    // The copy that asked must clear the private message, also if it forgot the question.
    const finish = command.startsWith(`finish-${this.questions.copyId}`) ? /** @type {FinishRequest & { command: string }} */ (shared(FINISH_KEY)) : null;
    if (finish?.command === command) setShared(FINISH_KEY, null);
    const asked = this.questions.answer(command);
    if (!asked) return;
    if (!("source" in asked)) return void cx.spawn((cx) => this.request(asked.op, asked.path, cx, asked));
    if (finish?.command !== command || !["staged", "push", "pr"].includes(finish.action)) return warnToast(EXPIRED);
    cx.spawn((cx) => performFinish(this, asked, finish, cx));
  }

  /** “Git settings and output” at a tab, for a checkout. @param {string} tab @param {string} path */
  openGitFor(tab, path) {
    const common = this.git.get(path)?.common;
    this.openGit(tab, common ? repoLabel(path, common, appHome()) : null, path);
  }

  /** @param {string} tab "settings" or "output" @param {string | null} repo owner/repo, or null for the dialog to name it @param {string} path */
  openGit(tab, repo, path) {
    this.showOverlay({ mod: "workbench-git", kind: "dialog", ...DIALOG_SIZE, props: { tab, repo, path } });
  }
}
