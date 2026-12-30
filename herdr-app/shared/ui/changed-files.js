// The changed files of a checkout in groups, with the letters of Git: in the Git panel and in the Commit dialog.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { LETTER_WORDS, letterColor } from "../git/letters.js";
import { GAP, PANEL_ROW, SMALL, faint } from "./look.js";
import { sectionTitle } from "./panel.js";

/** @import { Theme } from "./look.js" */
/** @import { Letter } from "../git/letters.js" */
/** Each file with a conflict is only in the first group. A file with staged changes and later ones is in the other two. @typedef {"conflicts" | "staged" | "changes"} Group */
/** A title has the `count` of its group, and the row of a file has the `file`. @template F @typedef {{ group: Group, count?: number, file?: F }} Row */

/** The groups in their order. @type {Record<Group, string>} */
export const GROUPS = { conflicts: "Conflicts", staged: "Staged", changes: "Not staged" };

/**
 * The files of each group below its title. A review can have thousands, so call this once. `totals` is for a list that has only the first files.
 * @template F @param {Partial<Record<Group, F[]>>} groups @param {Partial<Record<Group, number>>} [totals] @returns {Row<F>[]}
 */
export const groupRows = (groups, totals = {}) => /** @type {Group[]} */ (Object.keys(GROUPS)).flatMap((group) => {
  const files = groups[group] ?? [];
  return files.length ? [{ group, count: totals[group] ?? files.length }, ...files.map((file) => ({ group, file }))] : [];
});

/** The key of a row in its list. A title has no path. @param {Group} group @param {string} [path] */
export const rowKey = (group, path = "") => path ? `${group}:${path}` : `#${group}`;

/** A number with commas. The engine of Herdr has no locales, so there toLocaleString() gives the bare digits. @param {number} n */
export const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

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
