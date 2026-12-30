// What the sections of Checks share: headings, links and notes, the dialog, and
// work that takes more than one frame.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { openOverlay, settings } from "herdr";
import { popupSize } from "../../shared/popup.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Line as Row } from "../../shared/lines.js" */
/** `words` are what the filter looks at. @typedef {Row & { words?: string[] }} Line */
/** What the dialog shows: the picture of a claim by its key, or the output of a step of the record `of`. @typedef {{ show: "picture" | "output", at: string, of?: string }} Large */
/** The time that a frame has for work, and whether some of it still waits. @typedef {{ until: number, late: boolean }} Frame */

const LAYOUT_MS = 20; // of one frame, for work that it has not done before

/** @param {number} count @param {string} one */
export const counted = (count, one) => `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;

export const monospace = () => String(settings().font_family ?? "JetBrains Mono");

/** Show a picture or an output large, over the window. @param {Large} props */
export function openLarge(props) {
  const { width, height } = popupSize();
  openOverlay({ mod: "workbench-checks", kind: "dialog", width: Math.min(width, Math.max(900, width * 0.8)), height: Math.min(height, Math.max(600, height * 0.9)), props });
}

/** One line with one stop. `press` is what Enter does. @param {string} id @param {() => Element} draw @param {Record<string, Color>} t @param {(cx: Context) => void} [press] @returns {Line} */
export const line = (id, draw, t, press) => ({ stops: [{ id, press }], draw: (chosen) => draw().when(chosen === id, (el) => el.bg(t.selected)) });

/** @param {string} id @param {string} text @param {Record<string, Color>} t @returns {Line} */
export const noteLine = (id, text, t) => line(id, () => note(text, t).px(14).py(9), t);

/** The name of a section, and what it has in all. @param {string} id @param {string} name @param {string} about @param {Record<string, Color>} t @returns {Line} */
export const heading = (id, name, about, t) => ({ height: 38, draw: () => h_flex().id(id).role("heading").accessibility_label(about ? `${name}. ${about}` : name)
  .flex_none().h(38).px(14).pt(6).gap(8).items_center().border_t_1().border_color(t.border)
  .child(div().flex_none().font_medium().child(name)).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(about)) });

/** The line that folds some others. @param {string} id @param {string} name @param {number} count @param {string} said the count in words @param {boolean} folded @param {(cx: Context) => void} press @param {Record<string, Color>} t @returns {Line} */
export const folder = (id, name, count, said, folded, press, t) => ({ height: 26, ...line(id, () => Button.new(id).flex().flex_none().w_full().h(26).px(14).gap(8).items_center().cursor_pointer()
  .text_size(12).text_color(t.muted).accessibility_label(`${name}, ${said}, ${folded ? "folded" : "open"}`)
  .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => press(cx))
  .child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().child(`${count.toLocaleString("en")} · ${folded ? "Show" : "Hide"}`)), t, press) });

/** A button that looks like a link. @param {string} id @param {string} text @param {string} tip @param {Record<string, Color>} t */
export const link = (id, text, tip, t) => Button.new(id).flex().flex_none().items_center().h(20).px(4).ml(-4).rounded(5).cursor_pointer().text_color(t.accent)
  .tooltip(tip).accessibility_label(tip).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(text);

/** A square button with an icon of Herdr. @param {string} id @param {string} icon @param {string} tip @param {number} size @param {Record<string, Color>} t */
export const iconButton = (id, icon, tip, size, t) => Button.new(id).flex().flex_none().items_center().justify_center().size(size).rounded(size / 4).cursor_pointer()
  .tooltip(tip).accessibility_label(tip).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(svg(`mods/workspace-chrome/${icon}.svg`).size(size / 2).flex_none());

/** @param {string} text @param {Record<string, Color>} t */
export const note = (text, t) => div().flex_none().text_size(12).line_height("17px").text_color(t.muted).child(text);

/** The time that one frame has for new layouts. */
export class Frames {
  constructor() {
    this.count = 0;
    this.start();
  }

  start() {
    this.count++;
    /** @type {Frame} */
    this.time = { until: Date.now() + LAYOUT_MS, late: false };
  }

  /** Draws again if work waits. A new element reports its size after the frame. @param {Element} el */
  finish(el) {
    return this.time.late ? el.child(div().id(`checks-late-${this.count}`).absolute().size(1).on_size_change((_size, cx) => cx.notify())) : el;
  }
}

/** Work that can take more than one frame. Until it is done, the last result stays. @template T */
export class Sliced {
  constructor() {
    /** @type {unknown[]} */
    this.key = [];
    /** @type {Generator<void, T> | null} */
    this.job = null;
    /** @type {T | null} */
    this.value = null;
  }

  /** @param {unknown[]} key what the result depends on @param {() => Generator<void, T>} work @param {Frame} time */
  run(key, work, time) {
    if (key.length !== this.key.length || key.some((part, i) => part !== this.key[i])) Object.assign(this, { key, job: work() });
    while (this.job && Date.now() < time.until) {
      const step = this.job.next();
      if (step.done) Object.assign(this, { value: step.value, job: null });
    }
    if (this.job) time.late = true;
    return this.value;
  }
}
