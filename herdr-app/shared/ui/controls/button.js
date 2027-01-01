// The buttons of the window: with a text, with only an icon, and one that reads as a link. Each has a name for a screen
// reader, takes the keyboard with Tab and shows it.
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { ICON, icon as drawIcon, spinner } from "../icon.js";
import { CLEAR, EDGE_BUTTON, EDGE_ICON, SMALL, TEXT, focusRing, inkOn } from "../look.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/** `danger` is for a loss that the user cannot undo. @typedef {"secondary" | "primary" | "danger"} Kind */
/** `row` goes in a panel or a list, and `dialog` at the end of a dialog. @typedef {"row" | "dialog"} Size */
/**
 * `about` says more than the text, in the tooltip and to a screen reader. `off` cannot be pressed, and `busy` runs now. `ring` shows the keys of a panel
 * that moves over its lines itself. @typedef {{ id: string, text: string, about?: string, kind?: Kind, size?: Size, icon?: string | Element, off?: boolean, busy?: boolean, ring?: boolean, press: (cx: Context) => void }} TextButton
 */
/** `about` is the name. `on` is for a button whose view is open. `inRow`: the row below does not get the press. `card`: a card beside it says its name, so it has no tooltip. @typedef {{ id: string, icon: string, about: string, size?: number, glyph?: number, on?: boolean, off?: boolean, busy?: boolean, inRow?: boolean, card?: boolean, ring?: boolean, press: (cx: Context) => void }} IconButton */

const SIZES = { row: { height: 22, side: 8 }, dialog: { height: 32, side: 14 } };

/** @param {Kind} kind @param {Theme} t */
const fill = (kind, t) => kind === "primary" ? { bg: t.solid, ink: t.solid_foreground, edge: t.solid }
  : kind === "danger" ? { bg: t.blocked, ink: inkOn(t.blocked), edge: t.blocked }
    : { bg: t.raised, ink: t.foreground, edge: t.input };

/** @param {TextButton} button @param {Theme} t */
export function textButton({ id, text, about = "", kind = "secondary", size = "row", icon, off = false, busy = false, ring = false, press }, t) {
  const { height, side } = SIZES[size], still = off || busy, { bg, ink, edge } = fill(still ? "secondary" : kind, t);
  return focusRing(Button.new(id), t, ring ? t.accent : edge).disabled(still).accessibility_label(about ? `${text.replace(/…$/, "")}. ${about}` : text)
    .flex().flex_none().items_center().justify_center().h(height).px(side).gap(6).rounded(4).text_size(TEXT).bg(bg).text_color(still ? t.dim : ink)
    .when(Boolean(about), (el) => el.tooltip(about))
    .when(!still, (el) => el.cursor_pointer().hover((s) => kind === "secondary" ? s.bg(t.selected) : s.opacity(0.88)).on_click((_e, cx) => press(cx)))
    .when(busy, (el) => el.child(spinner(t.muted)))
    .when(Boolean(icon) && !busy, (el) => el.child(typeof icon === "string" ? drawIcon(icon) : icon))
    .child(text);
}

/** @param {IconButton} button @param {Theme} t */
export function iconButton({ id, icon, about, size = 22, glyph = 13, on = false, off = false, busy = false, inRow = false, card = false, ring = false, press }, t) {
  return focusRing(Button.new(id), t, ring ? t.accent : CLEAR).disabled(off).selected(on).accessibility_label(about).when(!card, (el) => el.tooltip(about))
    .flex().flex_none().items_center().justify_center().size(size).rounded(4).text_color(off ? t.dim : on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
    .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .when(inRow, (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()))
    .on_click((_e, cx) => {
      if (inRow) cx.stop_propagation();
      press(cx);
    })
    .child(busy ? spinner(t.muted, glyph) : drawIcon(icon, glyph));
}

/** In px: the last column of a row, which it keeps for its “…”. Nothing moves when the pointer comes. */
export const LAST = 20;
/** The “…” of a row, which opens its menu. @param {{ id: string, title: string, on?: boolean, busy?: boolean, press: (cx: Context) => void }} button @param {Theme} t */
export const moreButton = ({ id, title, on, busy, press }, t) => iconButton({ id, icon: ICON.more, about: `Actions for ${title}`, size: LAST, glyph: 14, on, busy, inRow: true, press }, t);

/**
 * A button of the bar at the left edge of the window or of the rail at the right one. `mark` is the color of a dot at its corner, and `down` runs at the press, before the click.
 * @param {Omit<IconButton, "size" | "glyph" | "inRow"> & { mark?: Color | null, down?: (cx: Context) => void }} button @param {Theme} t
 */
export const edgeButton = ({ mark = null, down, ...button }, t) => iconButton({ ...button, size: EDGE_BUTTON, glyph: EDGE_ICON }, t).relative()
  .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); down?.(cx); })
  .when(Boolean(mark), (el) => el.child(div().absolute().right(2).top(2).size(7).rounded_full().bg(mark)));

/** A button in a line of text. The caller can limit its width. @param {{ id: string, text: string, about?: string, off?: boolean, ring?: boolean, press: (cx: Context) => void }} link @param {Theme} t */
export function linkButton({ id, text, about = "", off = false, ring = false, press }, t) {
  return focusRing(Button.new(id), t, ring ? t.accent : CLEAR).disabled(off).accessibility_label(about || text).flex().flex_none().items_center().px(2).rounded(4).text_size(SMALL).line_height("18px")
    .text_color(off ? t.dim : t.accent).when(Boolean(about), (el) => el.tooltip(about))
    .when(!off, (el) => el.cursor_pointer().hover((s) => s.underline()).on_click((_e, cx) => press(cx))).child(div().min_w(0).truncate().child(text));
}

/** The buttons that end a dialog or a form, at the right with the main one last. @param {Element[]} buttons */
export const buttonRow = (...buttons) => h_flex().flex_none().flex_wrap().justify_end().gap(8).children(buttons);

/** Pushes what follows to the right. */
export const spacer = () => div().flex_1().min_w(0);
