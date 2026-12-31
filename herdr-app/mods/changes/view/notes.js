// What the panel says between its parts: that Git cannot read the changes, why an action did not work, and which agents work here.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { iconButton } from "../../../shared/ui/controls/button.js";
import { ICON } from "../../../shared/ui/icon.js";
import { PAD, SMALL, TEXT, font } from "../../../shared/ui/look.js";
import { scrollList } from "../../../shared/ui/layout/menu.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { agentCount } from "../ask.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { ScrollHandle } from "gpui-base" */
/** @import { Theme } from "../../../shared/ui/look.js" */

const LINES = 10, LETTERS = 160, LINE = 17, HEIGHT = 96; // the last lines of an output, the characters of each, and px of a line and of all
const REASON = 240; // characters, about 3 lines

/** The first line, and the end of the output, which says what went wrong. @param {string} note */
function shortNote(note) {
  const [title, ...lines] = note.split("\n");
  return { title, output: [...(lines.length > LINES ? ["…"] : []), ...lines.slice(-LINES).map((line) => line.length > LETTERS ? `${line.slice(0, LETTERS)}…` : line)] };
}

/** The last line of the output. @param {string} note */
export const lastLine = (note) => Math.max(0, shortNote(note).output.length - 1);

/** @param {string} note @param {{ scroll: ScrollHandle, own?: (button: Element) => Element, close: (cx: Context) => void }} act @param {Theme} t @returns {Element} */
export function actionNote(note, { scroll, own = (button) => button, close }, t) {
  const { title, output } = shortNote(note);
  return v_flex().id("changes-note").role("alert").flex_none().px(PAD).py(6).gap(4).border_t(1).border_color(t.border).tooltip(note)
    .child(h_flex().w_full().gap(8).items_start()
      .child(div().flex_1().min_w(0).py(2).text_size(TEXT).line_height("18px").text_color(t.blocked).child(title))
      .child(own(iconButton({ id: "changes-note-close", icon: ICON.close, about: "Close this message", press: close }, t))))
    .when(output.length > 0, (el) => el.child(div().w_full().font_family(font()).text_size(SMALL).line_height(`${LINE}px`).text_color(t.muted)
      .child(scrollList("changes-note-output", HEIGHT, scroll, output.map((line) => div().flex_none().w_full().child(line)), output.length * LINE > HEIGHT))));
}

/** Between the title and the list, while the last look at Git failed. `old`: a list from before shows below. @param {string} why @param {boolean} old @param {Element} retry the button @param {Theme} t */
export function failedLook(why, old, retry, t) {
  const text = why.length > REASON ? `${why.slice(0, REASON)}…` : why;
  return h_flex().id("changes-failed").flex_none().px(PAD).py(8).gap(8).items_start().border_b(1).border_color(t.border).tooltip(why)
    .child(div().flex_1().min_w(0).child(stateNote({ kind: "failed", title: "Cannot read the changes", text: old ? `${text}\nThis list can be out of date.` : text }, t))).child(retry);
}

/** @param {string[]} agents @param {boolean} below whether the checkout is only below the folder of the terminal @param {Theme} t */
export const agentsNote = (agents, below, t) => div().id("changes-agents").role("status").flex_none().px(PAD).py(6).truncate().text_size(SMALL).text_color(t.muted)
  .tooltip(agents.join("\n")).child(`${agentCount(agents.length)} ${below ? "here" : "in this checkout"}`);
