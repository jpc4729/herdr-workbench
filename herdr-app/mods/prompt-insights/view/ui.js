// The keyboard of the Insights tab: one place for all its rows, buttons, fields and tabs, which shared/ui draws.
import { div } from "gpui-kit";
import { EditorState, h_flex } from "gpui-base";
import { theme } from "herdr";
import { iconButton, linkButton, textButton } from "../../../shared/ui/controls/button.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { ICON, chromeIcon, icon as drawIcon } from "../../../shared/ui/icon.js";
import { CLEAR, TEXT } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { viewTabs } from "../../../shared/ui/controls/tabs.js";

/** @import { Context, Element, FocusHandle, KeyEvent, Role } from "gpui-kit" */
/** @import { InputState } from "gpui-base" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @typedef {(cx: Context) => void} Action */
/** `input` has a keyboard of its own. The arrows move in a `group`. `reveal` scrolls to it. @typedef {{ tooltip?: string, disabled?: boolean, role?: Role, input?: Pick<InputState, "focus" | "on">, group?: string, reveal?: () => void }} Options */
/** @typedef {{ tooltip?: string, primary?: boolean, disabled?: boolean, busy?: boolean, icon?: string, reveal?: () => void }} ButtonOptions */
/** A list of tabs has the keyboard itself, for ← and →. @typedef {Options & { action: Action, tabs?: FocusHandle }} Control */
/** The IDs of the lists of tabs. @typedef {typeof TABS[number]} TabList */

// The handle of a list cannot start during render, so each list has a name here.
const TABS = /** @type {const} */ (["places", "views", "by", "work"]);

export function readerState(value = "") {
  return EditorState.new({ value, readonly: true, soft_wrap: true, line_numbers: false, folding: false, font_size: TEXT });
}

