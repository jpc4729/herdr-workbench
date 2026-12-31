// What a view shows in place of its rows: that it is empty, that it reads, or why it cannot show them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { textButton } from "../controls/button.js";
import { spinner } from "../icon.js";
import { PAD, TEXT, spoken } from "../look.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { TextButton } from "../controls/button.js" */
/** @import { Line } from "../lists/lines.js" */
/** @import { Theme } from "../look.js" */
/**
 * `title` is a label with no full stop, such as “No sessions yet” or “Cannot read the files”, and `text` a sentence. `own` prepares the button of the action for its view.
 * @typedef {{ title: string, text?: string, action?: TextButton, own?: (button: Element) => Element, kind?: "empty" | "loading" | "failed" }} State
 */

/** The action after a failure. `about` names what it does again. @param {string} about @param {(cx: Context) => void} press @param {Partial<TextButton>} [more] @returns {TextButton} */
export const tryAgain = (about, press, more = {}) => ({ id: "try-again", text: "Try again", about, press, ...more });

/** At the top left of the view, which gives the space around it. @param {State} state @param {Theme} t */
export function stateNote({ title, text = "", action, own = (button) => button, kind = "empty" }, t) {
  const failed = kind === "failed";
  return v_flex().flex_none().items_start().gap(4).text_size(TEXT).line_height("18px").role(failed ? "alert" : "status").accessibility_label(text ? spoken(title, text) : title)
    .child(h_flex().w_full().gap(6).items_center().text_color(failed ? t.blocked : text || action ? t.foreground : t.muted)
      .when(kind === "loading", (el) => el.child(spinner(t.muted))).child(div().min_w(0).child(title)))
    .when(Boolean(text), (el) => el.child(div().w_full().text_color(t.muted).child(text)))
    .when(Boolean(action), (el) => el.child(div().pt(4).child(own(textButton(action, t)))));
}

/** The same as a line of a list, where the keys reach its action. @param {State} state @param {Theme} t @param {number} [left] in px, for a part that has its rows further to the right @returns {Line} */
export const stateLine = ({ action, ...state }, t, left = PAD) => ({
  stops: action ? [{ id: action.id, press: action.press }] : [],
  draw: (chosen) => div().flex_none().pl(left).pr(PAD).py(9).child(stateNote({ ...state, action: action && { ...action, ring: chosen === action.id } }, t)),
});

/** What a list says when nothing in it matches. @param {string} query */
export const noMatch = (query) => `Nothing here has “${query}”.`;
