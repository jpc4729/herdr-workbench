// The field of the branch step, with why the name cannot be used, else where the worktree goes.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { ICON } from "../../../shared/ui/icon.js";
import { SMALL } from "../../../shared/ui/look.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { NewBranch } from "../state/new-branch.js" */

/** @param {NewBranch} step @param {boolean} typing @param {Theme} t */
export function newBranchField(step, typing, t) {
  const { input, message } = step, branch = input.value().trim(), help = branch ? `In ${tilde(step.folder(branch), home())}` : step.help;
  return v_flex().flex_none().gap(4)
    .child(textField({ id: "rs-branch", input, label: "New branch name", typing, wrong: Boolean(message), size: "dialog", icon: ICON.newWorktree }, t))
    .child(div().id("rs-branch-help").px(8).text_size(SMALL).line_height("18px").text_color(message ? t.blocked : t.muted)
      .when(Boolean(message), (el) => el.role("alert").accessibility_label(message)).child(message ?? help));
}
