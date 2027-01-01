// What the panel draws of its own state: its title, why the last look failed, and the files with the
// preview below them. The other parts have a file each.
import { div } from "gpui-kit";
import { Scrollbar } from "gpui-base";
import { letterColor } from "../../../shared/git/checkout/letter-color.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { panelHeader } from "../../../shared/ui/layout/panel.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { thousands, total as counted } from "../../../shared/words.js";
import { drawPreview, previewHeight } from "../diff/view/preview.js";
import { failedLook } from "./notes.js";

/** @import { Element, FocusHandle } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Checkout, Look } from "../state/checkout.js" */
/** @import { Keyboard } from "./keyboard.js" */
/** @import { FileList } from "./list.js" */

const LOW = 44; // px that the list of files keeps in a short panel

/** @param {Checkout} checkout @param {Theme} t */
export function titleRow({ repos, total, shown, add, del }, t) {
  if (repos) return panelHeader("Git", t, { count: counted(repos.repos.length + repos.more, "repository", "repositories") });
  /** @param {number} sum @param {string} sign @param {"A" | "D"} letter */
  const lines = (sum, sign, letter) => sum ? [div().flex_none().text_size(SMALL).text_color(letterColor(letter)).child(`${sign}${thousands(sum)}`)] : [];
  // Else the sum would leave out files, and nobody could see it.
  return panelHeader("Git", t, { count: total ? counted(total, "file") : "", controls: shown === total ? [...lines(add, "+", "A"), ...lines(del, "−", "D")] : [] });
}

/** @param {{ checkout: Checkout, keyboard: Keyboard, retry: FocusHandle }} panel @param {Look} look @param {Theme} t */
export function failurePart({ checkout, keyboard, retry }, { failed, retrying }, t) {
  const button = textButton(tryAgain("Reads the changes again", (cx) => {
    keyboard.endPress();
    checkout.refresh(cx, true);
    cx.notify();
  }, { id: "changes-retry", busy: retrying, text: retrying ? "Trying again…" : "Try again" }), t).track_focus(retry);
  return failedLook(failed, checkout.files.length > 0, keyboard.own(button), t);
}

/** The preview takes the room that the files leave, or else its own height up to a half. @param {{ checkout: Checkout, list: FileList }} panel @param {{ ring: string, room: number }} state `room`: the px for both, or 0 @param {Theme} t @returns {Element[]} */
export function filesPart({ checkout: { preview, shown, total }, list }, { ring, room }, t) {
  const own = list.height(), need = previewHeight(preview);
  const below = div().relative().min_h(0).child(drawPreview(preview, t));
  return [
    div().flex_1().min_h(LOW).max_h(own).child(list.draw({ ring, chosen: preview.open }, t)),
    ...shown < total ? [div().id("changes-limit").flex_none().px(PAD).py(4).text_size(SMALL).text_color(t.muted).child(`Showing ${thousands(shown)} of ${thousands(total)} files`)] : [],
    room ? below.flex_none().h(Math.min(need, Math.max(room / 2, room - own))) : below.flex_1(), // before the first draw nobody knows the room
  ];
}

/** Why no file shows. @param {Look} look @returns {State} */
function nothing({ root, first, outside }) {
  if (outside) return { title: "Not a Git repository", text: "The folder of the terminal is in no repository, and has none below it." };
  if (first) return { title: "Loading changes…", kind: "loading" };
  return root ? { title: "No uncommitted changes" } : { title: "No folder", text: "Select a terminal to see the changes in its folder." };
}

/** What stands in place of the files. @param {Look} look @param {Theme} t @returns {Element[]} */
export const emptyPart = (look, t) => look.failed ? [div().flex_1()] : [ // the failure says it all
  div().id("changes-list").flex_1().min_h(LOW).overflow_y_scroll().px(PAD).py(8).child(stateNote(nothing(look), t)),
  Scrollbar.vertical("changes-list").absolute().inset_0(),
];
