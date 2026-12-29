// What the views of the Connections panel draw with: the marks, the buttons and the lines of text.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { notify } from "herdr";
import { logo } from "./brands.js";
import { commandOf } from "./model.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Group, Mark } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/**
 * A button. `main` is the next step, `on` the choice of a group, and `brand` a logo before the text.
 * @typedef {{ id: string, text: string, about: string, off?: boolean, on?: boolean, main?: boolean, brand?: string, press: (cx: Context) => void }} Press
 */

export const CLEAR = "#00000000";
export const INSET = 38; // of the details of an account, below its name

/** Small text. The gray one is hard to read on the color of the line that the keys chose. @param {boolean} chosen @param {Theme} t */
export const quiet = (chosen, t) => chosen ? t.foreground : t.muted;

/** The border of the line that the keys chose. Its background alone is hard to see. @param {boolean} chosen @param {Theme} t */
export const edge = (chosen, t) => chosen ? t.accent : CLEAR;

/** @param {Press} item @param {Theme} t @param {string} [chosen] the stop of the keys */
export function button({ id, text, about, off = false, on = false, main = false, brand = "", press }, t, chosen = "") {
  const next = main && !off;
  return Button.new(id).disabled(off).selected(on).flex().flex_none().items_center().h(22).px(8).gap(5).rounded(5).text_size(12)
    .bg(next ? t.solid : on ? t.selected : t.raised).text_color(off ? t.dim : next ? t.solid_foreground : t.foreground)
    .border_1().border_color(edge(chosen === id, t)).focus((s) => s.border_color(t.accent)).tooltip(about).accessibility_label(`${text}. ${about}`)
    .when(!off, (el) => el.cursor_pointer().hover((s) => next ? s.opacity(0.88) : s.bg(t.hover)).on_click((_e, cx) => press(cx)))
    // The border is only for the keys, so a choice has its own sign.
    .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(12).flex_none()))
    .when(Boolean(brand), (el) => el.child(logo(brand, t))).child(text);
}

/** A mark of the table. Each has its own form, because color alone says nothing to some users. @param {Mark | "unread"} mark @param {Theme} t @param {number} [many] servers of one account */
export function sign(mark, t, many = 1) {
  if (mark === "wants") {
    return h_flex().size(14).flex_none().rounded(7).items_center().justify_center().bg(t.blocked)
      .text_size(10).line_height("14px").font_semibold().text_color("#FFFFFF").child("!");
  }
  if (mark === "unread") return div().flex_none().text_size(11).text_color(t.muted).child("?");
  if (mark === "none") return div().w(6).h(1).flex_none().bg(t.muted);
  if (many > 1) return div().flex_none().text_size(11).font_medium().text_color(mark === "off" ? t.muted : t.foreground).child(`${many}`);
  if (mark === "ok") return svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.ansi2);
  const dot = div().size(8).flex_none().rounded(4);
  return mark === "on" ? dot.bg(t.muted) : dot.border_1().border_color(t.muted);
}

/** The state of a service that needs the user. Red text would be hard to read on a dark panel. @param {string} state @param {Theme} t */
export const warned = (state, t) => h_flex().flex_none().gap(5).items_center().text_size(12).line_height("16px").text_color(t.foreground)
  .child(sign("wants", t)).child(state);

/** The logo of a service, or the saved icon of its website. @param {Group} group @param {Theme} t */
export const picture = ({ brand, places, server }, t) => logo(brand, t, server?.icon || places.find((place) => place.server.icon)?.server.icon);

/** A line of text that wraps. @param {string} id @param {string} text @param {Theme} t @param {{ wrong?: boolean, inset?: number }} [more] @returns {Line} */
export function note(id, text, t, { wrong = false, inset = 14 } = {}) {
  return {
    stops: [{ id }],
    draw: (chosen) => h_flex().id(id).flex_none().items_start().ml(inset - 6).mr(8).px(5).py(4).gap(6).rounded(5).border_1().border_color(edge(chosen === id, t))
      .text_size(12).line_height("17px").text_color(quiet(wrong || chosen === id, t)).role(wrong ? "alert" : "status").accessibility_label(text)
      .when(wrong, (el) => el.child(h_flex().h(17).flex_none().items_center().child(sign("wants", t))))
      .child(div().flex_1().min_w(0).child(text)),
  };
}

/** @param {string} text @param {Theme} t @param {{ brand?: string, end?: string }} [more] @returns {Line} */
export const caption = (text, t, { brand = "", end = "" } = {}) => ({
  draw: () => h_flex().flex_none().px(14).pt(10).pb(3).gap(6).items_center().text_size(12).text_color(t.muted)
    .when(Boolean(brand), (el) => el.child(logo(brand, t))).child(div().flex_1().min_w(0).truncate().child(text)).child(div().flex_none().child(end)),
});

/**
 * Buttons in one line, which wraps in a narrow panel. `wide` puts the buttons below the text.
 * @param {Press[]} list @param {Theme} t @param {{ before?: string, inset?: number, wide?: boolean }} [more] @returns {Line}
 */
export const buttons = (list, t, { before = "", inset = 14, wide = false } = {}) => ({
  stops: list.map(({ id, off, press }) => ({ id, press: off ? undefined : press })),
  draw: (chosen) => h_flex().flex_none().flex_wrap().pl(inset).pr(14).py(4).gap(6).items_center().text_size(12)
    .when(Boolean(before), (el) => el.child(div().min_w(0).when(wide, (el) => el.w_full()).text_color(wide ? t.foreground : t.muted).child(before)))
    .children(list.map((item) => button(item, t, chosen))),
});

/** A button that copies the command of an error, if it names one. @param {string} id @param {string} text @param {Theme} t @param {number} [inset] @returns {Line[]} */
export const copying = (id, text, t, inset) => commandOf(text) ? [buttons([{
  id: `copy-${id}`, text: "Copy command", about: "Paste it in a terminal to read why the tool failed",
  press: (cx) => {
    cx.write_to_clipboard(commandOf(text));
    notify({ level: "success", title: "Copied command", body: commandOf(text) });
  },
}], t, { inset })] : [];
