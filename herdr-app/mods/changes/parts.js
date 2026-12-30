// What the panel draws of its own state: its title, the row of the branch, why the last look failed, and the files with the
// preview below them. The other parts have a file each.
import { div } from "gpui-kit";
import { Scrollbar } from "gpui-base";
import { letterColor } from "../../shared/git/letters.js";
import { gitItems } from "../../shared/git/menu.js";
import { shownTerminal } from "../../shared/sessions/last-terminal.js";
import { iconButton, textButton } from "../../shared/ui/button.js";
import { ICON } from "../../shared/ui/icon.js";
import { PAD, SMALL } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/panel.js";
import { stateNote, tryAgain } from "../../shared/ui/state.js";
import { thousands } from "../../shared/ui/status.js";
import { actsOf, branchRow } from "./branch.js";
import { failedLook } from "./notes.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { State } from "../../shared/ui/state.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import Changes from "./main.js" */
/** @import { Look } from "./main.js" */
/** @import { File } from "./status.js" */

const LOW = 44; // px that the list of files keeps in a short panel

/** @param {number} n @param {string} one @param {string} many */
const counted = (n, one, many) => `${thousands(n)} ${n === 1 ? one : many}`;

/** The list can have a path in two groups. @param {File[]} files */
const distinct = (files) => new Set(files.map((file) => file.path)).size;

/** @param {Changes} panel @param {Theme} t */
export function titleRow({ repos, total, files }, t) {
  if (repos) return panelHeader("Git", t, { count: counted(repos.repos.length + repos.more, "repository", "repositories") });
  const whole = distinct(files) === total; // else the sum would leave out files, and nobody could see it
  /** @param {"add" | "del"} key @param {string} sign @param {"A" | "D"} letter */
  const lines = (key, sign, letter) => {
    const sum = whole ? files.reduce((n, file) => n + file[key], 0) : 0;
    return sum ? [div().flex_none().text_size(SMALL).text_color(letterColor(letter)).child(`${sign}${thousands(sum)}`)] : [];
  };
  return panelHeader("Git", t, { count: total ? counted(total, "file", "files") : "", controls: [...lines("add", "+", "A"), ...lines("del", "−", "D")] });
}

/** The branch with its buttons, and “…” with all Git actions. @param {Changes} panel @param {Theme} t */
export function branchPart(panel, t) {
  const { branch, stopped, totals, actions } = panel, off = panel.busy, conflict = stopped && { op: stopped, files: totals.conflicts ?? 0 };
  const acts = actsOf(branch, { files: panel.total, conflict, terminal: Boolean(shownTerminal()) });
  const choice = {
    id: "changes-actions", right: true,
    groups: () => gitItems({ conflict, acts, panel: true, choose: (op, cx) => panel.askSidebar(op, cx) }),
  };
  const more = iconButton({
    id: choice.id, icon: ICON.more, about: "Git actions", on: actions.open === choice.id, off,
    press: (cx) => {
      // The menu gives the keyboard back to what opened it.
      panel.menuKeys = !panel.pressed;
      panel.pressed = false;
      actions.toggle(choice, cx);
    },
  }, t);
  return branchRow(branch, t, {
    conflict, local: !panel.on, off, menu: actions.draw(choice, panel.fromPointer(more), t), own: (button) => panel.fromPointer(button),
    press: (op, cx) => {
      panel.leavesButton(); // with its commits
      panel.askSidebar(op, cx);
    },
  });
}

/** @param {Changes} panel @param {Look} look @param {Theme} t */
export function failurePart(panel, { failed, retrying }, t) {
  const button = textButton(tryAgain("Reads the changes again", (cx) => {
    panel.endPress();
    panel.refresh(cx, true);
    cx.notify();
  }, { id: "changes-retry", busy: retrying, text: retrying ? "Trying again…" : "Try again" }), t).track_focus(panel.retry);
  return failedLook(failed, panel.files.length > 0, panel.fromPointer(button), t);
}

/** The preview takes the room that the files leave, or else its own height up to a half. @param {Changes} panel @param {{ ring: string, chosen: string | null }} state @param {Theme} t @returns {Element[]} */
export function filesPart({ files, list, preview, room, total }, state, t) {
  const own = list.height(), need = preview.height(), shown = distinct(files);
  const below = div().relative().min_h(0).child(preview.draw(t, Boolean(state.chosen)));
  return [
    div().flex_1().min_h(LOW).max_h(own).child(list.draw(state, t)),
    ...shown < total ? [div().id("changes-limit").flex_none().px(PAD).py(4).text_size(SMALL).text_color(t.muted).child(`Showing ${thousands(shown)} of ${thousands(total)} files`)] : [],
    room ? below.flex_none().h(Math.min(need, Math.max(room / 2, room - own))) : below.flex_1(), // before the first draw nobody knows the room
  ];
}

/** What stands in place of the files. @param {Changes} panel @param {Look} look @param {Theme} t @returns {Element[]} */
export function emptyPart({ root }, { failed, first, outside }, t) {
  if (failed) return [div().flex_1()]; // the failure says it all
  /** @type {State} */
  const state = outside ? { title: "Not a Git repository", text: "The folder of the terminal is in no repository, and has none below it." }
    : first ? { title: "Loading changes…", kind: "loading" } : root ? { title: "No uncommitted changes" } : { title: "No folder", text: "Select a terminal to see the changes in its folder." };
  return [
    div().id("changes-list").flex_1().min_h(LOW).overflow_y_scroll().px(PAD).py(8).child(stateNote(state, t)),
    Scrollbar.vertical("changes-list").absolute().inset_0(),
  ];
}
