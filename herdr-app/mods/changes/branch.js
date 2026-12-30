// The row with the branch of the checkout: its commits to push and to pull, Push,
// and the dialog that commits and pushes or opens a pull request. The sidebar
// runs both under its locks, and only on this Mac.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { layout, notify, run, setShared, shared } from "herdr";
import { gitState, trackArgs } from "../../shared/git-state.js";
import { findNode } from "../../shared/layout.js";
import { spacesIcon } from "../../shared/paths.js";
import { READ } from "./git.js";

/** @import { AsyncContext, Color, Context, Element } from "gpui-kit" */
/** @import { At } from "./git.js" */
/** @typedef {{ name: string | null, upstream: string | null, gone: boolean, ahead: number, behind: number, target: string, commit: string | null }} Branch `name`: null on no branch. `target`: the branch of the remote that a push changes, or "". */

const START = 500; // for a sidebar that was hidden since the app started
const RETRY = 250, TRIES = 8;
let waiting = false;

/** The branch of the checkout, or null if Git does not answer. @param {At} at @returns {Promise<Branch | null>} */
export async function readBranch({ exec, root, on }) {
  /** @param {string[]} args */
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  try {
    const head = await git(["symbolic-ref", "-q", "HEAD"]), ref = head.stdout.trim();
    if (head.code > 1 || (head.code === 0 && !ref)) return null; // 1 is a detached HEAD
    const track = ref ? await git(trackArgs(ref)) : null;
    if (track && track.code !== 0) return null;
    const { branch, upstream, gone, ahead, behind, pushTarget } = gitState(ref, track?.stdout ?? "");
    const commit = track?.stdout.split("\n")[0].split("\t")[4] || null;
    return { name: branch, upstream, gone, ahead, behind, target: pushTarget?.remoteRef.slice("refs/heads/".length) ?? "", commit };
  } catch {
    return null;
  }
}

/** The sidebar takes the request once, and checks the checkout, the branch and for a push its upstream again. @param {"push" | "finish"} what @param {string} path @param {Branch} branch @param {AsyncContext} cx @param {{ above: string, cwd: string }} [below] the folder of the terminal and its own path to the checkout, if that is only below it */
export async function askSidebar(what, path, { name, upstream }, cx, below) {
  if (waiting) return; // a second click in the same moment
  waiting = true;
  try {
    // Commands reach only visible mods, and a mod starts when it first shows.
    if (findNode(layout(), "sidebar")?.hidden) {
      run("layout.show", { id: "sidebar" });
      await cx.sleep(START);
    }
    const key = `workbench-changes.${what}`, at = Date.now();
    const waits = () => /** @type {{ at: number } | null} */ (shared(key))?.at === at;
    setShared(key, { path, branch: name, upstream, at, ...below });
    // A sidebar that takes longer to start does not get the first command.
    for (let tries = 0; tries < TRIES && waits(); tries++) {
      run(`workbench-spaces.${what}`);
      await cx.sleep(RETRY);
    }
    if (!waits()) return;
    setShared(key, null);
    notify({ level: "warning", title: "The sidebar did not answer", body: "Nothing was committed or pushed. Try again." });
  } finally {
    waiting = false;
  }
}

/** @param {number} n */
const commits = (n) => `${n} ${n === 1 ? "commit" : "commits"}`;

/** Why Push is off, or "". @param {Branch} branch */
const block = ({ name, upstream, behind, target }) => !target ? "The upstream is not a branch of a remote"
  // Such as a new branch from origin/main. One click must not change main.
  : target !== name ? `The upstream, ${upstream}, has a different branch name`
  : behind ? `Pull first: ${commits(behind)} to pull, as of the last fetch` : "";

/** A button in the rows at the top of the panel. `press` hears the pointer before the click. @param {string} id @param {string} label @param {string} tip @param {Record<string, Color>} t @param {{ dim?: boolean, press: () => void, click: (cx: Context) => void }} state */
export const rowButton = (id, label, tip, t, { dim = false, press, click }) => Button.new(id).disabled(dim).accessibility_label(tip).tooltip(tip)
  .flex().flex_none().items_center().h(22).px(8).rounded(5).text_size(11.5).border_1().border_color(t.border).focus((s) => s.border_color(t.accent))
  .text_color(dim ? t.dim : t.foreground).when(!dim, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_mouse_down("left", press).on_click((_e, cx) => click(cx))).child(label);

/**
 * @param {Branch} branch @param {Record<string, Color>} t
 * @param {{ local: boolean, off: boolean, commit: boolean, press: () => void, ask: (what: "push" | "finish", cx: Context) => void }} state `commit`: the dialog has something to commit
 * @returns {Element}
 */
export function branchRow(branch, t, { local, off, commit, press, ask }) {
  const { name, upstream, gone, ahead, behind } = branch, shown = name ?? "No branch";
  const about = !name ? "A detached HEAD: a new commit belongs to no branch" : !upstream ? "No upstream branch yet" : gone ? `${upstream} was deleted` : `Follows ${upstream}`;
  /** @param {string} id @param {string} label @param {string} tip @param {boolean} dim @param {(cx: Context) => void} click */
  const button = (id, label, tip, dim, click) => rowButton(id, label, tip, t, { dim, press, click });
  /** @param {string} id @param {string} text @param {string} tip */
  const count = (id, text, tip) => div().id(id).flex_none().text_size(11.5).text_color(t.muted).tooltip(tip).child(text);
  const why = block(branch);
  return h_flex().id("changes-branch").role("group").accessibility_label(`Branch ${shown}. ${about}`).flex_none().h(36).pl(14).pr(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
    .child(svg(spacesIcon("git-branch")).size(13).flex_none().text_color(t.muted))
    .child(div().id("changes-branch-name").flex_1().min_w(0).truncate().text_color(name ? t.foreground : t.muted).tooltip(`${shown}\n${about}`).child(shown))
    .when(behind > 0, (el) => el.child(count("changes-behind", `↓${behind}`, `${commits(behind)} to pull, as of the last fetch`)))
    .when(ahead > 0 && !local, (el) => el.child(count("changes-ahead", `↑${ahead}`, `${commits(ahead)} to push`)))
    .when(ahead > 0 && local, (el) => el.child(button("changes-push", `Push ↑${ahead}`, why || `Push ${commits(ahead)} to ${upstream}`, off || Boolean(why), (cx) => ask("push", cx))))
    .when(local && Boolean(name) && commit, (el) => el.child(button("changes-finish", "Commit and push…", "Commit and push, or move the changes to a new worktree and open a pull request", off, (cx) => ask("finish", cx))));
}
