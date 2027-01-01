// The branch step: the name of the branch of a new worktree, which Git and the rule of the profile must take.
import { InputState } from "gpui-base";
import { errorText } from "../../../shared/errors.js";
import { branchError } from "../../../shared/git/branch-name.js";
import { branchRule } from "../../../shared/git/branch-rule.js";
import { worktreeFolder } from "../../../shared/paths.js";
import { newBranchProblem, repoDir } from "../data/git.js";

/** @import { Context } from "gpui-kit" */
/** @import { BranchRule } from "../../../shared/git/branch-name.js" */
/** @import { Steps } from "./steps.js" */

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

  /** @param {Steps} steps */
  constructor(steps) {
    this.steps = steps;
    this.input.on("change", (_e, cx) => {
      if (this.input.value() !== this.checked) this.message = null;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
  }

  /** @param {Context} cx */
  readRule(cx) {
    this.rule = branchRule();
    cx.spawn(async (cx) => {
      const rule = await this.rule;
      if (rule?.help) this.help = rule.help;
      cx.notify();
    });
  }

  arrive() {
    this.message = null;
    this.check = null; // it was for the repo before
  }

  /** The folder of the new worktree. @param {string} branch */
  folder(branch) {
    return worktreeFolder(repoDir(this.steps.repo.key), branch);
  }

  /** The name that the user typed in the list of branches, checked at once. @param {string} name @param {Context} cx */
  fill(name, cx) {
    this.input.set_value(name);
    this.verify(cx, () => {});
  }

  // A good name goes to the accounts, which are those of the primary clone, where wt makes the worktree.
  /** @param {Context} cx */
  submit(cx) {
    this.verify(cx, (branch, cx) => this.steps.newWorktree({ branch }, cx));
  }

  // Checks the name in the field, then runs `then` or shows why not until the field changes.
  // An answer for a name that is no longer there does nothing.
  /** @param {Context} cx @param {(branch: string, cx: Context) => void} then */
  verify(cx, then) {
    const { steps } = this, text = this.input.value(), branch = text.trim(), check = this.check = Symbol();
    cx.spawn(async (cx) => {
      const why = branchError(branch, await this.rule)
        ?? await newBranchProblem(steps.repo.path, this.folder(branch), branch).catch(errorText);
      if (steps.step !== "branch" || this.check !== check || this.input.value() !== text) return;
      this.message = why;
      this.checked = text;
      if (!why) then(branch, cx);
      cx.notify();
    });
  }
}
