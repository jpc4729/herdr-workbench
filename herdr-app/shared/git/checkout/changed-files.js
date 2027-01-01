// The rows of the changed files, with the letters of Git: in the Git panel and in the Commit dialog.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { GROUPS, rowKey } from "./groups.js";
import { LETTER_WORDS } from "./letters.js";
import { letterColor } from "./letter-color.js";
import { thousands } from "../../words.js";
import { GAP, PANEL_ROW, SMALL, faint } from "../../ui/look.js";
import { sectionTitle } from "../../ui/layout/panel.js";

/** @import { Theme } from "../../ui/look.js" */
/** @import { Letter } from "./letters.js" */
/** @import { Group } from "./groups.js" */

/** A path can have a line break or another character that does not show. @param {string} path */
const shown = (path) => path.replace(/[\0-\x1f]/g, (c) => JSON.stringify(c).slice(1, -1));

/** @param {{ group: Group, count?: number }} row @param {Theme} t */
export const groupTitle = ({ group, count = 0 }, t) => sectionTitle(GROUPS[group], t, { count: thousands(count) }).id(rowKey(group)).w_full().h(PANEL_ROW);

/**
 * The row of a file. The caller gives the space at its sides and what follows the name. A long folder gives way before the name.
 * @param {{ path: string, letter: Letter, group: Group }} file @param {{ selected?: boolean, quiet?: boolean }} look `quiet`: the commit leaves it out @param {Theme} t
 */
export function changedFile({ path, letter, group }, { selected = false, quiet = false }, t) {
  const text = shown(path), cut = text.lastIndexOf("/", text.length - 2) + 1, about = `${text} · ${LETTER_WORDS[letter]} · ${GROUPS[group]}`;
  return h_flex().role("list_item").accessibility_label(about).tooltip(about).w_full().h(PANEL_ROW).flex_none().gap(GAP).items_center()
    .child(div().w(14).flex_none().text_center().text_size(SMALL).text_color(letterColor(letter)).child(letter))
    .child(h_flex().flex_1().min_w(0)
      .child(div().min_w(0).truncate().text_color(faint(selected, t)).child(text.slice(0, cut)))
      .child(div().flex_none().min_w(0).max_w(cut ? "75%" : "100%").truncate().text_color(quiet ? t.dim : t.foreground).child(text.slice(cut))));
}
