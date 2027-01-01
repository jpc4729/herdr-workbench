// What the tab shows: the text to edit, the Markdown as it reads, or why there is no text. And the bar below it.
import { div } from "gpui-kit";
import { Editor, TextView, h_flex, v_flex } from "gpui-base";
import { layoutOptions, shared } from "herdr";
import { copyText } from "../../../shared/window/copy.js";
import { spacer, textButton } from "../../../shared/ui/controls/button.js";
import { toggle } from "../../../shared/ui/controls/choice.js";
import { PAD, TEXT, font, textSize } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { isDirty } from "../../../shared/window/files/editors.js";
import { AUTOSAVE } from "../../../shared/window/files/shared-keys.js";
import { baseName } from "../../../shared/paths.js";
import { onMac, revealLabel } from "../../../shared/window/platform.js";
import { reveal } from "../../../shared/window/files/outside.js";
import { formatShortcut } from "../../../shared/ui/shortcut.js";

/** @import { Context, FocusHandle } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { OpenFile } from "../state/file.js" */
/** `press` gives the keyboard back to the text and then does the work. @typedef {{ file: OpenFile, rendered: boolean, press: (work: (cx: Context) => unknown) => (cx: Context) => void, toggleRendered: (cx: Context) => void }} Page */

/** @param {OpenFile} file */
export const textPage = ({ editor, path }) => Editor.new(editor).accessibility_label(`Text of ${baseName(path)}`)
  .font_family(font()).text_size(Number(layoutOptions().editor_text) || textSize()).line_height(1.5).flex_1().min_h(0);

/** @param {OpenFile} file @param {FocusHandle} handle */
export const markdownPage = ({ editor, path }, handle) => v_flex().id("markdown").role("document").accessibility_label(`Preview of ${baseName(path)}`)
  .track_focus(handle).tab_index(0).flex_1().min_h(0).overflow_y_scroll().px(24).py(16).text_size(TEXT)
  // The files of a checkout are not all the person's own, so their HTML stays text.
  .child(TextView.markdown("markdown-text", editor.value()).raw_html(false).selectable(true)
    // Nor are their links: only a web page opens.
    .on_link_click((url, cx) => { if (/^https?:/i.test(url)) cx.open_url(url); }));

/** @param {OpenFile} file @param {State} failure @param {Theme} t */
export function failurePage({ path, on, key }, failure, t) {
  const kept = isDirty(key) ? "Your unsaved edits are kept." : "";
  // Only a file that is there has a way out.
  const buttons = failure.text && path ? [
    ...(on ? [] : [textButton({ id: "reveal", text: revealLabel(), press: (cx) => { cx.spawn(() => reveal(path, path.slice(0, path.lastIndexOf("/")) || "/")); } }, t)]),
    textButton({ id: "copy-path", text: "Copy path", press: (cx) => copyText(cx, "path", path) }, t),
  ] : [];
  return v_flex().p(PAD).gap(8).child(stateNote({ ...failure, text: [failure.text, kept].filter(Boolean).join(" ") }, t))
    .when(buttons.length > 0, (el) => el.child(h_flex().gap(8).children(buttons)));
}

/** @param {Page} page @param {Theme} t */
function renderedButton({ rendered, press, toggleRendered }, t) {
  const [text, about] = rendered ? ["Edit", "Show the text"] : ["Preview", "Show the Markdown as it reads"];
  return textButton({ id: "rendered", text, about: `${about} (${formatShortcut("cmd-shift-v", onMac())})`, press: press(toggleRendered) }, t);
}

/** In the corner with the least text, where there is no bar. @param {Page} page @param {Theme} t */
export const floatingButton = (page, t) => div().absolute().right(16).bottom(8).child(renderedButton(page, t));

/** @param {Page} page @param {Theme} t */
export function editorBar(page, t) {
  const { file, press } = page, { on, note, conflict, dirty, gone } = file;
  return h_flex().id("editor-bar").flex_none().h(34).gap(8).px(10).items_center().border_t_1().border_color(t.border).child(spacer())
    .when(file.isMarkdown(), (el) => el.child(renderedButton(page, t)))
    .when(!on && !note, (el) => el.child(toggle({
      id: "autosave", on: Boolean(shared(AUTOSAVE)), label: "Auto save", text: "Auto save", about: "Save edits of all files 1 second after you stop typing",
      change: (_on, cx) => press((cx) => file.auto.toggle(cx))(cx),
    }, t)))
    .when(!on, (el) => el.child(textButton({
      id: "save", text: "Save", about: `Write your edits to the file (${formatShortcut("cmd-s", onMac())})`, off: conflict || !(dirty || gone), press: press((cx) => cx.spawn((cx) => file.save(cx))),
    }, t)));
}
