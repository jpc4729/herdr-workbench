// The title of a panel and the headings in it. The panels take turns in one place, so each starts at the same height.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { PAD, SMALL, TEXT } from "../look.js";
import { iconButton, spacer } from "../controls/button.js";
import { chromeIcon } from "../icon.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../look.js" */

/** A number beside a title, such as “3 files”. @param {string} text @param {Theme} t */
export const badge = (text, t) => div().flex_none().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(SMALL).text_color(t.muted).child(text);

/** `controls` go to the right, and `picture` before the title. `back` is for a page in the panel, and `about` says where it goes. @param {string} title @param {Theme} t @param {{ count?: string, controls?: Element[], picture?: Element | null, back?: { about: string, press: (cx: Context) => void } | null }} [more] */
export const panelHeader = (title, t, { count = "", controls = [], picture = null, back = null } = {}) => h_flex().id("panel-header").flex_none().h(32).pl(back ? 6 : PAD).pr(10).gap(back ? 4 : 8).items_center().text_size(TEXT)
  .when(Boolean(back), (el) => el.child(iconButton({ id: "panel-back", icon: chromeIcon("chevron-left"), about: `${back.about} (Esc)`, press: back.press }, t)))
  .when(Boolean(picture), (el) => el.child(picture))
  .child(div().min_w(0).truncate().line_height("18px").font_semibold().text_color(t.foreground).child(title)).when(Boolean(count), (el) => el.child(badge(count, t)))
  .child(spacer()).children(controls);

/** The heading of a part of a panel. The caller gives the space around it: 14 px above and 4 px below. @param {string} title @param {Theme} t @param {{ count?: number | string }} [more] */
export const sectionTitle = (title, t, { count = "" } = {}) => h_flex().flex_none().gap(6).items_center().text_size(SMALL).text_color(t.muted)
  .child(div().min_w(0).truncate().font_semibold().child(title)).when(count !== "", (el) => el.child(div().flex_none().child(String(count))));
