// What the floating Stickies draw: the title, a card for each sticky, and the way back after a deletion.
import { div } from "gpui-kit";
import { Textarea, h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import { iconButton, linkButton, textButton } from "../../../shared/ui/controls/button.js";
import { ICON } from "../../../shared/ui/icon.js";
import { CLEAR, GAP, TEXT } from "../../../shared/ui/look.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { ROWS } from "./stickies.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Card, Stickies } from "./stickies.js" */
/** `fixed`: the height does not follow the cards. `over` is the card under the pointer, and `hide` closes the stack. @typedef {{ width: number, height: number, fixed: boolean, over: Card | null, point: (card: Card | null, cx: Context) => void, hide: () => void }} Shown */

/** The paper of each color, on a dark window and on a light one. @type {{ dark: Color, light: Color }[]} */
const PAPER = [
  { dark: "#38352C", light: "#FFF6D6" }, { dark: "#2A3933", light: "#E3F4EA" },
  { dark: "#353240", light: "#ECE7FB" }, { dark: "#3C3030", light: "#FBE6DF" },
];
const HEAD = 24, LINE = 20, UNDO = 36; // in px, as BUTTON
const BUTTON = 24;
const AROUND = 21; // above and below the text of a card, in px
const FAINT = 0.7; // of the ink, for what an empty card says

/** How many lines of one card fit in a stack of this height. @param {number} height */
export const rowsIn = (height) => Math.max(ROWS, Math.floor((height - HEAD - GAP - AROUND) / LINE));

/** The button that deletes it. It shows on the card under the pointer or with the keyboard, and Tab always reaches it. @param {Stickies} stack @param {Card} card @param {boolean} shows @param {Theme} t */
const removeButton = (stack, card, shows, t) => iconButton({ id: `remove-${card.item.id}`, icon: ICON.remove, about: "Delete sticky", size: BUTTON, glyph: 14, inRow: true, press: (cx) => stack.remove(card, cx) }, t)
  .text_color(shows ? t.foreground : CLEAR).focus((s) => s.border_color(t.accent).text_color(t.foreground));

/** @param {Stickies} stack @param {Card} card @param {Shown} shown @param {Theme} t */
function drawCard(stack, card, { over, point }, t) {
  const { id, color, text } = card.item, draft = stack.pending.get(card);
  return v_flex().id(`sticky-${id}`).flex_none().rounded(8).bg(PAPER[color][settings().dark ? "dark" : "light"]).pt(7).pb(12).pl(12).pr(7).gap(6).text_color(t.foreground)
    .on_hover((inside, cx) => { if (inside ? over !== card : over === card) point(inside ? card : null, cx); })
    .child(h_flex().items_start().gap(4)
      .child(div().relative().flex_1().min_w(0).pt(2)
        // The gray of the theme is too weak on the paper.
        .when(!text, (el) => el.child(div().absolute().left(0).top(2).line_height(`${LINE}px`).opacity(FAINT).child("Write a sticky…")))
        .child(Textarea.new(card.input).accessibility_label("Sticky").w_full().text_size(TEXT).line_height(`${LINE}px`).text_color(t.foreground)))
      .child(removeButton(stack, card, over === card || card.typing, t)))
    .when(Boolean(draft?.error), (el) => el.child(h_flex().gap(GAP).items_center()
      .child(div().flex_1().text_color(t.blocked).child("Not saved"))
      .child(textButton(tryAgain(`Save this sticky again. ${draft.error}`, (cx) => stack.retry(card, draft, cx), { id: `retry-${id}` }), t))));
}

/** @param {Stickies} stack @param {Shown} shown @param {Theme} t */
export function drawStickies(stack, shown, t) {
  const { width, height, fixed, hide } = shown, { error } = stack, cards = error ? [] : stack.shown(), undo = !error && stack.deleted.length > 0;
  return v_flex().id("stickies").role("group").accessibility_label("Stickies").w(width).max_h(height).when(fixed, (el) => el.h(height)).px(6).gap(GAP).overflow_hidden().text_size(TEXT).text_color(t.foreground)
    .child(h_flex().flex_none().h(HEAD).pl(6).gap(2).items_center()
      .child(div().flex_1().font_semibold().child("Stickies"))
      .when(!error, (el) => el.child(iconButton({ id: "add-sticky", icon: ICON.add, about: "New sticky", size: BUTTON, glyph: 14, inRow: true, press: (cx) => stack.add(cx) }, t)))
      .child(iconButton({ id: "hide-stickies", icon: ICON.close, about: "Hide Stickies", size: BUTTON, inRow: true, press: hide }, t)))
    .when(Boolean(error), (el) => el.child(div().px(6).pb(4).child(stateNote({
      title: "Cannot open Stickies", text: error, kind: "failed", action: tryAgain("Read the stickies again", (cx) => { stack.show(); cx.notify(); }, { id: "retry-load" }),
    }, t))))
    .when(!error && !cards.length && !undo, (el) => el.child(div().px(6).pb(4).child(stateNote({ title: "No stickies yet", text: "Press + to write one. It shows in every space and tab." }, t))))
    .when(cards.length > 0, (el) => el.child(v_flex().id("sticky-list").min_h(0).max_h(height - HEAD - GAP - (undo ? UNDO + GAP : 0))
      .overflow_y_scroll().gap(GAP).track_scroll(stack.scroll).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .children(cards.map((card) => drawCard(stack, card, shown, t)))))
    .when(undo, (el) => el.child(h_flex().id("sticky-deleted").role("status").flex_none().h(UNDO).pl(12).pr(8).items_center().rounded(8).bg(t.raised)
      .child(div().flex_1().text_color(t.muted).child("Sticky deleted"))
      .child(linkButton({ id: "undo-sticky", text: "Undo", about: "Bring back the deleted sticky", press: (cx) => stack.undo(cx) }, t))));
}
