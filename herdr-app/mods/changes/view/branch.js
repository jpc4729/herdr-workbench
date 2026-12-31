// The row with the branch of the checkout: its commits to pull and to push, and the menu with all Git actions. The sidebar
// runs them under its locks, and only on this Mac.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { CONFIG_ARGS, repoConfig } from "../../../shared/git/config.js";
import { branchState } from "../../../shared/git/checkout/facts.js";
import { followed, followedArgs, gitState, publishTarget } from "../../../shared/git/checkout/state.js";
import { branchProblem, can, cannot, commits, transfers } from "../../../shared/git/transfers.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { PAD, SMALL, TEXT } from "../../../shared/ui/look.js";
import { READ } from "../git/commands.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Action, Conflict, GitOp } from "../../../shared/git/menu.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { At } from "../git/commands.js" */
/**
 * `publish`: where a branch without an upstream goes. `hasRemote`: the repository has a remote for that. `ffOnly`: a pull only moves the branch forward.
 * @typedef {ReturnType<typeof gitState> & { publish: ReturnType<typeof publishTarget> | null, hasRemote: boolean, ffOnly: boolean }} Branch
 */

/** The branch of the checkout, or null if Git does not answer. @param {At} at @returns {Promise<Branch | null>} */
export async function readBranch({ exec, root, on }) {
  /** @param {string[]} args */
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  /** An unset config key is a valid answer. @param {string[]} args */
  const output = async (args) => {
    const { code, stdout, stderr } = await git(args);
    if (code !== 0 && !(args[0] === "config" && code === 1)) throw Error(stderr);
    return stdout;
  };
  try {
    const state = await branchState(root, on, git);
    if (!state) return null;
    if (state.detached) {
      const commit = (await output(["rev-parse", "--verify", "HEAD"])).trim();
      return commit ? { ...state, commit, publish: null, hasRemote: false, ffOnly: false } : null;
    }
    const { branch, commit, upstream, ahead, behind } = state, alone = branch && !upstream;
    const remotes = alone ? (await output(["remote"])).split("\n").filter(Boolean) : [];
    return {
      ...state, publish: alone ? publishTarget({ branch, commit, remotes, follows: followed(await output(followedArgs(branch))) }) : null, hasRemote: remotes.length > 0,
      ffOnly: ahead > 0 && behind > 0 && repoConfig(await output(CONFIG_ARGS)).ffOnly, // only then it matters
    };
  } catch {
    return null;
  }
}

/** What the network actions would do, or why they cannot. The sidebar checks the checkout again. @param {Branch} branch @param {Conflict | null} conflict */
const networkActs = (branch, conflict) => transfers({ ...branch, conflict }, { ffOnly: branch.ffOnly });

/** The Git actions as the menu of the panel shows them. The ones without a state can always run. @param {Branch} branch @param {{ files: number, conflict: Conflict | null, terminal: boolean }} state @returns {Partial<Record<GitOp, Action>>} */
export function actsOf(branch, { files, conflict, terminal }) {
  const finish = branchProblem({ ...branch, conflict }) ?? (!files ? cannot("No changes to commit", "no changes") : !terminal ? cannot("Show a terminal of this checkout first", "no terminal") : can("Review the files, then commit, push or open a pull request"));
  return { ...networkActs(branch, conflict), finish };
}

/**
 * @param {Branch} branch @param {Theme} t
 * @param {{ conflict: Conflict | null, local: boolean, off: boolean, menu: Element, press: (op: "pull" | "push", cx: Context) => void, own: (button: Element) => Element }} state `off`: Git works now. `own` prepares a button for the panel
 * @returns {Element}
 */
export function branchRow(branch, t, { conflict, local, off, menu, press, own }) {
  const { branch: name, upstream, gone, ahead, behind, publish, hasRemote } = branch, shown = name ?? "No branch", { pull, push } = networkActs(branch, conflict);
  const about = !name ? "A detached HEAD: a new commit belongs to no branch" : !upstream ? publish.known ? `Follows a branch of ${publish.remote} that this checkout does not fetch` : "No upstream branch yet" : gone ? `${upstream} was deleted` : `Follows ${upstream}`;
  /** @param {string} id @param {string} text @param {string} tip */
  const count = (id, text, tip) => div().id(id).flex_none().text_size(SMALL).text_color(t.muted).tooltip(tip).child(text);
  /** @param {"pull" | "push"} op @param {string} text @param {Action} act */
  const button = (op, text, act) => own(textButton({ id: `changes-${op}`, text, about: act.tip, off: off || !act.enabled, press: (cx) => press(op, cx) }, t));
  return h_flex().id("changes-branch").role("group").accessibility_label(`Branch ${shown}. ${about}`).flex_none().h(36).pl(PAD).pr(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(TEXT)
    .child(icon(ICON.checkout, 13).text_color(t.muted))
    .child(div().id("changes-branch-name").flex_1().min_w(0).truncate().text_color(name ? t.foreground : t.muted).tooltip(`${shown}\n${about}`).child(shown))
    .when(!local && behind > 0, (el) => el.child(count("changes-behind", `↓${behind}`, `${commits(behind)} to pull, as of the last fetch`)))
    .when(!local && ahead > 0, (el) => el.child(count("changes-ahead", `↑${ahead}`, `${commits(ahead)} to push`)))
    .when(local && behind > 0, (el) => el.child(button("pull", `Pull ↓${behind}`, pull)))
    .when(local && ahead > 0, (el) => el.child(button("push", `Push ↑${ahead}`, push)))
    .when(local && Boolean(name) && !upstream && hasRemote, (el) => el.child(button("push", publish.known ? "Push" : "Publish branch", push)))
    .when(local, (el) => el.child(menu));
}
