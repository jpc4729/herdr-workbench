// The controls that the parts of Visuals share.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { openOverlay, settings } from "herdr";
import { popupSize } from "../repo-spaces/popup.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Frame } from "./diagram.js" */
/** @import { Tab } from "./main.js" */
/** @import { Scope } from "./sets.js" */
/** `off` says why it cannot be chosen now. @template {string} T @typedef {{ id: T, name: string, tip: string, off?: string }} Choice */

const LAYOUT_MS = 20; // of one frame, for work that it has not done before

export const monospace = () => String(settings().font_family ?? "JetBrains Mono");

/** Show a visual or a step large, over the window. @param {Tab} tab @param {string} at the key of the visual, or the ID of the step @param {Scope} scope */
export function openLarge(tab, at, scope) {
  const { width, height } = popupSize();
  openOverlay({ mod: "workbench-visuals", kind: "dialog", width: Math.min(width, Math.max(900, width * 0.8)), height: Math.min(height, Math.max(600, height * 0.9)), props: { tab, scope, at } });
}

/** A button that looks like a link. @param {string} id @param {string} text @param {string} tip @param {Record<string, Color>} t */
export const link = (id, text, tip, t) => Button.new(id).flex().flex_none().items_center().h(20).px(4).rounded(5).cursor_pointer().text_color(t.accent)
  .tooltip(tip).accessibility_label(tip).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(text);

/** A square button with an icon of Herdr. @param {string} id @param {string} icon @param {string} tip @param {number} size @param {Record<string, Color>} t */
export const iconButton = (id, icon, tip, size, t) => Button.new(id).flex().flex_none().items_center().justify_center().size(size).rounded(size / 4).cursor_pointer()
  .tooltip(tip).accessibility_label(tip).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).child(svg(`mods/workspace-chrome/${icon}.svg`).size(size / 2).flex_none());

/** Some choices side by side, of which one is on. @template {string} T @param {string} id @param {Choice<T>[]} choices @param {T} on @param {(id: T, cx: Context) => void} press @param {Record<string, Color>} t */
export const segments = (id, choices, on, press, t) => h_flex().id(id).flex_none().p(2).gap(2).rounded(7).bg(t.canvas).text_size(12).line_height("18px")
  .children(choices.map((choice) => {
    const chosen = choice.id === on, tip = choice.off || choice.tip;
    return Button.new(`${id}-${choice.id}`).selected(chosen).disabled(Boolean(choice.off)).flex().px(9).py(2).rounded(5).tooltip(tip).accessibility_label(`${choice.name}. ${tip}`)
      .text_color(chosen ? t.foreground : choice.off ? t.dim : t.muted).when(chosen, (el) => el.bg(t.selected))
      .when(!choice.off, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => press(choice.id, cx)))
      .focus((s) => s.bg(t.hover)).child(choice.name);
  }));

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
    return this.time.late ? el.child(div().id(`visuals-late-${this.count}`).absolute().size(1).on_size_change((_size, cx) => cx.notify())) : el;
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
