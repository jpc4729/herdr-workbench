// What the person must know of the file, above its text: that the disk has other text, or that a save did not work.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { askFirst, shortName } from "../../../shared/window/ask.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { GAP, PAD } from "../../../shared/ui/look.js";
import { baseName } from "../../../shared/window/files/open.js";
import { onMac } from "../../../shared/window/files/reveal.js";
import { formatShortcut } from "../../../shared/window/shortcut.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { OpenFile } from "../document/file.js" */
/** `loses`: it destroys work. @typedef {{ id: string, text: string, about: string, loses?: boolean, run: (cx: AsyncContext) => unknown }} Action */
/** @typedef {{ text: string, alert?: boolean, actions?: Action[] }} Notice */

/** @param {OpenFile} file @returns {Action} */
const discard = (file) => ({ id: "discard", text: "Discard my edits", about: `Load the text on disk. ${formatShortcut("secondary-z", onMac())} brings your edits back`, run: (cx) => file.reload(cx) });

/** The yes comes back as a command, because the dialog is another mod. @param {OpenFile} file @returns {Action} */
const overwrite = ({ key, path }) => ({
  id: "overwrite", text: "Overwrite…", about: "Replace the text on disk with yours", loses: true,
  run: () => askFirst({
    title: "Replace the newer text on disk?", detail: `Another program changed “${shortName(baseName(path))}” after you opened it. Your text takes the place of that change.`,
    verb: "Overwrite", destructive: true, command: { name: `workbench-editor.overwrite:${JSON.stringify(key)}` },
  }),
});

/** @param {OpenFile} file @returns {Notice[]} */
export function noticesOf(file) {
  const { on, note, conflict, restored, gone, locked, saveError, readError, drafts } = file, again = note && !locked ? "Your next edit creates it again." : "Save to create it again.";
  if (!file.editor) return [];
  /** @type {(Notice | false)[]} */
  const all = [
    Boolean(on) && { text: `Read-only, because this file is on ${on}.` },
    conflict && { text: "This file changed on disk.", alert: true, actions: [discard(file), overwrite(file)] },
    !conflict && restored && { text: "Your unsaved edits are back.", actions: gone ? [] : [discard(file)] },
    locked && !gone && { text: "This file is read-only. Save replaces it anyway.", alert: true },
    // A note saves its edits, so typing is enough.
    file.deleted() && { text: `This file was deleted on disk. ${again}`, alert: true },
    Boolean(saveError) && !conflict && { text: `Not saved: ${saveError}`, alert: true },
    Boolean(readError) && { text: `Cannot read the file on disk: ${readError}`, alert: true },
    Boolean(drafts.error) && { text: `No backup of your unsaved edits: ${drafts.error}`, alert: true },
  ];
  return all.filter((notice) => notice !== false);
}

/** @param {Notice[]} notices @param {(action: Action) => (cx: import("gpui-kit").Context) => void} press @param {Theme} t */
export const noticeList = (notices, press, t) => v_flex().id("editor-notices").flex_none().border_b_1().border_color(t.border).line_height("18px")
  .children(notices.map(({ text, alert, actions = [] }) => h_flex().role(alert ? "alert" : "status").flex_none().min_h(32).px(PAD).py(5).gap(GAP).items_center().text_color(alert ? t.foreground : t.muted)
    .when(Boolean(alert), (el) => el.child(icon(ICON.warning, 14).text_color(t.blocked)))
    .child(div().flex_1().min_w(0).child(text))
    .children(actions.map((action) => textButton({ id: action.id, text: action.text, about: action.about, press: press(action) }, t).when(Boolean(action.loses), (el) => el.text_color(t.blocked))))));
