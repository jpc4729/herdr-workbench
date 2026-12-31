// What the Voice card draws: how it goes, the words or the list of languages, and what can be done now.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { GAP, MARK, PAD, SMALL, spoken } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";

/** @import { Context, Element, FocusHandle } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Menu } from "../../../shared/ui/layout/menu.js" */
/** @typedef {"language" | "key" | "cancel" | "paste" | "again" | "close" | "copy"} Name */
/** `about` has its key, or why it is `off`. @typedef {{ name: Name, text: string, about?: string, main?: boolean, off?: boolean, press: (cx: Context) => void }} Action */
/**
 * `listens`: it hears the user now, with this `level` from 0 to 1. `to`: where the words go. `menu`: the list of languages, in the place of the words.
 * @typedef {{ says: string, listens: boolean, level: number, to: string, problem: string, text: string, hint: string, language: Action | null, menu: Menu | null, actions: Action[] }} Card
 */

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

/** The bars follow the voice, and all other work has the spinner. @param {Card} card @param {Theme} t */
const activity = ({ listens, problem, level }, t) => problem ? null : !listens ? spinner(t.muted, MARK)
  : h_flex().h(MARK).gap(2).items_center().flex_none().children(BARS.map((part) => div().w(2).rounded(1).h(Math.round(2 + 12 * part * level)).bg(t.accent)));

/** @param {Card} card @param {Record<Name, FocusHandle>} handles @param {Theme} t */
function title(card, handles, t) {
  const { says, listens, to, language } = card, moves = activity(card, t);
  return h_flex().h(24).flex_none().gap(GAP).items_center()
    .child(svg("mods/workbench-voice/mic.svg").size(MARK).flex_none().text_color(listens ? t.accent : t.muted))
    .when(Boolean(moves), (el) => el.child(moves))
    .child(div().flex_none().max_w("60%").truncate().role("status").child(says))
    .child(div().id("voice-to").flex_1().min_w(0).truncate().text_right().text_color(t.muted).when(Boolean(to), (el) => el.tooltip(to).child(`→ ${to}`)))
    .when(Boolean(language), (el) => el.child(button(language, handles, t).child(icon(chromeIcon("chevron-down")))));
}

/** The newest words stay in view: the text fills the card from the top, and then moves up. @param {Card} card @param {Theme} t */
const words = ({ text, listens, problem }, t) => v_flex().id("voice-words").role("group").accessibility_label(text ? `Your words: ${text}` : "No words yet")
  .flex_none().min_h(LINE).max_h(LINE * (problem ? 2 : 4)).justify_end().overflow_hidden().line_height(`${LINE}px`)
  .child(div().w_full().flex_none().when(!text, (el) => el.italic().text_color(t.muted)).child(text || (listens ? "Say something…" : "")));

/** The caller adds the keys. @param {Card} card @param {Record<Name, FocusHandle>} handles @param {Theme} t @returns {Element} */
export function drawCard(card, handles, t) {
  const { says, listens, to, problem, text, hint, menu, actions } = card;
  return surface(v_flex(), t).id("voice").role("group").accessibility_label(spoken("Voice", problem || says, to && `to ${to}`, hint)).w_full().px(PAD).py(10).gap(6).when(listens, (el) => el.border_color(t.accent))
    .child(title(card, handles, t))
    .when(Boolean(problem), (el) => el.child(div().id("voice-problem").role("alert").flex_none().max_h(2 * LINE).overflow_hidden().line_height(`${LINE}px`).text_color(t.blocked).tooltip(problem).child(problem)))
    .when(Boolean(menu), (el) => el.child(div().flex_none().rounded(8).border_1().border_color(t.border).child(menu?.draw(t, LISTED))))
    .when(!menu && Boolean(text || !problem), (el) => el.child(words(card, t)))
    .child(h_flex().h(24).flex_none().gap(GAP).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(hint))
      .children(actions.map((action) => button(action, handles, t))));
}
