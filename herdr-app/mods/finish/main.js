// The Commit dialog. The sidebar owns the Git snapshot and runs a confirmed action once.
// This dialog gets only display data and the command for that review.
import { View, div } from "gpui-kit";
import { InputState, ScrollHandle, Scrollbar, Textarea, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, props, run, setShared, theme } from "herdr";
import { choices, files, review } from "./model.js";
import { buttonRow, textButton } from "../../shared/ui/controls/button.js";
import { changedFile, groupRows, groupTitle, rowKey } from "../../shared/ui/lists/changed-files.js";
import { radioRows } from "../../shared/ui/controls/choice.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { fieldFrame, textField } from "../../shared/ui/controls/field.js";
import { ICON, icon } from "../../shared/ui/icon.js";
import { PANEL_ROW, SMALL, TEXT } from "../../shared/ui/look.js";
import { MessageField } from "../../shared/ui/controls/message.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Action, ReviewProps } from "./model.js" */

const TITLE = "Commit changes";
const LIST_TOP = 8, LIST_LOW = LIST_TOP + 1 + 3 * PANEL_ROW; // px above the files, and the least height: the border, a title and two files

export default class RepoFinish extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** @type {ReviewProps} */
  p;
  /** @type {Action | undefined} */
  action;
  /** The field with the keyboard. @type {"message" | "branch" | ""} */
  focused = "";

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.p = { entries: [], files: 0, staged: 0, untracked: 0, ...props() };
    const { entries } = this.p;
    this.rows = groupRows({ staged: entries.filter((entry) => entry.staged), changes: entries.filter((entry) => entry.changes) });
    this.scroll = ScrollHandle.new();
    this.branch = InputState.new({ placeholder: this.p.rule?.help || "restore-filters" });
    /** @param {boolean} on @param {"message" | "branch"} name @param {Context} cx */
    const focus = (on, name, cx) => {
      this.focused = on ? name : "";
      // Checkout, choices and files precede the fields. PR adds the branch first.
      if (on) this.scroll.scroll_to_item(name === "message" && this.action === "pr" ? 4 : 3);
      cx.notify();
    };
    const field = new MessageField({
      placeholder: "Describe the change", rows: [2, 8], changed: (cx) => cx.notify(), focus: (on, cx) => focus(on, "message", cx),
      // Tab goes on to the next control, also from a field that grows. Cmd+Enter confirms from here.
      send: (text, cx) => {
        field.set(text);
        this.confirm();
        if (!this.closed) cx.notify();
      },
    });
    this.message = field.input;
    this.branch.on("change", (_e, cx) => cx.notify());
    this.branch.on("focus", (_e, cx) => focus(true, "branch", cx));
    this.branch.on("blur", (_e, cx) => focus(false, "branch", cx));
    if (checking() || !this.p.command) return;
    const { message = "", action, branch = "" } = this.p.draft ?? {};
    if (message) field.set(message);
    if (branch) this.branch.set_value(branch);
    this.action = action;
    cx.timer.after(Math.max(0, this.p.expires - Date.now()), (cx) => cx.notify());
    this.message.focus();
    cx.timer.after(600, () => { if (this.action === action && !this.focused) this.message.focus(); });
  }

  cancel = () => {
    this.closed = true;
    closeOverlay(this.p.overlay);
  };

  reply() {
    return review(this.p, this.action, this.message.value(), this.branch.value().trim());
  }

  confirm() {
    if (this.closed) return;
    const { request, expired } = this.reply(), { name } = this.p.command;
    if (expired) return this.again();
    if (!request) return;
    setShared("workbench-spaces.finish", { command: name.slice("workbench-spaces.".length), ...request });
    run(name);
    this.cancel();
  }

  /** The sidebar reads the branch again and opens a new dialog with these answers. Nothing is confirmed by this. */
  again() {
    setShared("workbench-finish.again", { ...this.p.again, at: Date.now(), draft: { message: this.message.value(), action: this.action, branch: this.branch.value().trim() } });
    run("workbench-spaces.finish");
    this.cancel();
  }

  /** @param {Theme} t */
  options(t) {
    return radioRows({
      id: "actions", label: "What to commit", options: choices(this.p), current: this.action,
      choose: (action, cx) => {
        this.action = action;
        this.scroll.scroll_to_item(1);
        cx.notify();
      },
    }, t);
  }

  /** @param {Theme} t */
  checkout(t) {
    const { path = "", branch = "", files: count, staged, untracked } = this.p, counts = `${files(count)} · ${staged} staged · ${untracked} untracked`;
    return h_flex().gap(8).items_center().flex_none()
      .child(icon(ICON.checkout, 14).text_color(t.muted))
      .child(h_flex().id("checkout").flex_1().min_w(100).gap(8).font_semibold().tooltip(`${path}\n${branch}`)
        .child(div().min_w(0).truncate().child(path))
        .child(div().flex_none().text_color(t.muted).child("›"))
        .child(div().min_w(0).truncate().child(branch)))
      .child(div().id("counts").min_w(0).truncate().tooltip(counts).text_size(SMALL).text_color(t.muted).child(counts));
  }

  /** @param {Theme} t */
  files(t) {
    const { rows } = this, onlyStaged = this.action === "staged";
    const list = v_virtual_list("finish-files", rows.length, PANEL_ROW, (i) => rowKey(rows[i].group, rows[i].file?.path), ({ start, end }) => rows.slice(start, end).map((row) => {
      const { group, file } = row;
      return file ? changedFile({ path: file.path, letter: group === "staged" ? file.staged : file.changes, group }, { quiet: onlyStaged && group === "changes" }, t).pr(14) : groupTitle(row, t);
    }));
    // Give the virtual list a definite height even when the outer form scrolls.
    return v_flex().id("paths").role("list").accessibility_label("Changed files").relative().flex_auto().h(LIST_LOW).min_h(LIST_LOW).pt(LIST_TOP).border_t(1).border_color(t.border).text_size(TEXT)
      .child(list.size_full())
      .child(Scrollbar.vertical("finish-files").absolute().inset_0());
  }

  /** A field with its name, what goes in it, and below it what is wrong. @param {Theme} t @param {string} label @param {Element} frame @param {string} [error] @param {string} [hint] */
  field(t, label, frame, error, hint) {
    return v_flex().gap(6).flex_none()
      .child(h_flex().gap(8).items_center().text_size(SMALL).text_color(t.muted).child(div().flex_none().font_semibold().child(label))
        .when(Boolean(hint), (el) => el.child(div().min_w(0).truncate().child(hint))))
      .child(frame)
      .when(Boolean(error), (el) => el.child(div().role("alert").text_size(SMALL).text_color(t.blocked).child(error)));
  }

  /** @param {Theme} t @param {string} [error] */
  branchField(t, error) {
    const label = "New branch";
    return this.field(t, label, textField({ id: "branch", input: this.branch, label: error ? `${label}. ${error}` : label, typing: this.focused === "branch", wrong: Boolean(error), size: "dialog" }, t), error);
  }

  /** @param {Theme} t @param {string} [error] */
  messageField(t, error) {
    const label = "Commit message", hint = this.action === "pr" ? "The first line is the PR title and the rest is its text" : "The first line is the subject";
    return this.field(t, label, fieldFrame("message", { typing: this.focused === "message", wrong: Boolean(error) }, t).px(10).py(8)
      .child(Textarea.new(this.message).accessibility_label([label, hint, error].filter(Boolean).join(". ")).w_full().text_size(TEXT).line_height("18px").text_color(t.foreground)), error, hint);
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const size = overlaySize(this.openingSize);
    this.openingSize ??= size;
    const tight = size.height < 190;
    const root = dialogFrame("workbench-finish", t, { tight }).accessibility_label(TITLE)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.cancel();
        cx.stop_propagation();
      })
      .when(!tight, (el) => el.child(dialogTitle(TITLE, this.cancel, t)));
    if (!this.p.command && !checking()) return root.child(div().child("Select a branch in the Workbench layout."));
    const { label, detail, errors, expired, request } = this.reply();
    // The scrollbar goes in the space around the dialog, so that the fields end where the buttons do.
    const form = v_flex().id("review-form").flex_1().min_h(0).when(!tight, (el) => el.mr(-10)).pr(10).overflow_y_scrollbar().mode("always").track_scroll(this.scroll).gap(tight ? 4 : 12)
      .child(this.checkout(t))
      .child(this.options(t))
      .child(this.files(t))
      .when(this.action === "pr", (el) => el.child(this.branchField(t, errors.branch)))
      .child(this.messageField(t, errors.message))
      .child(div().id("detail").flex_none().role(expired ? "alert" : "status").text_size(SMALL).text_color(expired ? t.blocked : t.muted).child(detail));
    return root.child(form).child(buttonRow(
      textButton({ id: "cancel", text: "Cancel", size: "dialog", press: this.cancel }, t),
      textButton({
        id: "confirm", text: label, kind: "primary", size: "dialog", off: !request && !expired, press: () => this.confirm(),
        about: expired ? "Reads the branch again and commits nothing" : "Also with ⌘↵ in the message",
      }, t),
    ));
  }
}
