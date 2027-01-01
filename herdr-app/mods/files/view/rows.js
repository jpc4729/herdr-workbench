// How a row of the Explorer looks: a file or folder with its Git letter, a project with its branch, and a message. The
// buttons of the row under the pointer are here too: a row of a virtual list cannot have a handler, so they go over the list.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { home, run } from "herdr";
import { LETTER_WORDS } from "../../../shared/git/checkout/letters.js";
import { LETTER_COLORS } from "../../../shared/git/checkout/letter-color.js";
import { baseName, tilde } from "../../../shared/paths.js";
import { fileIcon } from "../../../shared/ui/icons/file-icons.js";
import { RING } from "../../../shared/ui/keyboard.js";
import { logo } from "../../../shared/ui/icons/status.js";
import { ICON, chevron, chromeIcon, icon, spinner } from "../../../shared/ui/icon.js";
import { CLEAR, SMALL, focusRing } from "../../../shared/ui/look.js";
import { LAST, moreButton } from "../../../shared/ui/controls/button.js";
import { flat, total } from "../../../shared/words.js";
import { under } from "../model/paths.js";
import { INSET, ROW } from "../state/pointer.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { LiveEdits, LiveFile } from "../state/live-edits.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { FileFilter } from "../state/filter.js" */
/** @import { FileState, Row } from "../state/project.js" */
/** The colors that no theme has. @typedef {{ dark: boolean, guide: Color } & Record<FileState, Color>} Look */
/** What all rows of a draw share. `ring` is null while the keyboard is elsewhere, and `hovered` the key of the row under the pointer. `several`: whether a project has more checkouts.
 * @typedef {{ t: Theme, look: Look, ring: Color | null, hovered: string | null, live: LiveEdits, several: (row: Row) => boolean }} Scene */
/** `selected`: the file of the active tab. `current`: the row that the keyboard is on. @typedef {{ selected: boolean, current: boolean }} Mark */
/** @typedef {{ row: Row, top: number }} Over */
/** `down` runs at the press, and `choose` at the click. @typedef {{ down: (cx: Context) => void, choose: (row: Row, what: "menu" | "checkouts", cx: Context) => void }} Presses */

const INDENT = 8, BOX = 16, GAP = 6, END = 8, ACTIONS = LAST + 6;
const ARROW = 11, BRANCH = 110; // the widest name of a branch
const CONTROL = /[\x00-\x1f\x7f]/; // Herdr refuses to drag such a path

/** As in VS Code's Dark 2026 and Light 2026 themes. @type {Look} */
export const DARK = { dark: true, guide: "#58585866", ...LETTER_COLORS.dark, I: "#8C8C8C" };
/** @type {Look} */
export const LIGHT = { dark: false, guide: "#a9a9a966", ...LETTER_COLORS.light, I: "#6E6E70" };

/** @type {Record<FileState, string>} */
const FILE_STATE = { ...LETTER_WORDS, I: "Ignored by Git" };
/** @type {Record<FileState, string>} */
const FOLDER_STATE = { ...FILE_STATE, M: "Contains modified files", A: "Contains added files", U: "Contains untracked files", "!": "Contains conflicts" };

/** The frame of a row: its ring, its guides and what a screen reader says. @param {Row} row @param {string} id @param {Scene} scene @param {Mark} mark @param {string} about @param {string} [said] */
function frame({ key, depth }, id, { t, look, ring, hovered }, { selected, current }, about, said = about) {
  const own = h_flex().id(id).role("tree_item").aria_level(depth + 1).aria_selected(selected).accessibility_label(said).tooltip(about)
    .when(current, (el) => el.aria_active_descendant())
    .size_full().rounded(4).border_1().border_color((current && ring) || CLEAR).pl(INDENT + depth * INDENT - RING).pr((key === hovered ? ACTIONS : END) - RING).items_center()
    .when(selected, (el) => el.bg(t.selected)).when(!selected, (el) => el.hover((s) => s.bg(t.hover)));
  // Two projects can have the same file, so the outer ID has the project too.
  return { own, done: () => div().id(key).relative().w_full().h(ROW).px(INSET).child(own)
    // One guide line for each open folder above.
    .children(Array.from({ length: depth }, (_, i) => div().absolute().left(INSET + BOX + i * INDENT).top(0).w(1).h(ROW).bg(look.guide))) };
}

