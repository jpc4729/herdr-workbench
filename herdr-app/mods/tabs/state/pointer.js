// What the pointer does on the row of tabs: it shows, marks, moves, keeps and closes them, and the wheel goes through them.
import { run } from "herdr";
import { entryKey, selectTab } from "../../../shared/window/files/global.js";
import { keepOpen } from "../../../shared/window/files/editors.js";

/** @import { Context, Modifiers, MouseButtonEvent, ScrollWheelEvent } from "gpui-kit" */
/** @import { TabActions } from "./actions.js" */
/** @import { Facts } from "./facts.js" */

export class TabPointer {
  /** Under the pointer: a tab, and a tab whose × it is on. @type {string | null} */
  over = null;
  /** @type {string | null} */
  overClose = null;
  /** The tab that the left or the middle button pressed. @type {string | null} */
  pressed = null;
  /** @type {string | null} */
  middle = null;
  /** The press began on a ×. */
  closing = false;
  /** The tabs chosen with Cmd or Shift, and where a Shift choice starts. @type {Set<string>} */
  marked = new Set();
  /** @type {string | null} */
  anchor = null;
  swipe = { sum: 0, steps: 0, at: 0, last: 0 };
  /** The tabs of this space, without the files that are in another one. @type {string[]} */
  ids = [];
  /** @type {string | undefined} */
  shown = undefined;

  /** @param {TabActions} actions */
  constructor(actions) {
    this.actions = actions;
  }

  /** Takes the tabs of this render. @param {string[]} ids @param {string | undefined} shown */
  sync(ids, shown) {
    this.ids = ids;
    this.shown = shown;
    for (const id of this.marked) if (!ids.includes(id)) this.marked.delete(id);
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  /** @param {ScrollWheelEvent} e */
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.sum < 0) Object.assign(s, { sum: 0, steps: 0 });
    s.at = now;
    s.sum += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.sum) < need || now - s.last < 100) return;
    s.sum -= Math.sign(s.sum) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  /** A plain click shows a tab. Cmd marks single tabs and Shift a range, for the menu and the × of a marked tab. @param {string} id @param {Modifiers | undefined} modifiers @param {Context} cx */
  click(id, modifiers, cx) {
    if (modifiers?.platform || modifiers?.shift) {
      if (entryKey(id)) return; // the menu of marked tabs is for those of this space
      if (!this.marked.size && this.shown) this.marked.add(this.shown);
      if (modifiers.shift) {
        const [from, to] = [this.ids.indexOf(this.anchor ?? this.shown), this.ids.indexOf(id)].sort((a, b) => a - b);
        this.marked = new Set(this.ids.slice(Math.max(0, from), to + 1));
      } else {
        if (!this.marked.delete(id)) this.marked.add(id);
        this.anchor = id;
      }
      if (this.marked.size === 1 && this.marked.has(this.shown)) this.marked.clear();
      cx.notify();
      return;
    }
    this.anchor = id;
    if (this.marked.size) {
      this.marked.clear();
      cx.notify();
    }
    selectTab(id);
  }

  /** The marked tabs if this one is among them, else only this one. @param {string} id */
  group(id) {
    return this.marked.has(id) ? this.ids.filter((other) => this.marked.has(other)) : [id];
  }

  /** @param {string} id @param {boolean} over @param {Context} cx */
  hover(id, over, cx) {
    this.over = over ? id : this.over === id ? null : this.over;
    if (id !== this.shown) cx.notify();
  }

  /** @param {Facts} facts @param {MouseButtonEvent} e @param {Context} cx */
  down({ id, preview, inside }, e, cx) {
    cx.stop_propagation();
    this.pressed = id;
    this.closing = false; // a press on a × can end outside the row
    if (entryKey(id) || e.click_count !== 2 || e.modifiers?.platform || e.modifiers?.shift) return;
    // As in VS Code, a double click keeps a preview.
    if (preview) for (const { name } of inside) { if (name) keepOpen(name); }
    else run("tab.rename", { id });
  }

  /** @param {string} id @param {MouseButtonEvent} e @param {Context} cx */
  up(id, e, cx) {
    const from = this.pressed;
    this.pressed = null;
    if (this.closing) this.closing = false;
    else if (from && from !== id && this.ids.includes(from)) this.actions.move(from, this.ids.indexOf(id) + 1 || this.ids.length); // a file of another space stands after them
    else this.click(id, e?.modifiers, cx);
  }

  /** @param {string} id @param {boolean} down @param {Context} cx */
  middleButton(id, down, cx) {
    cx.stop_propagation();
    if (!down && this.middle === id) this.actions.closeTabs([id]);
    this.middle = down ? id : null;
  }

  /** The × of a tab, or the pin of a pinned one. The release also reaches the tab, which must not show itself then. @param {Facts} facts @param {Context} cx */
  close({ id, pin }, cx) {
    cx.stop_propagation();
    this.closing = false;
    if (pin) this.actions.pin([id], false);
    else this.actions.closeTabs(this.group(id));
  }

  /** The pointer is on the × of this tab, or on none. @param {string | null} id */
  hoverClose(id) {
    this.overClose = id;
  }

  /** @param {Context} cx */
  pressClose(cx) {
    cx.stop_propagation();
    this.closing = true;
  }

  /** A release or a move beside the tabs ends a drag. */
  drop() {
    this.pressed = null;
    this.closing = false;
  }
}
