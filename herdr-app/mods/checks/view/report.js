// The lines of the Checks panel: the result above the list, the checks and what nobody checked.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { chevron, chromeIcon, icon } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, MARK, PAD, SMALL, amber, faint, focusRing, spoken } from "../../../shared/ui/look.js";
import { sectionTitle } from "../../../shared/ui/layout/panel.js";
import { changedText, proofOf, provedAt, summaryOf } from "../model/words.js";
import { commandProof, pictureProof, reviewProof } from "./proof.js";

/** @import { Color, Element } from "gpui-kit" */
/** @import { Line } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Shown } from "../../../shared/sessions/session.js" */
/** @import { Check, Current, Missing } from "../model/report.js" */
/** @import { ShownReport } from "../state/report.js" */

const ARROW = 12, STEP = 6; // px of the chevron, and to what follows it
const INSET = PAD + ARROW + STEP; // of the mark, and of the proof below it
const LINE = "18px";

/** The mark before a line. @param {string} name @param {Color} color */
const mark = (name, color) => h_flex().flex_none().w(MARK).h(LINE).items_center().text_color(color).child(icon(chromeIcon(name)));

/** @param {ShownReport} shown @param {Check} check @param {number} width of the panel @param {Theme} t @returns {Line} */
function checkLine(shown, check, width, t) {
  const { id, text, note, failed, picture, command, review } = check, open = shown.isOpen(check), proof = proofOf(check), pictureStop = `${id}-picture`;
  const { proofs, current: { id: report, report: { checkout } } } = shown, openPicture = () => shown.openPicture(report, picture.image);
  return {
    stops: [{ id, press: (cx) => shown.fold(check, cx) }, ...open && picture?.image ? [{ id: pictureStop, press: openPicture }] : []],
    draw: (chosen) => v_flex().flex_none().role("list_item")
      .child(focusRing(Button.new(id), t).flex().w_full().min_h(BUTTON_ROW).items_start().px(PAD - 1).py(4).line_height(LINE).cursor_pointer()
        .when(open, (el) => el.bg(t.raised)).hover((s) => s.bg(t.hover)).when(chosen === id, (el) => el.bg(t.selected))
        .accessibility_label(spoken(`${failed ? "Failed" : "Passed"}: ${text}`, `Proof: ${proof.word}`, proof.about, open ? "Open" : "Closed")).on_click((_e, cx) => shown.fold(check, cx))
        .child(h_flex().flex_none().w(ARROW + STEP).h(LINE).items_center().text_color(t.muted).child(chevron(open)))
        // Green is only for what more than the word of the agent proves, in this checkout.
        .child(mark(failed ? "x" : "check", failed ? t.blocked : proof.weak ? t.muted : t.done))
        .child(div().flex_1().min_w(0).px(GAP).text_color(t.foreground).child(text))
        .child(div().id(`${id}-proof`).flex_none().text_size(SMALL).text_color(faint(chosen === id, t)).tooltip(proof.about).child(proof.word)))
      .when(open, (el) => el.child(v_flex().id(`proof-${id}`).role("group").accessibility_label(`Proof of “${text}”`).pl(INSET).pr(PAD).pt(6).pb(10).gap(4).items_start().line_height(LINE)
        .when(Boolean(note), (el) => el.child(div().text_color(t.foreground).child(note)))
        .when(Boolean(picture), (el) => el.child(pictureProof(check, {
          report, width: Math.max(120, width - INSET - PAD - 2), chosen: chosen === pictureStop, state: proofs.pictureState(picture.image), press: openPicture,
        }, t)))
        .children(command ? commandProof(command, checkout, proofs.of(command), t) : review ? reviewProof(review, t) : []))),
  };
}

/** @param {Missing} missing @param {Theme} t @returns {Line} */
const missingLine = ({ id, text, why, blocks }, t) => ({
  stops: [{ id }],
  draw: (chosen) => h_flex().id(id).role("list_item").flex_none().items_start().pl(INSET).pr(PAD).py(5).line_height(LINE).when(chosen === id, (el) => el.bg(t.selected))
    .accessibility_label(spoken(`Missing: ${text}`, why, blocks ? "Needed before the release" : ""))
    .child(mark("minus", blocks ? amber() : t.muted))
    .child(v_flex().flex_1().min_w(0).px(GAP).child(div().text_color(t.foreground).child(text)).child(div().text_color(faint(chosen === id, t)).child(why)))
    .when(blocks, (el) => el.child(div().id(`${id}-blocks`).flex_none().text_size(SMALL).text_color(amber()).tooltip("This must happen before the release").child("Blocker"))),
});

/** The heading is part of the first line, so that the keys show it too. @param {string} name @param {Line[]} lines @param {boolean} first of the list @param {Theme} t @returns {Line[]} */
function part(name, lines, first, t) {
  const [top, ...others] = lines, heading = () => div().role("heading").px(PAD).pt(first ? 4 : 14).pb(4).child(sectionTitle(name, t, { count: lines.length }));
  return [{ ...top, draw: (chosen) => v_flex().flex_none().child(heading()).child(top.draw(chosen)) }, ...others];
}

/** What failed and what is missing come first, because they decide. @param {ShownReport} shown @param {number} width of the panel in px @param {Theme} t @returns {Line[]} */
export function reportLines(shown, width, t) {
  const { groups, missing } = shown.current.report, line = (/** @type {Check} */ check) => checkLine(shown, check, width, t);
  const parts = [
    { name: "Failed", lines: groups.flatMap(({ checks }) => checks.filter(({ failed }) => failed)).map(line) },
    { name: "Missing", lines: [...missing].sort((a, b) => Number(b.blocks) - Number(a.blocks)).map((one) => missingLine(one, t)) },
    ...groups.map(({ name, checks }) => ({ name, lines: checks.filter(({ failed }) => !failed).map(line) })),
  ].filter(({ lines }) => lines.length);
  return parts.flatMap(({ name, lines }, i) => part(name, lines, !i, t));
}

/** The answer of the panel, which stays above the list. @param {Current} current @param {Shown} shown @param {Theme} t @returns {Element} */
export function resultNote({ at, report }, shown, t) {
  const { rate, verdict, groups } = report, bad = rate <= 4 || groups.some(({ checks }) => checks.some(({ failed }) => failed));
  const later = changedText(shown, provedAt({ at, report })), summary = summaryOf(report);
  return v_flex().id("checks-result").role("status").flex_none().px(PAD).pt(4).pb(8).gap(2).line_height(LINE).accessibility_label(spoken(`Rate ${rate} of 10`, verdict, summary, later))
    .child(h_flex().items_start().gap(GAP).font_semibold()
      .child(div().flex_none().text_color(bad ? t.blocked : rate <= 7 ? amber() : t.done).child(`${rate}/10`))
      .child(div().flex_1().min_w(0).child(verdict)))
    .child(div().text_color(t.muted).child(summary))
    .when(Boolean(later), (el) => el.child(div().id("checks-later").text_color(amber()).child(later)));
}