/** @param {boolean} open @param {Theme} t */
const arrow = (open, t) => h_flex().size(BOX).flex_none().items_center().justify_center().child(chevron(open, ARROW).text_color(t.dim));

/** @param {FileState | ""} letter @param {string} text @param {Scene} scene */
const count = (letter, text, { t, look }) => div().ml(GAP).flex_none().text_size(SMALL).font_semibold().text_color(letter ? look[letter] : t.foreground).child(text);

/** @param {Row} row @param {Scene} scene @param {Mark} mark */
function fileRow(row, scene, mark) {
  const { t, look } = scene, { tree, dir, gone, path, label, state } = row, open = tree.folders.has(path), full = under(tree.path, path);
  // The gray of an ignored name is hard to read on the color of the shown file.
  const ink = state && !(mark.selected && state === "I") ? look[state] : t.foreground, live = dir || tree.on ? undefined : scene.live.byPath.get(row.real);
  const about = [flat(path), state && (dir ? FOLDER_STATE : FILE_STATE)[state], live && `Changing now: ${live.by.map(({ session }) => session.name).join(" and ")}`].filter(Boolean).join(" · ");
  const { own, done } = frame(row, `file-${path}`, scene, mark, about, dir ? `${about}, ${open ? "open" : "closed"}` : about);
  own.when(dir || !gone, (el) => el.cursor_pointer())
    .when(!gone && !CONTROL.test(full), (el) => el.drag_paths([full], { on: tree.on }))
    .child(dir ? arrow(open, t) : glyph(path, look.dark))
    .child(div().flex_1().min_w(0).ml(GAP).truncate().text_color(ink).when(gone, (el) => el.line_through()).child(label))
    .when(Boolean(live), (el) => el.child(logos(live.by, t).ml(GAP)))
    .when(Boolean(state) && state !== "I", (el) => el.child(count(state, state, scene)));
  return done();
}

/** The icon of a file is 1.5 times the text and hangs 1 px over each side of its box. @param {string} path @param {boolean} dark */
export function glyph(path, dark) {
  const { path: picture, color } = fileIcon(baseName(path), dark);
  return svg(picture).size(BOX + 2).mx(-1).flex_none().text_color(color);
}

/** One logo for each tool. @param {LiveFile["by"]} by @param {Theme} t */
export function logos(by, t) {
  const programs = new Map(by.map(({ session: { program } }) => [program.key, program]));
  return h_flex().flex_none().gap(2).children([...programs.values()].map((program) => logo(program, t.muted, 12)));
}

/** The name of a project and then its branch. @param {Row} row @param {Color} ink @param {Element | null} branch */
const projectLine = ({ label }, ink, branch) => h_flex().flex_1().min_w(0).ml(GAP).gap(GAP).items_center()
  .child(div().flex_initial().min_w(0).truncate().text_color(ink).child(label)).when(Boolean(branch), (el) => el.child(branch));

/** The branch of a project, with a sign if it has more checkouts. @param {Row} row @param {Scene} scene */
const branchName = (row, { t, several }) => h_flex().flex_initial().min_w(0).items_center().gap(2).text_size(SMALL).text_color(t.muted)
  .child(div().min_w(0).max_w(BRANCH).truncate().child(row.branch)).when(several(row), (el) => el.child(icon(chromeIcon("chevron-down"), 10)));

/** @param {Row} row @param {Scene} scene @param {Mark} mark */
function projectRow(row, scene, mark) {
  const { t, look, hovered, several } = scene, { tree, label, state, branch, count: files, open } = row, full = tree.path;
  const changes = [files ? total(files, "changed file") : "", state && FOLDER_STATE[state]];
  const about = [tree.on ? full : tilde(full, home()), tree.on, branch, ...changes].filter(Boolean).join(" · ");
  const { own, done } = frame(row, "project", scene, mark, about, [label, branch, tree.on, ...changes, open ? "open" : "closed"].filter(Boolean).join(", "));
  // While the pointer is here, the button over the list has the place of the branch.
  const shown = branch ? branchName(row, scene).when(hovered === row.key && several(row), (el) => el.opacity(0)) : null;
  own.cursor_pointer().when(!CONTROL.test(full), (el) => el.drag_paths([full], { on: tree.on }))
    .child(arrow(open, t)).child(projectLine(row, state ? look[state] : t.foreground, shown)).when(files > 0, (el) => el.child(count(state, String(files), scene)));
  return done();
}

