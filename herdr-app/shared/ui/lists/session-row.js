// What the rows of sessions and sub-agents share in Spaces, Sessions and Agents.
import { div } from "gpui-kit";
import { Popup, h_flex, v_flex } from "gpui-base";
import { byCheckout, openOrderMenu, orderLabel } from "../../sessions/live/groups.js";
import { kidsDetail, topCount, topStatus } from "../../sessions/live/agents.js";
import { spacesIcon } from "../../paths.js";
import { iconButton } from "../controls/button.js";
import { RING } from "../keyboard.js";
import { ICON, chevron, chromeIcon, icon } from "../icon.js";
import { PANEL_ROW, SMALL, TEXT, faint } from "../look.js";
import { menuSize } from "../layout/menu.js";
import { popupSize, surface } from "../layout/popup.js";
import { number, stateIcon } from "../icons/status.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Mark } from "../../sessions/live/agents.js" */
/** @import { RowFocus } from "./focus.js" */
/** @import { Theme } from "../look.js" */
/** @import { Group, Menu } from "../layout/menu.js" */
/** @import { State } from "../icons/status.js" */

/** What the “…” and a right press of a row open. `width` is for a menu that is narrower than its hints would make it. @typedef {{ title: string, groups: () => Group[], caption?: () => string, width?: number, busy?: boolean }} RowMenu */
/** A list whose rows have a menu. `hovered` is the ID of the row under the pointer, `menu` has the one of the row whose menu is open, and `rowMenu` draws it. @typedef {{ hovered: string | null, menu: { id: string } | null, rowMenu: Menu, focus: RowFocus, holdsKeyboard(id: string): boolean, openMenu(id: string, cx: Context, menu: RowMenu): void, closeMenu(cx: Context, refocus?: boolean): void }} MenuList */
/**
 * `left` is in px, `about` the tooltip, and `said` what a screen reader says in its place. `lines` are those of a sub-agent. A worker that ended has no `press` and no `menu`,
 * because Herdr can show no terminal that ended. `notes` share the room of the title, and `last` is in the last column.
 * @typedef {{ id: string, left: number, tight: boolean, selected: boolean, about: string, said?: string, lines?: string[], state: Element, tool?: Element | null, title: string, status: State | null, notes: Element[], chip?: Element | null, last: Element,
 * press?: ((cx: Context) => void) | null, menu?: ((cx: Context) => void) | null }} SessionLine
 */

/** In px: the width of the sidebar from which a row has room for the words of a note. */
export const WORDS_WIDTH = 320;
/** In px: the side of a list in the sidebar, the space above a group and the space below the last row. */
export const SIDE = 8, GROUP_GAP = 4, END = 14;
/** The width of the last column, which a row keeps for its “…”. Nothing moves when the pointer comes. */
export const LAST = 20;

/** The color of a title. What works, waits or was not read stands out from what is idle. @param {State | null | undefined} status @param {boolean} selected @param {Theme} t */
export const titleInk = (status, selected, t) => selected || (status && status !== "idle") ? t.foreground : t.muted;

/** The state that is the most urgent of several, and how many have it. @param {State | null} status @param {number} count @param {string} [fallback] the icon without a state */
export const stateCount = (status, count, fallback) => h_flex().flex_none().gap(3).items_center().child(stateIcon(status, fallback)).child(number(count));

/** What a press on the chip of these sub-agents does. @param {Parameters<typeof kidsDetail>[0]} kids @param {boolean} open */
export const kidsLabel = (kids, open) => `${open ? "Hide" : "Show"} ${kidsDetail(kids)}`;

/**
 * Hides or shows the sub-agents of a session. Without `toggle` they always show. The row takes the keyboard for it: ← and → do the same.
 * @param {{ id: string, kids: Parameters<typeof kidsDetail>[0], open: boolean, selected: boolean, toggle?: ((cx: Context) => void) | null }} chip @param {Theme} t
 */
