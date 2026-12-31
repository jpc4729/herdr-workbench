// A menu: groups of actions with a line between them. PopupMenu opens at the pointer, and a list can draw a Menu at one of
// its rows. ↑ and ↓ go over each item, also one that cannot run now and says why, Enter runs it and Esc closes.
import { div } from "gpui-kit";
import { ScrollHandle, Scrollbar, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { shortcut } from "../../window/shortcut.js";
import { chromeIcon, icon as drawIcon, spinner } from "../icon.js";
import { SMALL, TEXT, faint } from "../look.js";
import { popupSize } from "./popup.js";

/** @import { Context, Element, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/**
 * `id` keeps the highlight on an item whose label changes while the menu is open. `icon` is one of workspace-chrome, a path or a picture. `keys` names the
 * command whose key shows, and `hint` is another text there. `about` says more in the tooltip. `chosen` is for a choice that holds now, `off` says why the item
 * cannot run, and `busy` is for one that runs now. `digit` is a number key that runs it, and `stays` keeps the menu open.
 * @typedef {{ label: string, id?: string, icon?: string | Element, run: (cx: Context) => void, keys?: string, hint?: string, about?: string, chosen?: boolean, off?: string, busy?: boolean, digit?: string, stays?: boolean }} Item
 */
/** @typedef {(Item | { heading: string })[]} Group */
/** As a menu draws it, with null for the line between two groups. @typedef {Group[number] | null} Line */

const ROW = 24, LINE = 9, PADDING = 10, BAR = 10; // BAR is the room of the scrollbar beside the rows
const NARROW = 260, WIDE = 320; // a menu with a caption or with hints needs the second, also in NEW_MENU_SIZE
export const MENU_WIDTH = NARROW;

/** @param {Group[]} groups @param {string} [caption] */
export const menuHeight = (groups, caption = "") => PADDING + (caption ? ROW : 0) + ROW * groups.flat().length + LINE * Math.max(0, groups.length - 1);

/** @param {Group[]} groups @param {string} [caption] the size of its popup, which the window can limit */
export const menuSize = (groups, caption = "") =>
  popupSize(caption || groups.flat().some((item) => "hint" in item && item.hint) ? WIDE : NARROW, menuHeight(groups, caption));

/** @param {Item} item */
export const idOf = (item) => item.id ?? item.label;

/** What can have the highlight. @param {Line[]} lines */
const itemsOf = (lines) => /** @type {Item[]} */ (lines.filter((line) => line && "run" in line));

export class Menu {
  /** @type {string | null} the ID of the item with the highlight, or null for the first */
  on = null;
  scroll = ScrollHandle.new();

  /**
   * @param {FocusHandle} handle @param {() => Group[]} groups as they are at each draw @param {(cx: Context) => void} close
   * @param {string} [caption] what the menu is about, if its place does not show it
   */
  constructor(handle, groups, close, caption = "") {
    this.handle = handle;
    this.groups = groups;
    this.close = close;
    this.caption = caption;
  }

  /** @param {Item | undefined} item @param {Context} cx */
  choose(item, cx) {
    if (!item || item.off) return;
    if (!item.stays) this.close(cx);
    item.run(cx);
  }

  /** @param {KeyEvent} e @param {Line[]} lines @param {Context} cx */
  pressed(e, lines, cx) {
    if (e.key === "tab") return this.close(cx); // the key goes on to what is next
    const items = itemsOf(lines), last = items.length - 1, at = this.at(items);
    const next = { down: at < last ? at + 1 : 0, up: at > 0 ? at - 1 : last, home: 0, end: last }[e.key];
    if (next !== undefined && items.length) {
      this.on = idOf(items[next]);
      this.scroll.scroll_to_item(lines.indexOf(items[next]));
    } else if (e.key === "enter") { if (!e.is_held) this.choose(items[at], cx); }
    else if (e.key === "escape") this.close(cx);
    else {
      const { control, platform, alt } = e.modifiers ?? {}, item = !control && !platform && !alt && items.find(({ digit }) => digit === e.key);
      if (!item) return;
      this.choose(item, cx);
    }
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Item[]} items */
  at(items) {
    return Math.max(0, items.findIndex((item) => idOf(item) === this.on));
  }

  /** @param {Item} item @param {number} at @param {boolean} mine @param {Theme} t */
  row(item, at, mine, t) {
    const { label, icon = "", keys, hint = keys ? shortcut(keys) : "", about = "", chosen = false, off = "", busy = false } = item;
    const said = [label, chosen && "chosen", off || (keys ? "" : hint)].filter(Boolean).join(", "), quiet = off ? t.dim : t.muted;
    return h_flex().id(`item-${at}`).role("menu_item").accessibility_label(said).h(ROW).px(8).gap(9).rounded(4).items_center().flex_none()
      .text_color(off ? t.dim : t.foreground).when(mine, (el) => el.bg(t.selected).aria_active_descendant()).when(Boolean(about || off), (el) => el.tooltip(about || off))
      .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.choose(item, cx))
        // As in a menu of macOS, which also makes a click with Control down a right click.
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          this.choose(item, cx);
        }))
      .child(busy ? spinner(t.muted, 14) : typeof icon !== "string" ? icon : icon ? drawIcon(icon.includes("/") ? icon : chromeIcon(icon), 14).text_color(quiet) : div().size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(hint), (el) => el.child(div().flex_initial().min_w(0).max_w("55%").truncate().text_ellipsis_middle().text_size(SMALL).text_color(off ? t.dim : faint(mine, t)).child(hint)))
      .when(chosen, (el) => el.child(drawIcon(chromeIcon("check"), 14)));
  }

  /** @param {Theme} t @param {number} [height] the most that it can take */
  draw(t, height = popupSize().height) {
    const groups = this.groups(), lines = groups.flatMap(/** @returns {Line[]} */ (group, g) => g ? [null, ...group] : group);
    const items = itemsOf(lines), mine = this.at(items), full = menuHeight(groups, this.caption), long = full > height, room = long ? BAR : 0;
    /** @param {string} text */
    const heading = (text) => h_flex().h(ROW).px(8).flex_none().items_center().text_size(SMALL).text_color(t.muted).child(div().min_w(0).truncate().child(text));
    const body = lines.map((line) => {
      if (!line) return div().flex_none().ml(7).mr(7 + room).my(4).h(1).bg(t.border);
      if (!("run" in line)) return heading(line.heading).mr(room);
      const at = items.indexOf(line);
      return this.row(line, at, at === mine, t).mr(room);
    });
    return v_flex().id("popup-menu").role("menu").track_focus(this.handle).w_full().min_h(0).p(5).rounded(8).bg(t.popover).text_size(TEXT)
      .on_key_down((e, cx) => this.pressed(e, lines, cx))
      .when(Boolean(this.caption), (el) => el.child(heading(this.caption)))
      .child(scrollList("menu-items", Math.min(height, full) - PADDING - (this.caption ? ROW : 0), this.scroll, body, long));
  }
}

/** The menu as the whole view of an overlay, which it closes. */
export class PopupMenu extends Menu {
  /** @param {Context} cx @param {() => Group[]} groups @param {string} [caption] @param {(cx: Context) => void} [close] for a menu that a popup shows in its own place */
  constructor(cx, groups, caption = "", close = () => closeOverlay(props().overlay)) {
    super(cx.focus_handle(), groups, close, caption);
    this.handle.focus();
  }

  render() {
    return this.draw(/** @type {Theme} */ (theme()));
  }
}

/**
 * A list in a popup. In a popup of limited height the scrollbar of the list itself can take the height that shows for the height of all rows, so a `bar` of its own
 * measures them.
 * @param {string} id @param {number} height the most that it can take @param {ScrollHandle} scroll @param {Element[]} rows @param {boolean} [bar]
 */
export const scrollList = (id, height, scroll, rows, bar = true) => div().relative().min_h(0)
  .child(v_flex().id(id).max_h(Math.max(0, height)).min_h(0).overflow_y_scroll().track_scroll(scroll).children(rows))
  .when(bar, (el) => el.child(Scrollbar.vertical(id).absolute().inset_0().mode("always")));
