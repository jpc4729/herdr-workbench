// What the Voice card draws: how it goes, the words or the list of languages, and what can be done now.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { GAP, MARK, PAD, SMALL, spoken } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";
import { hintOf, saysOf } from "./controls.js";

/** @import { Element, FocusHandle } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Action, Card, Name } from "./controls.js" */

const BARS = [0.45, 0.75, 1, 0.75, 0.45];
const LINE = 19; // px of a line of words
const LISTED = 96; // px of the list of languages, which then scrolls

/** @param {Action} action @param {Record<Name, FocusHandle>} handles @param {Theme} t */
const button = ({ name, text, about, main = false, off = false, press }, handles, t) => textButton({ id: `voice-${name}`, text, about, kind: main ? "primary" : "secondary", off, press }, t).h(24).track_focus(handles[name])
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  // While Control is down, macOS makes a click a right click.
  .on_mouse_down("right", (_e, cx) => {
    cx.stop_propagation(); // else the button takes the keyboard after this
    if (!off) press(cx);
  });

/** It hears the user now. @param {Card} card */
const isListening = ({ dictation: { live, ending, problem } }) => live.state === "listening" && !ending && !problem;

/** Where the words go. @param {Card} card */
const goalOf = ({ dictation: { problem, name, blocked } }) => problem || !name ? "" : blocked ? `the clipboard, because ${name} waits for you` : name;

/** The bars follow the voice, and all other work has the spinner. @param {Card} card @param {Theme} t */
const activity = (card, t) => card.dictation.problem ? null : !isListening(card) ? spinner(t.muted, MARK)
  : h_flex().h(MARK).gap(2).items_center().flex_none().children(BARS.map((part) => div().w(2).rounded(1).h(Math.round(2 + 12 * part * card.dictation.live.level)).bg(t.accent)));

/** @param {Card} card @param {Action | null} language @param {Theme} t */
function title(card, language, t) {
  const to = goalOf(card), moves = activity(card, t);
  return h_flex().h(24).flex_none().gap(GAP).items_center()
    .child(svg("mods/workbench-voice/mic.svg").size(MARK).flex_none().text_color(isListening(card) ? t.accent : t.muted))
    .when(Boolean(moves), (el) => el.child(moves))
    .child(div().flex_none().max_w("60%").truncate().role("status").child(saysOf(card)))
    .child(div().id("voice-to").flex_1().min_w(0).truncate().text_right().text_color(t.muted).when(Boolean(to), (el) => el.tooltip(to).child(`→ ${to}`)))
    .when(Boolean(language), (el) => el.child(button(language, card.buttons, t).child(icon(chromeIcon("chevron-down")))));
}

/** The newest words stay in view: the text fills the card from the top, and then moves up. @param {Card} card @param {Theme} t */
const words = (card, t) => {
  const { problem, live: { text } } = card.dictation;
  return v_flex().id("voice-words").role("group").accessibility_label(text ? `Your words: ${text}` : "No words yet")
    .flex_none().min_h(LINE).max_h(LINE * (problem ? 2 : 4)).justify_end().overflow_hidden().line_height(`${LINE}px`)
    .child(div().w_full().flex_none().when(!text, (el) => el.italic().text_color(t.muted)).child(text || (isListening(card) ? "Say something…" : "")));
};

/** The caller adds the keys. @param {Card} card @param {Action | null} language @param {Action[]} actions @param {Theme} t @returns {Element} */
export function drawCard(card, language, actions, t) {
  const { choosing, menu, buttons, dictation: { problem, live: { text } } } = card, hint = hintOf(card), to = goalOf(card);
  return surface(v_flex(), t).id("voice").role("group").accessibility_label(spoken("Voice", problem || saysOf(card), to && `to ${to}`, hint)).w_full().px(PAD).py(10).gap(6).when(isListening(card), (el) => el.border_color(t.accent))
    .child(title(card, language, t))
    .when(Boolean(problem), (el) => el.child(div().id("voice-problem").role("alert").flex_none().max_h(2 * LINE).overflow_hidden().line_height(`${LINE}px`).text_color(t.blocked).tooltip(problem).child(problem)))
    .when(choosing, (el) => el.child(div().flex_none().rounded(8).border_1().border_color(t.border).child(menu.draw(t, LISTED))))
    .when(!choosing && Boolean(text || !problem), (el) => el.child(words(card, t)))
    .child(h_flex().h(24).flex_none().gap(GAP).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(hint))
      .children(actions.map((action) => button(action, buttons, t))));
}
