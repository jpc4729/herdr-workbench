// A menu that opens at the pointer as a popup, in the look of Herdr's own menus.
// ↑ and ↓ move, Enter runs, Esc closes.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { shortcut } from "./shortcut.js";

/** @import { Color, Context } from "gpui-kit" */
/** `icon` is one of workspace-chrome or a path. `keys` names the command whose key shows, and `chosen` is for a choice that holds now. @typedef {{ label: string, icon: string, run: () => void, keys?: string, chosen?: boolean }} Item */

const ROW = 24, LINE = 9, PADDING = 10;
export const MENU_WIDTH = 260;

/** @param {Item[][]} groups */
export const menuHeight = (groups) => PADDING + ROW * groups.flat().length + LINE * Math.max(0, groups.length - 1);

export class PopupMenu {
  /** @param {Context} cx @param {() => Item[][]} groups */
  constructor(cx, groups) {
    this.groups = groups;
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  /** @param {Item | undefined} item */
  choose(item) {
    if (!item) return;
    closeOverlay(props().overlay);
    item.run();
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme());
    const groups = this.groups(), items = groups.flat();
    let i = -1;
    return v_flex().id("popup-menu").role("menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % Math.max(1, items.length);
        else if (e.key === "up") this.at = (this.at + items.length - 1) % Math.max(1, items.length);
        else if (e.key === "home") this.at = 0;
        else if (e.key === "end") this.at = Math.max(0, items.length - 1);
        else if (e.key === "enter") { if (!e.is_held) this.choose(items[this.at]); }
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(groups.flatMap((group, g) => [
        ...(g ? [div().flex_none().mx(7).my(4).h(1).bg(t.border)] : []),
        ...group.map((item) => {
          const mine = ++i;
          return h_flex().id(`item-${mine}`).role("menu_item").accessibility_label(item.chosen ? `${item.label}, chosen` : item.label).h(ROW).px(8).gap(9).rounded(4).items_center().flex_none()
            .text_color(t.foreground).cursor_pointer().when(mine === this.at, (el) => el.bg(t.selected).aria_active_descendant()).hover((s) => s.bg(t.hover))
            .on_click(() => this.choose(item))
            .child(svg(item.icon.includes("/") ? item.icon : `mods/workspace-chrome/${item.icon}.svg`).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(item.label))
            .child(div().flex_none().text_size(12).text_color(mine === this.at ? t.foreground : t.dim).child(item.keys ? shortcut(item.keys) : ""));
        }),
      ]));
  }
}
