// The branch step: the name of the branch of a new worktree, which Git and the rule of the profile must take.
import { appHome, home, readTextFile } from "herdr";
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { errorText } from "../../../shared/errors.js";
import { branchError, readBranchRule } from "../../../shared/git/branch-name.js";
import { tilde, workbenchRoot, worktreeFolder } from "../../../shared/paths.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { ICON } from "../../../shared/ui/icon.js";
import { SMALL } from "../../../shared/ui/look.js";
import { newBranchProblem, repoDir } from "./git.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { BranchRule } from "../../../shared/git/branch-name.js" */
/** @typedef {import("../main.js").default} RepoStart */

export class NewBranch {
  input = InputState.new({ placeholder: "Branch name" });
  help = "Any name that Git takes, then Enter to choose an account";
  /** Why the name cannot be used, until the user changes it. @type {string | null} */
  message = null;
  /** The name that the message is about. */
  checked = "";
  /** @type {Promise<BranchRule | null>} */
  rule = Promise.resolve(null);
  /** @type {symbol | null} */
  check = null;

  /** @param {RepoStart} view */
  constructor(view) {
    this.view = view;
    this.input.on("change", (_e, cx) => {
      if (this.input.value() !== this.checked) this.message = null;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
  }

  /** @param {Context} cx */
  readRule(cx) {
    this.rule = readBranchRule(readTextFile, workbenchRoot(appHome()));
    cx.spawn(async (cx) => {
      const rule = await this.rule;
      if (rule?.help) this.help = rule.help;
      cx.notify();
    });
  }

  /** The name that the user typed in the list of branches, checked at once. @param {string} name @param {Context} cx */
  fill(name, cx) {
    this.input.set_value(name);
    this.verify(cx, () => {});
  }

  // A good name goes to the accounts, which workbench lists from the primary clone, where wt makes the worktree.
  /** @param {Context} cx */
  submit(cx) {
    this.verify(cx, (branch, cx) => this.view.newWorktree({ branch }, cx));
  }

  // Checks the name in the field, then runs `then` or shows why not until the field changes.
  // An answer for a name that is no longer there does nothing.
  /** @param {Context} cx @param {(branch: string, cx: Context) => void} then */
  verify(cx, then) {
    const { view } = this, text = this.input.value(), branch = text.trim(), check = this.check = Symbol();
    cx.spawn(async (cx) => {
      const why = branchError(branch, await this.rule)
        ?? await newBranchProblem(view.repo.path, worktreeFolder(repoDir(view.repo.key), branch), branch).catch(errorText);
      if (view.closed || view.step !== "branch" || this.check !== check || this.input.value() !== text) return;
      this.message = why;
      this.checked = text;
      if (!why) then(branch, cx);
      cx.notify();
    });
  }

  /** The field, with the message of the rule, else where the worktree goes. @param {Theme} t */
  draw(t) {
    const { view, input, message } = this, branch = input.value().trim();
    const help = branch ? `In ${tilde(worktreeFolder(repoDir(view.repo.key), branch), home())}` : this.help;
    return v_flex().flex_none().gap(4)
      .child(textField({ id: "rs-branch", input, label: "New branch name", typing: view.typing(input), wrong: Boolean(message), size: "dialog", icon: ICON.newWorktree }, t))
      .child(div().id("rs-branch-help").px(8).text_size(SMALL).line_height("18px").text_color(message ? t.blocked : t.muted)
        .when(Boolean(message), (el) => el.role("alert").accessibility_label(message)).child(message ?? help));
  }
}
