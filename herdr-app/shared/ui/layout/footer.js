// The keys that work now, at the bottom of a popup with a search field.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { SMALL } from "../look.js";

/** @import { Theme } from "../look.js" */

export const FOOTER_HEIGHT = 24;

/** @param {string[]} keys such as “↵ open”, with the least needed first: a narrow popup cuts them there @param {Theme} t */
export const footer = (keys, t) => h_flex().h(FOOTER_HEIGHT).flex_none().px(8).gap(14).items_center().justify_end().overflow_hidden()
  .border_t_1().border_color(t.border).text_size(SMALL).text_color(t.muted).children(keys.map((key) => div().flex_none().child(key)));
