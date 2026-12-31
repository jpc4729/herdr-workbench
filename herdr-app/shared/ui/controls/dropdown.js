// The menu below a button, for a choice that shows on it. A long one has a field that searches it. The button opens and closes it, and Esc, Tab and a
// press outside close it.
import { div } from "gpui-kit";
import { InputState, Popup, v_flex } from "gpui-base";
import { textField } from "./field.js";
import { ICON } from "../icon.js";
import { SMALL } from "../look.js";
import { MENU_WIDTH, Menu, idOf } from "../layout/menu.js";
import { popupSize, surface } from "../layout/popup.js";
import { noMatch } from "../layout/state.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../look.js" */
/** @import { Group, Item } from "../layout/menu.js" */
/** What goes below the items and stays while they scroll. `height` is in px. @typedef {{ height: number, draw: () => Element }} Foot */
/**
 * `id` is the one of the button. `groups` gets the text of the field, and `search` says what the field finds, or is "" for a menu without one. `right`: the menu
 * ends below the end of its button. `empty` is for a list with no items, also before a search.
 * @typedef {{ id: string, groups: (query: string) => Group[], search?: string, right?: boolean, foot?: Foot | null, empty?: (query: string) => string }} Choice
 */
/** `closed` gives the keyboard back to what had it. @typedef {{ placeholder: string, closed: (id: string) => void }} Options */

const WIDE = 340, HIGH = 420, LOW = 160, FIELD = 34;
const FIELD_KEYS = ["up", "down", "escape"]; // the others are for the text
const PRESS = 300; // ms

/** @param {Group[]} groups */
const itemsOf = (groups) => /** @type {Item[]} */ (groups.flat().filter((item) => "run" in item));

export class Dropdown {
  /** The ID of the button whose menu is open. */
  open = "";
  /** The last menu that a press outside of it closed. */
  left = { id: "", at: 0 };
  /** Whether the field has the keyboard. */
  typing = false;

  /** @param {Context} cx @param {Options} options */
  constructor(cx, { placeholder, closed }) {
    this.closed = closed;
    this.input = InputState.new({ placeholder });
    this.menu = new Menu(cx.focus_handle(), () => this.groups, (cx) => this.close(cx));
    /** @type {Group[]} */
    this.groups = [];
    /** What the open menu offers for the text of its field. @type {Choice["groups"]} */
    this.find = () => [];
    this.input.on("change", (_e, cx) => {
      this.menu.on = null;
      // At once, so that Enter before the next frame does not choose from the list of the text before it.
      this.groups = this.find(this.query);
      cx.notify();
    });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    this.input.on("submit", (_e, cx) => {
      const items = itemsOf(this.groups);
      if (this.open) this.menu.choose(items[this.menu.at(items)], cx);
    });
  }

  release() {
    this.open = "";
    this.input.release();
    this.menu.scroll.release();
  }

  get query() {
    return this.input.value().trim();
  }

  /** @param {Choice} choice @param {Context} cx */
  toggle(choice, cx) {
    if (this.open === choice.id) this.close(cx);
    else this.show(choice, cx);
  }

  /** @param {Choice} choice @param {Context} cx */
  show({ id, groups, search }, cx) {
    // The press that closed the menu also ends as a click on its button.
    if (this.left.id === id && Date.now() - this.left.at < PRESS) return;
    this.open = id;
    this.find = groups;
    this.input.set_value("");
    this.groups = groups("");
    const chosen = itemsOf(this.groups).find((item) => item.chosen);
    this.menu.on = chosen ? idOf(chosen) : null;
    this.menu.scroll.scroll_to_item(0);
    if (search) this.input.focus();
    else this.menu.handle.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  close(cx) {
    if (!this.open) return;
    const { open } = this;
    this.open = "";
    this.closed(open);
    cx.notify();
  }

  /** In a menu without a field, a letter goes to the next item with a word that starts with it. @param {KeyEvent} e @param {Context} cx */
  jump({ key_char, modifiers }, cx) {
    const letter = key_char?.trim().toLowerCase();
    if (!letter || modifiers?.platform || modifiers?.control || modifiers?.alt) return false;
    const items = itemsOf(this.groups), now = this.menu.at(items);
    const next = [...items.slice(now + 1), ...items.slice(0, now + 1)].find(({ label }) => label.toLowerCase().split(/\s+/).some((word) => word.startsWith(letter)));
    if (!next) return false;
    this.menu.on = idOf(next);
    this.menu.scroll.scroll_to_item(this.lines.indexOf(next));
    cx.notify();
    return true;
  }

  /** The keys that the menu did not take, and those of the field. @param {KeyEvent} e @param {Choice} choice @param {Context} cx */
  key(e, { search, foot }, cx) {
    if (e.key === "tab") {
      if (foot && this.typing && !e.modifiers?.shift) return; // to the foot
      this.close(cx);
    } else if (search) {
      if (!FIELD_KEYS.includes(e.key)) return;
      if (foot && e.key !== "escape") this.input.focus(); // from the foot, so that Enter chooses the item
      this.menu.pressed(e, this.lines, cx);
      return;
    } else if (!this.jump(e, cx)) return;
    cx.stop_propagation();
  }

  /** As the menu draws them, with a line between two groups. */
  get lines() {
    return this.groups.flatMap((group, i) => i ? [null, ...group] : group);
  }

  /** The button and, while it is open, its menu. @param {Choice} choice @param {Element} trigger @param {Theme} t */
  draw(choice, trigger, t) {
    const { id, right = false } = choice;
    return Popup.new(`${id}-popup`, trigger).min_w(0).anchor(right ? "top_right" : "top_left").when(this.open === id, (el) => el.content(this.content(choice, t)));
  }

  /** @param {Choice} choice @param {Theme} t */
  content(choice, t) {
    const { id, groups, search = "", foot = null, empty = noMatch } = choice, query = search ? this.query : "";
    const size = popupSize(search ? WIDE : MENU_WIDTH, HIGH), room = size.height - (search ? FIELD : 0) - (foot?.height ?? 0);
    this.groups = groups(query);
    return surface(v_flex(), t).id("dropdown").w(size.width)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => {
        if (this.open !== id) return;
        this.left = { id, at: Date.now() };
        // What the press lands on takes the keyboard after this.
        this.close(cx);
      })
      .on_key_down((e, cx) => this.key(e, choice, cx))
      .when(Boolean(search), (el) => el.child(div().p(6).pb(0).child(textField({ id: "dropdown-search", input: this.input, label: search, typing: true, icon: ICON.search }, t))))
      .child(itemsOf(this.groups).length ? this.menu.draw(t, Math.max(LOW, room))
        : div().role("status").px(14).py(10).text_size(SMALL).text_color(t.muted).child(empty(query)))
      .when(Boolean(foot), (el) => el.child(div().flex_none().h(foot.height).border_t(1).border_color(t.border).child(foot.draw())));
  }
}
