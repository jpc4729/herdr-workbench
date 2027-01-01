// What an open check shows: what the agent did, and the command, the review or the picture that proves it.
import { div, image } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { home } from "herdr";
import { picturePath } from "../../../shared/paths.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { SMALL, focusRing, font, lineHeight, textSize } from "../../../shared/ui/look.js";
import { clock } from "../../../shared/time.js";
import { total } from "../../../shared/words.js";
import { linesOf } from "../model/text.js";
import { placeText } from "../model/words.js";

/** @import { Color, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Output } from "../data/proof.js" */
/** @import { Check, Command, Review } from "../model/report.js" */

const REPORT = 24, INPUT = 6; // lines of a review and of a command
const TALLEST = 480; // px of a picture in the list

/** @type {Record<Output["state"], string>} */
const ABOUT = {
  reading: "Loading the output…", failed: "Cannot read the output in the session record now.", gone: "The session record does not have its output.", none: "It printed nothing.", done: "",
};

/** @param {string} text @param {Color} color */
const line = (text, color) => div().text_color(color).child(text);

/** Text of a terminal. @param {Element[]} lines */
const terminal = (lines) => v_flex().w_full().font_family(font()).text_size(textSize()).line_height(lineHeight()).children(lines);

/** @param {Command} command @param {string | null} checkout of the report @param {Output | null} output @param {Theme} t @returns {Element[]} */
export function commandProof(command, checkout, output, t) {
  const { exit } = command, { lines, hidden } = linesOf(command.text, INPUT), printed = output?.lines ?? [];
  const before = output?.hidden ? `${total(output.hidden, "line")}${output.cut ? " or more" : ""} before this` : output?.cut ? "Some lines before this" : "";
  const about = ABOUT[output?.state ?? "failed"] || before && `… ${before}`;
  return [
    terminal([...lines.map((text, i) => line(`${i ? "  " : "$ "}${text}`, t.foreground)), ...hidden ? [line(`  … ${total(hidden, "line")} more`, t.muted)] : []]),
    ...about ? [line(about, t.muted)] : [], ...printed.length ? [terminal(printed.map((text) => line(text || " ", t.muted)))] : [],
    line(`Exit code ${exit} at ${clock(command.end ?? command.at, Date.now())}${placeText(command, checkout, home())}`, exit ? t.blocked : t.muted),
  ];
}

/** @param {Review} review @param {Theme} t @returns {Element[]} */
export function reviewProof({ at, ready, reason, report }, t) {
  const { lines, hidden } = linesOf(report, REPORT);
  return [
    line(`${ready ? "Ready" : "Not ready"} at ${clock(at, Date.now())}: ${reason}`, ready ? t.foreground : t.blocked),
    ...report.trim() ? lines.map((text) => line(text || " ", t.muted)) : [], ...hidden ? [line(`… ${total(hidden, "line")} more in the session`, t.muted)] : [],
  ];
}

/** Never enlarged, and never higher than the list needs. `width` is in px for the picture, and `state` is that of its copy, which Herdr can show.
 * @param {Check} check @param {{ report: string, width: number, chosen: boolean, state?: Output["state"], press: () => void }} how @param {Theme} t @returns {Element} */
export function pictureProof({ id, text, picture }, { report, width, chosen, state, press }, t) {
  if (!picture.image) return line("The picture is gone. To get a new one, ask in the session: “update the checks”.", t.muted);
  const scale = Math.min(1, width / picture.width, TALLEST / picture.height), failed = state === "failed" ? "Preview failed. " : "";
  return focusRing(Button.new(`picture-${id}`), t, chosen ? t.accent : t.border).flex().flex_col().flex_none().items_start().p(0).rounded(4).overflow_hidden().cursor_pointer().hover((s) => s.border_color(t.muted))
    .tooltip("Open the picture in its app").accessibility_label(`Picture of “${text}”. ${failed}Open it in its app`).on_click(press)
    .when(state === "done", (el) => el.child(image(picturePath("checks", report, picture.image)).w(picture.width * scale).h(picture.height * scale)))
    .child(h_flex().px(8).h(22).gap(6).items_center().text_size(SMALL).text_color(t.muted).child(icon(ICON.outside)).child(`${failed}Open`));
}
