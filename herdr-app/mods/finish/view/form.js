// The Commit form: the checkout, the choices, the changed files, and each field with what is wrong in it.
import { div } from "gpui-kit";
import { Scrollbar, Textarea, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { radioRows } from "../../../shared/ui/controls/choice.js";
import { fieldFrame, textField } from "../../../shared/ui/controls/field.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { changedFile, groupTitle } from "../../../shared/git/checkout/changed-files.js";
import { rowKey } from "../../../shared/git/checkout/groups.js";
import { PANEL_ROW, SMALL, TEXT, focusRing } from "../../../shared/ui/look.js";
import { choices, files } from "../model.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Reply, ReviewProps } from "../model.js" */
/** @import { Form } from "../state/form.js" */

const LIST_TOP = 8, LIST_LOW = LIST_TOP + 1 + 3 * PANEL_ROW; // px above the files, and the least height: the border, a title and two files

/** @param {ReviewProps} review @param {Theme} t */
function checkoutLine({ path = "", branch = "", files: count, staged, untracked }, t) {
  const counts = `${files(count)} · ${staged} staged · ${untracked} untracked`;
  return h_flex().gap(8).items_center().flex_none()
    .child(icon(ICON.checkout, 14).text_color(t.muted))
    .child(h_flex().id("checkout").flex_1().min_w(100).gap(8).font_semibold().tooltip(`${path}\n${branch}`)
      .child(div().min_w(0).truncate().child(path))
      .child(div().flex_none().text_color(t.muted).child("›"))
      .child(div().min_w(0).truncate().child(branch)))
    .child(div().id("counts").min_w(0).truncate().tooltip(counts).text_size(SMALL).text_color(t.muted).child(counts));
}

/** The other files of a commit of only the staged ones stay as they are. @param {Form} form @param {Theme} t */
function fileList(form, t) {
  const { rows, files } = form, onlyStaged = form.action === "staged";
  const list = v_virtual_list("finish-files", rows.length, PANEL_ROW, (i) => rowKey(rows[i].group, rows[i].file?.path), ({ start, end }) => rows.slice(start, end).map((row) => {
    const { group, file } = row;
    return file ? changedFile({ path: file.path, letter: group === "staged" ? file.staged : file.changes, group }, { quiet: onlyStaged && group === "changes" }, t).pr(14) : groupTitle(row, t);
  }));
  // Give the virtual list a definite height even when the outer form scrolls.
  return focusRing(v_flex().id("paths"), t).role("list").accessibility_label("Changed files").tab_index(0)
    .on_key_down(({ key }, cx) => { if (form.scrollFiles(key)) cx.stop_propagation(); })
   .relative().flex_auto().h(LIST_LOW).min_h(LIST_LOW).pt(LIST_TOP).border_t(1).border_color(t.border).text_size(TEXT)
    .child(list.track_scroll(files.scroll).size_full())
    .child(Scrollbar.vertical("finish-files").absolute().inset_0());
}

/** A field with its name, what goes in it, and below it what is wrong. @param {string} label @param {Element} frame @param {Theme} t @param {{ error?: string, hint?: string }} about */
const labeled = (label, frame, t, { error = "", hint = "" }) => v_flex().gap(6).flex_none()
  .child(h_flex().gap(8).items_center().text_size(SMALL).text_color(t.muted).child(div().flex_none().font_semibold().child(label))
    .when(Boolean(hint), (el) => el.child(div().min_w(0).truncate().child(hint))))
  .child(frame)
  .when(Boolean(error), (el) => el.child(div().role("alert").text_size(SMALL).text_color(t.blocked).child(error)));

/** @param {Form} form @param {string | undefined} error @param {Theme} t */
function branchField({ branch, typing }, error, t) {
  const label = "New branch";
  return labeled(label, textField({ id: "branch", input: branch, label: error ? `${label}. ${error}` : label, typing: typing === "branch", wrong: Boolean(error), size: "dialog" }, t), t, { error });
}

/** @param {Form} form @param {string | undefined} error @param {Theme} t */
function messageField({ message, typing, action }, error, t) {
  const label = "Commit message", hint = action === "pr" ? "The first line is the PR title and the rest is its text" : "The first line is the subject";
  return labeled(label, fieldFrame("message", { typing: typing === "message", wrong: Boolean(error) }, t).px(10).py(8)
    .child(Textarea.new(message.input).accessibility_label([label, hint, error].filter(Boolean).join(". ")).w_full().text_size(TEXT).line_height("18px").text_color(t.foreground)), t, { error, hint });
}

/** All between the title and the buttons. It scrolls. @param {Form} form @param {Reply} reply @param {boolean} tight @param {Theme} t */
export function drawForm(form, { detail, errors, expired }, tight, t) {
  const { review, action, scroll } = form;
  // The scrollbar goes in the space around the dialog, so that the fields end where the buttons do.
  return v_flex().id("review-form").flex_1().min_h(0).when(!tight, (el) => el.mr(-10)).pr(10).overflow_y_scrollbar().mode("always").track_scroll(scroll).gap(tight ? 4 : 12)
    .child(checkoutLine(review, t))
    .child(radioRows({ id: "actions", label: "What to commit", options: choices(review), current: action, choose: (action, cx) => form.choose(action, cx) }, t))
    .child(fileList(form, t))
    .when(action === "pr", (el) => el.child(branchField(form, errors.branch, t)))
    .child(messageField(form, errors.message, t))
    .child(div().id("detail").flex_none().role(expired ? "alert" : "status").text_size(SMALL).text_color(expired ? t.blocked : t.muted).child(detail));
}
