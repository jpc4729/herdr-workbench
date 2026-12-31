// What the popup starts when the user has chosen all of it: a session or a terminal in a new space on this computer,
// where the lists come from. Each closes the popup, and only the first one counts.
import { exists } from "fs/promises";
import { appHome, exec, notify, openOverlay, run } from "herdr";
import { errorText } from "../../shared/errors.js";
import { claudeCommand } from "../../shared/sessions/profiles.js";
import { managedId, workbenchPath } from "../../shared/paths.js";
import { DIALOG_SIZE, popupSize } from "../../shared/ui/layout/popup.js";
import { folderFilter } from "../../shared/sessions/search.js";
import { openStart } from "../../shared/window/start.js";
import { newWorktreeArgs } from "./worktree/branches.js";
import { dropStale, openPr, repoDir } from "./worktree/git.js";
import { targetsBranch } from "./model.js";
import { projectOf } from "./loading.js";
import { usesProject } from "./view/steps.js";
import { withProject } from "./profiles.js";

/** @import { Context } from "gpui-kit" */
/** @import { Session } from "./worktree/actions.js" */
/** @import { Profile } from "./profiles.js" */
/** @typedef {import("./main.js").default} RepoStart */

/** The name step of Accounts for a tool, which starts the login. @param {RepoStart} view @param {string} tool */
export function connect(view, tool) {
  if (!view.firstAct()) return;
  view.dismiss();
  openOverlay({ mod: "workbench-accounts", kind: "dialog", ...popupSize(DIALOG_SIZE.width, DIALOG_SIZE.height), props: { connect: tool } });
}

/** A new space in `folder` that runs `argv`, else a shell. @param {RepoStart} view @param {string} folder @param {string[]} [argv] */
export function start(view, folder, argv = null) {
  if (!view.firstAct()) return;
  view.dismiss();
  run("space.new", argv ? { folder, machine: "", argv } : { folder, machine: "" });
}

/** @param {RepoStart} view */
export function startEmpty(view) {
  if (!view.firstAct()) return;
  view.dismiss();
  run("space.new");
}

/** The saved sessions of the folder. @param {RepoStart} view */
export function resume(view) {
  if (!view.firstAct()) return;
  view.dismiss();
  openStart({ step: "search", recent: true, query: folderFilter(view.target.folder), agents: view.agents });
}

/** Shows a live session: its pane, else its space. @param {RepoStart} view @param {Session} session */
export function goToSession(view, { pane, space }) {
  view.dismiss();
  if (pane) run("pane.focus", { pane });
  else run("space.select", { id: space });
}

// What workbench does in the folder with the account `id` in each step that starts from other sessions: it copies a
// saved session and continues it there, forks it, or gives the new one its transcript, a summary or several sessions.
/** @param {RepoStart} view @param {string} id */
function sessionArgs({ step, session }, id) {
  if (step === "continue") return ["--session", session.target, "--account", id];
  if (step === "combine") return ["--combine", "--account", id, ...session.from.flatMap((s) => [s.id, s.profile, s.folder])];
  if (step === "fork" || step === "summary") return [`--${step}`, session.id, "--from", session.profile, "--account", id];
  return ["--start", id];
}

/** @param {RepoStart} view @param {Profile} profile @param {Context} cx */
export function startIn(view, { id, project }, cx, implicit = false) {
  if (!view.firstAct()) return;
  const { target, step } = view;
  const worktree = targetsBranch(target), direct = !worktree && step === "profiles" && managedId("claude", id);
  const current = () => !view.closed && view.target === target && view.step === step;
  // A cached row may outlive the launcher. Herdr drops the task when the popup closes.
  cx.spawn(async () => {
    try {
      const command = workbenchPath(appHome()), folder = worktree ? target.primary : target.folder;
      const canLaunch = async () => {
        if (!await exists(command)) throw Error("This action needs the Workbench launcher.");
        return current();
      };
      if (worktree && !await canLaunch()) return;
      if (worktree) await workbench(["--account-helper", id, "check-start"], folder);
      if (!current()) return;
      // A project can change its account, or that account can change billing teams, while the list is open.
      if (usesProject(step) && (implicit || project)) {
        const source = step === "continue" ? view.session.profile : undefined;
        const fresh = await projectOf(folder, direct ? undefined : false, source);
        if (!current()) return;
        if (project ? !fresh.ready.includes(id) : fresh.ready.length || fresh.problem) {
          const list = withProject(view.lists[step], fresh);
          list.problem ??= "The project account changed.";
          view.lists[step] = list;
          view.updateChoices();
          view.at = -1;
          cx.notify();
          return;
        }
      }
      let argv;
      if (worktree) {
        argv = newWorktreeArgs(target, id, repoDir(view.repo.key), command);
        if (target.gone) await dropStale(folder, target.branch, canLaunch);
      } else {
        argv = direct ? await claudeCommand(id) : [command, "--here", ...sessionArgs(view, id)];
      }
      if (direct ? !current() : !await canLaunch()) return;
      view.dismiss();
      run("space.new", { folder, machine: "", argv });
    } catch (error) {
      const title = worktree ? `Cannot open ${target.branch}` : direct ? "Cannot start Claude" : "Cannot start the session";
      if (current()) notify({ title, body: errorText(error), level: "error" });
    } finally {
      if (!view.closed) view.acted = false;
    }
  });
}

/** Runs gh with `args` in `cwd`, which opens the browser. `failed` is the title if it cannot. @param {RepoStart} view @param {string[]} args @param {string} failed @param {string} cwd @param {Context} cx */
export function browsePr(view, args, failed, cwd, cx) {
  if (!view.firstAct()) return;
  outlive(cx, openPr(args, cwd), failed);
  view.dismiss();
}

/** Waits for `work` also when the popup is gone, then runs `done` or says why it failed. @template T @param {Context} cx @param {Promise<T>} work @param {string} failed @param {(value: T) => void} [done] */
export function outlive(cx, work, failed, done = () => {}) {
  work.catch(() => {});
  cx.spawn(async () => {
    try {
      done(await work);
    } catch (e) {
      notify({ title: failed, body: errorText(e), level: "error" });
    }
  }, { owner: null });
}

/** Runs the launcher and gives what it prints. @param {string[]} args @param {string} [cwd] */
export async function workbench(args, cwd) {
  const r = await exec(workbenchPath(appHome()), args, { cwd });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^workbench: /, "") || `workbench exited with ${r.code}`);
  return r.stdout;
}