// One focus path for the tab. Keep a stable control ID across reflow and
// give native text fields their own keyboard while they are active.
export class UI {
  /** @param {Context} cx */
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.lists = /** @type {Record<TabList, FocusHandle>} */ (Object.fromEntries(TABS.map((id) => [id, cx.focus_handle()])));
  }

  focused = "";
  // Draw the focus ring only while the keyboard is in use. Text fields always show it.
  keyboard = false;
  fields = new WeakSet();
  /** @type {Map<string, Control>} */
  controls = new Map();

  begin() {
    this.t = /** @type {Theme} */ (theme());
    this.controls.clear();
  }

  /** @param {string} id */
  focus(id) {
    this.focused = id;
    const control = this.controls.get(id);
    (control?.input ?? control?.tabs ?? this.handle).focus();
    control?.reveal?.();
  }

  /** After a frame, so that the keyboard goes on to the control that has the focus path now, but never comes here from elsewhere. @param {Context} cx */
  follow(cx) {
    const control = this.controls.get(this.focused), mine = [this.handle, ...Object.values(this.lists)].find((handle) => handle.is_focused());
    if (control && mine && mine !== (control.input ?? control.tabs ?? this.handle)) cx.spawn(async () => this.focus(this.focused));
  }

  /** Whether the control shows that it has the keyboard. @param {string} id */
  ring(id) {
    return this.focused === id && this.keyboard;
  }

  /** @param {string} id @param {Action} action @param {Context} cx */
  press(id, action, cx) {
    if (!this.controls.has(id)) return;
    this.focus(id);
    action(cx);
    cx.notify();
  }

  /** A press of the pointer hides the ring, also on a control that is off. @template {Element} E @param {string} id @param {E} element @returns {E} */
  pointed(id, element) {
    return element.on_mouse_down("left", (_e, cx) => {
      cx.stop_propagation();
      this.keyboard = false;
      if (this.controls.has(id)) this.focus(id);
      cx.notify();
    });
  }

  /** Remembers a field, so that a click in it moves the focus path there. @param {string} id @param {Options["input"]} input */
  field(id, input) {
    if (this.fields.has(input)) return;
    this.fields.add(input);
    input.on("focus", (_e, cx) => {
      if (this.controls.get(id)?.input !== input || this.focused === id) return;
      this.focused = id;
      cx.notify();
    });
  }

  /** A row or a text area. @param {string} id @param {Element} element @param {Action} action @param {Options} [options] */
  bind(id, element, action, options = {}) {
    const { t } = this, { input, disabled, tooltip, role } = options;
    const ring = !disabled && (this.ring(id) || !!input && this.focused === id);
    this.pointed(id, element.id(id)).border_1().border_color(ring ? t.accent : input ? t.input : CLEAR);
    if (tooltip) element.accessibility_label(tooltip).tooltip(tooltip);
    if (!input) element.role(role ?? "button");
    if (disabled) return element.text_color(t.muted);
    this.controls.set(id, { ...options, action });
    if (input) {
      this.field(id, input);
      return element;
    }
    if (id === this.focused) element.aria_active_descendant();
    return element.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
      cx.stop_propagation();
      this.press(id, action, cx);
    });
  }

  /**
   * A shared button is not a plain element, so the part around it tells a screen reader that it has the keyboard, and native Tab skips it.
   * @param {string} id @param {string} label @param {Element} button @param {Action} action @param {Pick<Options, "disabled" | "reveal">} options
   */
  stop(id, label, button, action, { disabled, reveal }) {
    if (!disabled) this.controls.set(id, { action, reveal });
    return this.pointed(id, h_flex().flex_none().min_w(0))
      .when(!disabled && id === this.focused, (el) => el.role("button").accessibility_label(label).aria_active_descendant()).child(button.tab_stop(false));
  }

  /** @param {string} id @param {string} label @param {Action} action @param {ButtonOptions} [options] */
  button(id, label, action, { tooltip = "", primary = false, disabled = false, busy = false, icon, reveal } = {}) {
    return this.stop(id, tooltip || label, textButton({
      id, text: label, about: tooltip === label ? "" : tooltip, kind: primary ? "primary" : "secondary", icon, off: disabled, busy, ring: this.ring(id), press: (cx) => this.press(id, action, cx),
    }, this.t), action, { disabled: disabled || busy, reveal });
  }

  /** @param {string} id @param {string} icon @param {string} about @param {Action} action @param {Pick<ButtonOptions, "disabled" | "busy" | "reveal">} [options] */
  iconButton(id, icon, about, action, { disabled = false, busy = false, reveal } = {}) {
    const off = disabled || busy;
    return this.stop(id, about, iconButton({ id, icon, about, off, busy, ring: this.ring(id), press: (cx) => this.press(id, action, cx) }, this.t), action, { disabled: off, reveal });
  }

  /** @param {string} id @param {string} text @param {Action} action @param {Pick<ButtonOptions, "tooltip" | "reveal">} [options] */
  link(id, text, action, { tooltip = "", reveal } = {}) {
    return this.stop(id, tooltip || text, linkButton({ id, text, about: tooltip, ring: this.ring(id), press: (cx) => this.press(id, action, cx) }, this.t), action, { reveal });
  }

  /** The value of a choice, which opens a menu. @param {string} id @param {string} text @param {string} about @param {boolean} open @param {Action} action */
  select(id, text, about, open, action) {
    const { t } = this;
    return this.bind(id, h_flex().h(28).min_w(0).px(8).gap(6).items_center().justify_between().rounded(4).bg(open ? t.selected : t.raised)
      .child(div().min_w(0).truncate().child(text)).child(drawIcon(chromeIcon("chevron-down")).text_color(t.muted)), action, { tooltip: about });
  }

  /** @param {string} id @param {InputState} input @param {string} label @param {Action} action @param {{ icon?: string, clear?: Action }} [more] */
  input(id, input, label, action, { icon, clear } = {}) {
    this.controls.set(id, { input, action });
    this.field(id, input);
    return this.pointed(id, textField({ id, input, label, typing: this.focused === id, icon, clear }, this.t));
  }

  /** @param {string} id @param {InputState} input @param {string} label @param {Action} submit @param {Action} clear */
  search(id, input, label, submit, clear) {
    return this.input(id, input, label, submit, { icon: ICON.search, clear: input.value() ? clear : undefined });
  }

  /** One stop for Tab. @template {string} T @param {{ id: TabList, label: string, options: [T, string][], current: T, choose: (value: T, cx: Context) => void, reveal?: () => void }} tabs */
  tabs({ id, label, options, current, choose, reveal }) {
    const handle = this.lists[id];
    this.controls.set(id, { tabs: handle, action: () => {}, reveal });
    return viewTabs({ id, label, options, current, handle, choose: (value, cx) => this.press(id, (cx) => choose(value, cx), cx) }, this.t);
  }

  /** What a view shows in place of its rows. @param {Omit<State, "action"> & { action?: TextButton, reveal?: () => void }} note */
  note({ action, reveal, ...note }) {
    if (!action) return stateNote(note, this.t);
    const { id, off = false, press } = action;
    if (!off) this.controls.set(id, { action: press, reveal });
    return this.pointed(id, div().flex_none()).child(stateNote({ ...note, action: { ...action, ring: this.ring(id), press: (cx) => this.press(id, press, cx) } }, this.t));
  }

  /** @param {KeyEvent} event @param {Context} cx */
  key(event, cx) {
    const { key } = event, active = this.controls.get(this.focused);
    if (!active) return false;
    let ids = [...this.controls.keys()], step;
    if (key === "tab") {
      step = event.modifiers.shift ? -1 : 1;
      const row = active.group === "results" ? this.focused : ids.find((id) => this.controls.get(id).group === "results");
      ids = ids.filter((id) => id === row || this.controls.get(id).group !== "results");
    } else if (active.input || active.tabs) {
      return false;
    } else if (key === "enter" || key === "space") {
      // A shared button that a press left with the keyboard does this itself.
      if (!event.is_held && this.handle.is_focused()) active.action(cx);
      return true;
    } else if (active.group && ["up", "down"].includes(key)) {
      ids = ids.filter((id) => this.controls.get(id).group === active.group);
      step = key === "up" ? -1 : 1;
    } else return false;
    this.focus(ids[(ids.indexOf(this.focused) + step + ids.length) % ids.length]);
    return true;
  }
}
