// What the popup starts when the user has chosen all of it: a session or a terminal in a new space on this computer,
// where the lists come from. Each closes the popup, and only the first one counts.
import { appHome, notify, run } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { openOnGitHub } from "../../../shared/git/pull/github.js";
import { needAccounts, sessionCommand, startCommand } from "../../../shared/sessions/command.js";
import { projectOf } from "../../../shared/sessions/profiles.js";
import { folderFilter } from "../../../shared/sessions/search/model.js";
import { openAccounts } from "../../../shared/window/accounts.js";
import { outlive } from "../../../shared/window/outlive.js";
import { openStart } from "../../../shared/window/start.js";
import { dropStale, repoDir } from "../data/git.js";
import { checkStart } from "../data/workbench.js";
import { newWorktreeArgs } from "../model/branches.js";
import { targetsBranch } from "../model/rows.js";
import { usesProject } from "../model/steps.js";

/** @import { Context } from "gpui-kit" */
/** @import { ActionFacts, Session } from "../model/actions.js" */
/** @import { Startable } from "../../../shared/sessions/accounts.js" */
/** @import { Steps } from "./steps.js" */

export class Launch {
  /** It started a space or sent a request. A second Enter or click before the popup closes does nothing. */
  acted = false;

  /** @param {Steps} steps */
  constructor(steps) {
    this.steps = steps;
  }

  /** True the first time. */
  first() {
    if (this.acted) return false;
    return this.acted = true;
  }

  /** Closes the popup for the first `act`. @param {() => void} act */
  leave(act) {
    if (!this.first()) return;
    this.steps.dismiss();
    act();
  }

  /** The name step of Accounts for a tool, which starts the login. @param {string} tool */
  connect(tool) {
    this.leave(() => openAccounts({ connect: tool }));
  }

  /** Opens `argv` in `folder`, else a shell: in a new space, or in a new tab of the space that asked. @param {string} folder @param {string[]} [argv] */
  open(folder, argv) {
    const { space } = this.steps.asked, more = argv ? { folder, argv } : { folder };
    if (space) run("tab.new", { space, ...more });
    else run("space.new", { machine: "", ...more });
  }

  startTerminal() {
    this.leave(() => this.open(this.steps.target.folder));
  }

  startEmpty() {
    this.leave(() => run("space.new"));
  }

  /** The saved sessions of the folder. */
  resume() {
    const { target } = this.steps;
    this.leave(() => openStart({ step: "search", recent: true, query: folderFilter(target.folder, appHome()) }));
  }

  /** Shows a live session: its pane, else its space. @param {Session} session */
  show({ pane, space }) {
    this.steps.dismiss();
    if (pane) run("pane.focus", { pane });
    else run("space.select", { id: space });
  }

  /** @param {Startable} profile @param {Context} cx @param {boolean} implicit the user did not go to it */
  startIn({ id, project }, cx, implicit) {
    if (!this.first()) return;
    const { steps } = this, { target, step, asked: { session } } = steps;
    const worktree = targetsBranch(target);
    const current = () => !steps.closed && steps.target === target && steps.step === step;
    // The Accounts mod can go away while the list is open. Herdr drops the task when the popup closes.
    const canStart = async () => { await needAccounts(); return current(); };
    cx.spawn(async (cx) => {
      try {
        const folder = worktree ? target.primary : target.folder;
        if (!await canStart()) return;
        if (worktree) await checkStart(id, folder);
        if (!current()) return;
        // A project can change its account, or that account can change billing teams, while the list is open.
        if (usesProject(step) && (implicit || project)) {
          const fresh = await projectOf(folder);
          if (!current()) return;
          if (step === "continue") fresh.ready = fresh.ready.filter((other) => other.startsWith("claude-") && other !== session.profile);
          if (project ? !fresh.ready.includes(id) : fresh.ready.length || fresh.problem) return steps.projectChanged(fresh, cx);
        }
        const argv = worktree ? newWorktreeArgs(target, repoDir(steps.repo.key), sessionCommand("start", id)) : commandOf(steps, id);
        if (worktree && target.gone) await dropStale(folder, target.branch, canStart);
        if (!await canStart()) return;
        steps.dismiss();
        this.open(folder, argv);
      } catch (error) {
        const title = worktree ? `Cannot open ${target.branch}` : step === "profiles" && id.startsWith("claude-") ? "Cannot start Claude" : "Cannot start the session";
        if (current()) notify({ title, body: errorText(error), level: "error" });
      } finally {
        if (!steps.closed) this.acted = false;
      }
    });
  }

  /** Opens the page of `gh pr` with `args` in the browser. `failed` is the title if it cannot. @param {string[]} args @param {string} failed @param {ActionFacts} facts @param {Context} cx */
  browsePr(args, failed, { repo, primary }, cx) {
    if (!this.first()) return;
    orSay(outlive(cx, () => openOnGitHub(repo, args, primary)), failed);
    this.steps.dismiss();
  }
}

// What runs in the folder with the account `id` in each step.
/** @param {Steps} steps @param {string} id */
function commandOf({ step, asked: { session } }, id) {
  if (step === "continue" || step === "fork" || step === "summary") return sessionCommand(step, session.id, session.profile, id);
  if (step === "combine") return sessionCommand(step, id, ...session.from.flatMap((s) => [s.id, s.profile, s.folder]));
  return startCommand(id);
}

/** What `work` gives, or null and a note that says why it failed. @template T @param {Promise<T>} work @param {string} title @returns {Promise<T | null>} */
export const orSay = (work, title) => work.catch(/** @returns {null} */ (e) => {
  notify({ title, body: errorText(e), level: "error" });
  return null;
});
