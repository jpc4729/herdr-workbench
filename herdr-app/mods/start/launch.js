// What the popup starts when the user has chosen all of it: a session or a terminal in a new space on this computer,
// where the lists come from. Each closes the popup, and only the first one counts.
import { appHome, exec, notify, openOverlay, run } from "herdr";
import { workbenchPath } from "../../shared/paths.js";
import { DIALOG_SIZE, START_SIZE, popupSize } from "../../shared/ui/popup.js";
import { folderFilter } from "../../shared/sessions/search.js";
import { newWorktreeArgs } from "./branches.js";
import { dropStale, errorMessage, openPr, repoDir } from "./git.js";
import { targetsBranch } from "./model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Session } from "./actions.js" */
/** @import { Profile } from "./profiles.js" */
/** @typedef {import("./main.js").default} RepoStart */

/** Opens this popup again at another step. @param {Record<string, unknown>} props */
export const openStart = (props) => openOverlay({ mod: "workbench-start", kind: "popup", ...popupSize(START_SIZE.width, START_SIZE.height), props });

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
export function startIn(view, { id }, cx) {
  const { target } = view;
  if (targetsBranch(target)) return startWorktree(view, id, cx);
  start(view, target.folder, [workbenchPath(appHome()), "--here", ...sessionArgs(view, id)]);
}

/** @param {RepoStart} view @param {string} id @param {Context} cx */
function startWorktree(view, id, cx) {
  const target = /** @type {import("./model.js").BranchTarget} */ (view.target), folder = target.primary;
  const argv = newWorktreeArgs(target, id, repoDir(view.repo.key), workbenchPath(appHome()));
  if (!target.gone) return start(view, folder, argv);
  if (!view.firstAct()) return;
  // The stale record must be gone before wt switch runs, even if the popup closes.
  outlive(cx, dropStale(folder, target.branch), `Cannot open ${target.branch}`, () => run("space.new", { folder, machine: "", argv }));
  view.dismiss();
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
      notify({ title: failed, body: errorMessage(e), level: "error" });
    }
  }, { owner: null });
}

/** Runs the launcher and gives what it prints. @param {string[]} args @param {string} [cwd] */
export async function workbench(args, cwd) {
  const r = await exec(workbenchPath(appHome()), args, { cwd });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^workbench: /, "") || `workbench exited with ${r.code}`);
  return r.stdout;
}