/** A message in the tree of a project, or the way to a first file. @param {Row} row @param {Scene} scene @param {Mark} mark */
function extraRow(row, scene, mark) {
  const { t } = scene, { kind, label, about = label } = row, text = flat(label), { own, done } = frame(row, `${kind}-${label}`, scene, mark, about);
  const sign = kind === "new" ? icon(ICON.add).mx(2).text_color(t.muted) : kind === "loading" ? spinner(t.muted).mx(2) : null;
  own.when(kind === "new", (el) => el.cursor_pointer()).when(Boolean(sign), (el) => el.child(sign))
    .child(div().flex_1().min_w(0).ml(sign ? GAP : 3).truncate().text_color(kind === "new" ? t.foreground : kind === "failed" ? t.blocked : t.muted).child(text));
  return done();
}

/** Why no row shows. @param {FileFilter} filter @returns {State} */
export function nothing(filter) {
  const query = filter.query();
  return query ? {
    title: filter.nothing(), text: "The filter looks only in open projects and folders.",
    action: { id: "files-find", text: "Go to file…", about: `Look for “${query}” in all files of the project`, press: () => { run(`workbench-tabs.find:${query}`); } },
  } : {
    title: "No projects yet", text: "The files of your projects show here.",
    action: { id: "files-start", text: "New session", kind: "primary", about: "Start one in a repo, or open an empty space", press: () => { run("workbench-spaces.new"); } },
  };
}

/** @param {Row} row @param {Scene} scene @param {Mark} mark */
export const drawRow = (row, scene, mark) => (row.kind === "project" ? projectRow : row.kind ? extraRow : fileRow)(row, scene, mark);

/** The “…” of a row, with the menu of a right-click. Shift F10 opens the same menu, so Tab need not stop at a button that comes and goes. @param {Over} over @param {Presses} presses @param {Theme} t */
const rowButton = ({ row, top }, { down, choose }, t) => moreButton({ id: "files-row-menu", title: (row.kind ? row.label : baseName(row.path)).replace(CONTROL, " "), press: (cx) => choose(row, "menu", cx) }, t)
  .tab_stop(false).absolute().right(INSET + 2).top(top + (ROW - LAST) / 2).on_mouse_down("left", (_e, cx) => down(cx));

/** The button on the branch of a project, which shows its other checkouts. The menu of the row has the same choice for the keyboard. @param {Over} over @param {Scene} scene @param {Presses} presses */
function branchButton({ row, top }, scene, { down, choose }) {
  const { t } = scene, said = `${row.branch}. Choose the checkout of ${row.label}`;
  const button = focusRing(Button.new("files-branch"), t).tab_stop(false).flex().flex_initial().min_w(0).items_center().h(LAST - 2).px(3).ml(-3 - RING).rounded(4).cursor_pointer()
    .tooltip(said).accessibility_label(said).hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => { down(cx); cx.stop_propagation(); }) // the row below must not get the click
    .on_click((_e, cx) => choose(row, "checkouts", cx)).child(branchName(row, scene));
  // The name and the number of the row show through. Here they only keep the place of the branch.
  return h_flex().absolute().left(INSET).right(INSET).top(top).h(ROW).pl(INDENT + BOX).pr(ACTIONS).items_center()
    .child(projectLine(row, CLEAR, button)).when(row.count > 0, (el) => el.child(count(row.state, String(row.count), scene).opacity(0)));
}

/** The buttons over the row under the pointer. @param {Over} over @param {Scene} scene @param {Presses} presses */
export const overButtons = (over, scene, presses) => [...(over.row.branch && scene.several(over.row) ? [branchButton(over, scene, presses)] : []), rowButton(over, presses, scene.t)];
