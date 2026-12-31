// How the rows of the finder look: an open tab, a file, and a line that has the text.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { fileGlyph } from "../../shared/ui/icons/file-icons.js";
import { icon } from "../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, MARK, SMALL, faint, font } from "../../shared/ui/look.js";
import { logo, stateMark } from "../../shared/ui/icons/status.js";

import { placeIn } from "./model.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Found } from "./model.js" */
/** @import { Tab } from "./tabs.js" */
/** `hits` are the places of the matched letters, and `first` marks the first line of its file. @typedef {{ kind: "tab", key: string, tab: Tab, hits: number[] } | { kind: "file", key: string, path: string, hits: number[] } | { kind: "line", key: string, found: Found, first: boolean }} Row */
/** What the rows of a draw share. `words` are those of a text search. @typedef {{ t: Theme, words: string }} Scene */

export const ROW = BUTTON_ROW;
const NAME = 360, FILE = 230, NUMBER = 40; // the px of a name, of the file of a line, and of the number of the line
const BEFORE = 40, SHOWN = 200; // the letters of a line that show before the match, and in all

/** Text with its matched letters. The accent is hard to read on the color of the chosen row. @param {string} text @param {number[]} hits @param {boolean} chosen @param {Theme} t @returns {Element} */
function marked(text, hits, chosen, t) {
  const on = new Set(hits), parts = [];
  let from = 0;
  for (let i = 1; i <= text.length; i++) {
    if (i < text.length && on.has(i) === on.has(from)) continue;
    const part = div().flex_none().whitespace_nowrap().child(text.slice(from, i));
    parts.push(on.has(from) ? part.text_color(chosen ? t.foreground : t.accent).font_semibold().when(chosen, (el) => el.underline()) : part);
    from = i;
  }
  return h_flex().min_w(0).overflow_hidden().children(parts);
}

/** The gray text after a name. @param {string} text @param {boolean} chosen @param {Theme} t */
const detail = (text, chosen, t) => div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(faint(chosen, t)).child(text);

/** @param {string} path */
function splitPath(path) {
  const start = path.lastIndexOf("/") + 1;
  return { name: path.slice(start), folder: path.slice(0, Math.max(0, start - 1)), start };
}

/** @param {Tab} tab @param {Theme} t */
const tabIcon = ({ name, file, icon: view, program }, t) => file ? fileGlyph(name) : view ? icon(view, MARK).text_color(t.muted) : logo(program, t.muted, MARK);

/** @param {Extract<Row, { kind: "tab" }>} row @param {boolean} chosen @param {Theme} t @returns {[string, ...Element[]]} */
function tabRow({ tab, hits }, chosen, t) {
  const { id, name, where, file, status, shown } = tab, state = stateMark(`state-${id}`, status);
  return [
    `Tab ${name}, ${where}`, tabIcon(tab, t), marked(name, hits, chosen, t).max_w(NAME), detail(where, chosen, t), ...(state ? [state] : []),
    div().flex_none().text_size(SMALL).text_color(faint(chosen, t)).child(shown ? "this tab" : file ? "open" : "tab"),
  ];
}

/** @param {Extract<Row, { kind: "file" }>} row @param {boolean} chosen @param {Theme} t @returns {[string, ...Element[]]} */
function fileRow({ path, hits }, chosen, t) {
  const { name, folder, start } = splitPath(path);
  return [`File ${path}`, fileGlyph(name), marked(name, hits.filter((hit) => hit >= start).map((hit) => hit - start), chosen, t).max_w(NAME), detail(folder, chosen, t)];
}

/** The file shows on its first line only. @param {Extract<Row, { kind: "line" }>} row @param {boolean} chosen @param {Scene} scene @returns {[string, ...Element[]]} */
function lineRow({ found: { path, line, text }, first }, chosen, { t, words }) {
  // Drop the indent, and what stands far before the match.
  const place = placeIn(text, words), cut = Math.max(0, text.length - text.trimStart().length, place - BEFORE), { name, folder } = splitPath(path);
  const file = h_flex().w(FILE).flex_none().gap(6).items_center();
  return [
    `${path}, line ${line}: ${text.trim()}`,
    first ? file.child(fileGlyph(name)).child(div().flex_initial().min_w(0).truncate().child(name)).child(detail(folder, chosen, t)) : file,
    div().w(NUMBER).flex_none().text_right().font_family(font()).text_size(SMALL).text_color(faint(chosen, t)).child(String(line)),
    div().flex_1().min_w(0).overflow_hidden().font_family(font()).text_size(SMALL).child(marked(text.slice(cut, cut + SHOWN), place < 0 ? [] : Array.from(words, (_, i) => place - cut + i), chosen, t)),
  ];
}

/** @param {Row} row @param {boolean} chosen the row that Enter opens @param {Scene} scene */
export function drawRow(row, chosen, scene) {
  const { t } = scene, [said, ...cells] = row.kind === "tab" ? tabRow(row, chosen, t) : row.kind === "file" ? fileRow(row, chosen, t) : lineRow(row, chosen, scene);
  return h_flex().id(row.key).role("list_box_option").aria_selected(chosen).accessibility_label(said).h(ROW).w_full().px(10).gap(GAP).items_center().rounded(4).cursor_pointer()
    .when(chosen, (el) => el.bg(t.selected)).when(!chosen, (el) => el.hover((s) => s.bg(t.hover)))
    .when(row.kind === "line", (el) => el.tooltip(row.kind === "line" ? `${row.found.path}:${row.found.line}` : ""))
    .children(cells);
}