export function kidsChip({ id, kids, open, selected, toggle }, t) {
  const label = toggle ? kidsLabel(kids, open) : kidsDetail(kids), count = topCount(kids);
  return h_flex().id(`kids-${id}`).h(19).flex_none().px(4).gap(3).items_center().rounded(4).bg(selected ? t.chrome : t.hover).text_color(faint(selected, t))
    .role("button").tooltip(label).accessibility_label(label).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(Boolean(toggle), (el) => el.cursor_pointer().hover((s) => s.bg(selected ? t.hover : t.selected).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); toggle?.(cx); }))
    .when(count > 0, (el) => el.child(stateCount(topStatus(kids), count)))
    .child(chevron(open, 11));
}

/** What a coordinator does about its worker, such as “Not checked”: in words if the list is `wide`, else as an icon. The name of the worker keeps more than half of the row. @param {string} id @param {Mark} mark @param {boolean} wide @param {Theme} t */
export const rowNote = (id, { text, icon: name }, wide, t) => wide ? div().flex_initial().min_w(0).max_w("45%").truncate().text_size(SMALL).text_color(t.muted).child(text)
  : div().id(`note-${id}`).flex_none().tooltip(text).accessibility_label(text).child(icon(spacesIcon(name)).text_color(t.muted));

/**
 * The button for the menu of a row, in its last column. @param {{ id: string, title: string, on?: boolean, busy?: boolean, press: (cx: Context) => void }} button @param {Theme} t
 */
export const moreButton = ({ id, title, on, busy, press }, t) => iconButton({ id, icon: ICON.more, about: `Actions for ${title}`, size: LAST, glyph: 14, on, busy, inRow: true, press }, t);
export const noMore = () => div().w(LAST).flex_none();

/** Whether the pointer, the keyboard or the open menu is on the row. @param {Pick<MenuList, "hovered" | "menu" | "holdsKeyboard">} list @param {string} id */
export const reaches = (list, id) => list.hovered === id || list.holdsKeyboard(id) || list.menu?.id === id;

/** The pointer enters the row, or leaves it. @param {Pick<MenuList, "hovered">} list @param {string} id @param {boolean} on @param {Context} cx */
export function hoverRow(list, id, on, cx) {
  const next = on ? id : list.hovered === id ? null : list.hovered;
  if (next === list.hovered) return;
  list.hovered = next;
  cx.notify();
}

/** Closes the menu of a row that is gone: the session ended or went to another group, and a missing row cannot take the keyboard. @param {MenuList} list @param {(id: string) => boolean} shows @param {Context} cx */
export function dropMenu(list, shows, cx) {
  const { menu } = list;
  if (!menu || shows(menu.id)) return;
  cx.timer.after(0, (cx) => {
    if (list.menu !== menu) return;
    list.focus.menuKeys = false;
    list.closeMenu(cx);
  });
}

/** A button of a row. It is always a tab stop, but needs a focus handle only next to the keyboard. @param {Pick<MenuList, "holdsKeyboard" | "focus">} list @param {string} name @param {string} id of the row @param {Element} button */
export function rowStop(list, name, id, button) {
  const handle = list.holdsKeyboard(id) ? list.focus.handle(`button-${name}-${id}`) : null;
  return button.when(Boolean(handle), (el) => el.track_focus(handle));
}

/** The open menu, below what opened it. @param {Pick<MenuList, "rowMenu" | "closeMenu">} list @param {string} id @param {RowMenu} menu @param {Theme} t */
export function openedMenu(list, id, { title, groups, caption, width }, t) {
  const lines = groups(), { rowMenu } = list;
  Object.assign(rowMenu, { groups: () => lines, caption: caption?.() ?? "" });
  return surface(v_flex(), t).id(`menu-${id}`).w(width ?? menuSize(lines, rowMenu.caption).width).accessibility_label(title)
    .on_mouse_down_out((_e, cx) => list.closeMenu(cx, false))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(rowMenu.draw(t, popupSize().height - 2));
}

/** The “…” of a row, with its menu while that is open. @param {MenuList} list @param {string} id @param {RowMenu} menu @param {Theme} t */
export function more(list, id, menu, t) {
  const on = list.menu?.id === id;
  const button = moreButton({ id: `more-${id}`, title: menu.title, on, busy: menu.busy, press: (cx) => (on ? list.closeMenu(cx) : list.openMenu(id, cx, menu)) }, t);
  return Popup.new(`menu-popup-${id}`, rowStop(list, "more", id, button)).anchor("top_right").when(on, (el) => el.content(openedMenu(list, id, menu, t)));
}

/** Chooses the order of Sessions and of Agents. @param {RowFocus} focus @param {Theme} t */
export const orderButton = (focus, t) => iconButton({
  id: "session-order", icon: byCheckout() ? ICON.checkout : chromeIcon("clock"), about: orderLabel(), size: 26, glyph: 14, press: () => { focus.overlayOpening(); openOrderMenu(); },
}, t);

// Each cell starts 4 px above its row, below the icon of the row before.
const ABOVE = 4, LINE = 1.5, CELL = 9;
/**
 * The lines of a sub-agent, one cell for each level. Of more than three levels only the last ones show, so that the title and the buttons fit in a narrow row.
 * @param {string[]} lines @param {Theme} t @returns {Element[]}
 */
const treeLines = (lines, t) => lines.slice(-3).map((line, at, shown) => {
  const cell = div().relative().self_start().mt(-ABOVE).w(CELL).flex_none().when(at < shown.length - 1, (el) => el.mr(3));
  if (line === "└") return cell.h(ABOVE + PANEL_ROW / 2).border_l(LINE).border_b(LINE).rounded_bl(4).border_color(t.input);
  if (!line) return cell;
  // The line goes on to the next row, and a “├” has a branch at the middle of this one.
  return cell.h(ABOVE + PANEL_ROW).border_l(LINE).border_color(t.input)
    .when(line === "├", (el) => el.child(div().absolute().left(0).top(ABOVE + PANEL_ROW / 2 - LINE).w(CELL).h(LINE).bg(t.input)));
});

/** A session or a sub-agent in one line. @param {SessionLine} line @param {Theme} t */
export const sessionLine = ({ id, left, tight, selected, about, said = about, lines, state, tool, title, status, notes, chip, last, press, menu }, t) =>
  h_flex().id(id).h(PANEL_ROW).flex_none().pl(left - RING).pr(2 - RING).gap(tight ? 3 : 5).items_center().rounded(4)
    .text_size(lines ? SMALL : TEXT).role(press ? "button" : "group").tooltip(about).accessibility_label(said)
    .when(selected, (el) => el.bg(t.selected)).when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .when(Boolean(press), (el) => el.cursor_pointer().on_click((_e, cx) => press(cx)))
    .when(Boolean(menu), (el) => el.on_mouse_down("right", (_e, cx) => menu(cx)))
    .children(lines ? treeLines(lines, t) : []).child(state).children(tool ? [tool] : [])
    .child(h_flex().flex_1().min_w(0).gap(6).items_center().child(div().flex_1().min_w(0).truncate().text_color(titleInk(status, selected, t)).child(title)).children(notes))
    .children(chip ? [chip] : []).child(last);

/** The row above a group of rows. A folded one says the most urgent state in it and how many have that. @param {{ id: string, label: string, open: boolean, selected: boolean, about: string, summary?: Element | null, toggle: (cx: Context) => void }} group @param {Theme} t */
export const groupRow = ({ id, label, open, selected, about, summary = null, toggle }, t) => h_flex().id(id).mt(GROUP_GAP).h(PANEL_ROW).pl(SIDE - RING).pr(2 - RING).gap(5).flex_none().items_center().rounded(4)
  .role("button").tooltip(about).accessibility_label(about).text_color(t.foreground).cursor_pointer()
  .when(selected, (el) => el.bg(t.selected)).when(!selected, (el) => el.hover((s) => s.bg(t.hover))).on_click((_e, cx) => toggle(cx))
  .child(chevron(open, 11).text_color(t.dim))
  .child(div().flex_1().min_w(0).truncate().child(label))
  .when(!open && Boolean(summary), (el) => el.child(summary).child(noMore()));
