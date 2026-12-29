// The Pictures tab and the large view. All kinds of visuals have the same frame:
// a preview, arrows, a caption, thumbnails and files. Only `drawing` knows what
// is in the frame.
import { div, image } from "gpui-kit";
import { Button, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, settings } from "herdr";
import { describe, diagram, pagesOf } from "./diagram.js";
import { Lines } from "../../shared/lines.js";
import { actionButton, fileRow, files } from "../../shared/parts.js";
import { VISUALS_PROMPT } from "../../shared/prompts.js";
import { sendBlock, sendPrompt } from "../../shared/send.js";
import { aboutOf, filesOf, otherOf, titleOf } from "./sets.js";
import { stepOf } from "./steps.js";
import { Frames, iconButton, link, note, openLarge, segments } from "./ui.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Counted } from "../../shared/parts.js" */
/** @import { Frame, Room } from "./diagram.js" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Go } from "./main.js" */
/** @import { Model, Visual } from "./sets.js" */
/** @typedef {"panel" | "large" | "thumb"} Size */

const PREVIEW = 228;
const THUMB = { width: 104, height: 66 }; // three fit beside each other in the panel
const THUMB_ROOM = { width: THUMB.width - 2, height: THUMB.height - 2 }; // in its border
const THUMBS = 24; // a branch can have many sets, so more come after a click
const FILES = 100;
const CLEAR = "#00000000"; // a border that only keeps its place

/** The visual that the large view showed last. The panel goes on from there. */
let left = "";

/** What the frame shows. A picture keeps its shape and is never enlarged. @param {Visual} visual @param {Size} size @param {Room | null} room null before the first layout @param {Frame} frame @param {Record<string, Color>} t */
export function drawing(visual, size, room, frame, t) {
  if (visual.kind !== "picture") return room ? diagram(visual, size, room, frame, t) : div();
  /** @param {string} text */
  const words = (text) => note(text, t).p(size === "thumb" ? 6 : 16).when(size === "thumb", (el) => el.text_size(11).line_height("13px"));
  const file = size === "large" ? visual.image : visual.thumb;
  if (!file) return words(size === "thumb" ? "No file" : "The file of this picture is missing.");
  return image(`data/session-visuals/${visual.set}/${file}`).size_full().max_w(visual.width).max_h(visual.height);
}

/** What a screen reader says of a visual. @param {Visual} visual */
const inWords = (visual) => `${visual.caption}. ${titleOf(visual)}${visual.kind === "picture" ? "" : `. ${describe(visual)}`}`;

export class Pictures {
  /** @param {Go} go @param {boolean} large */
  constructor(go, large) {
    this.go = go;
    this.isLarge = large;
    this.at = "";
    this.lines = new Lines();
    /** The row of thumbnails in the large view. */
    this.scroll = ScrollHandle.new();
    this.thumbs = THUMBS;
    /** @type {Visual[]} */
    this.visuals = [];
    /** The size of the frame. @type {Room | null} */
    this.room = null;
    /** The screens of a diagram in the large view, and which of them shows. */
    this.stage = ScrollHandle.new();
    this.page = 0;
    this.frames = new Frames();
  }

  /** @param {string} key @param {Context} cx */
  show(key, cx) {
    this.at = key;
    cx.notify();
  }

  /** @param {Room} size in px of the window @param {Context} cx */
  measure({ width, height }, cx) {
    const zoom = Number(settings().zoom) || 1, room = { width: Math.floor(width / zoom), height: Math.floor(height / zoom) };
    if (room.width === this.room?.width && room.height === this.room.height) return;
    this.room = room;
    cx.notify();
  }

  release() {
    this.lines.release();
    this.scroll.release();
    this.stage.release();
  }

  /** The place of the shown visual. A newer set starts at its first one. */
  index() {
    return Math.max(0, this.visuals.findIndex(({ key }) => key === this.at));
  }

  /** @param {number} to @param {Context} cx */
  turnTo(to, cx) {
    const count = this.visuals.length;
    if (!count) return;
    this.at = this.visuals[(to + count) % count].key;
    if (this.isLarge) {
      this.turn(0, cx);
      this.scroll.scroll_to_item(this.index() + 1); // in the row of thumbnails, after its first space
    }
    cx.notify();
  }

  /** @param {string} key @param {Context} cx */
  stepped(key, cx) {
    const now = this.index(), to = { left: now - 1, right: now + 1, home: 0, end: this.visuals.length - 1 }[key];
    if (to !== undefined) this.turnTo(to, cx);
    return to !== undefined;
  }

  /** @param {-1 | 1} by @param {number} size @param {Record<string, Color>} t */
  stepButton(by, size, t) {
    const [id, icon, tip] = by < 0 ? ["previous", "chevron-left", "Previous visual"] : ["next", "chevron-right", "Next visual"], one = this.visuals.length < 2;
    return iconButton(`visuals-${id}`, icon, tip, size, t).bg(t.raised).disabled(one).when(one, (el) => el.text_color(t.dim)).on_click((_e, cx) => this.turnTo(this.index() + by, cx));
  }

  position() {
    return `${this.index() + 1} of ${this.visuals.length}`;
  }

  /** @param {Visual} visual @param {number} i @param {Record<string, Color>} t */
  thumb(visual, i, t) {
    const on = i === this.index(), title = titleOf(visual);
    return Button.new(`visual-${visual.key}`).selected(on).flex().flex_col().flex_none().gap(3).cursor_pointer().tooltip(`${title}\n${visual.caption}`)
      .accessibility_label(`${title}. ${visual.caption}. ${i + 1} of ${this.visuals.length}`).focus((s) => s.text_color(t.accent)).on_click((_e, cx) => this.turnTo(i, cx))
      .text_color(on ? t.foreground : t.muted)
      .child(div().p(2).rounded(8).border_2().border_color(on ? t.accent : CLEAR)
        .child(h_flex().w(THUMB.width).h(THUMB.height).items_center().justify_center().overflow_hidden().rounded(5).border_1().border_color(t.border).bg(t.canvas).child(drawing(visual, "thumb", THUMB_ROOM, this.frames.time, t))))
      .child(div().w(THUMB.width + 8).px(4).truncate().text_size(12).line_height("16px").child(title));
  }

  /** The thumbnails, always with the shown one. @param {Record<string, Color>} t */
  shownThumbs(t) {
    const count = Math.max(this.thumbs, this.index() + 1);
    return this.visuals.slice(0, count).map((visual, i) => this.thumb(visual, i, t));
  }

  // ---- In the panel --------------------------------------------------------

  /** @param {KeyEvent} event @param {boolean} focused whether the panel itself has the keyboard, and not a button in it @param {Context} cx */
  panelKey({ key }, focused, cx) {
    return this.stepped(key, cx) || this.lines.key(key, focused, cx);
  }

  back() {
    this.at = left;
  }

  /** The way to the step that looked at the shown picture. @param {Model} model @param {string} chosen @param {Record<string, Color>} t */
  stepLink(model, chosen, t) {
    const step = stepOf(this.visuals[this.index()], model);
    return step ? [link("visuals-step", "Show step", "Show the step that looked at this picture in Map", t).when(chosen === "step", (el) => el.bg(t.selected)).on_click((_e, cx) => this.go("map", step, cx))] : [];
  }

  /** @param {Model} model @param {Record<string, Color>} t @returns {Line} */
  frame(model, t) {
    const { shown, scope } = model;
    const visual = this.visuals[this.index()], more = this.visuals.length - Math.max(this.thumbs, this.index() + 1);
    const open = () => openLarge("pictures", visual.key, scope), step = stepOf(visual, model);
    return { stops: [{ id: "visual", press: open }, ...step ? [{ id: "step", press: (/** @type {Context} */ cx) => this.go("map", step, cx) }] : []], draw: (chosen) => v_flex().flex_none().px(14).pt(12).gap(12)
      .child(Button.new("visuals-preview").flex().items_center().justify_center().w_full().h(PREVIEW).p(1).rounded(8).overflow_hidden().bg(t.canvas).cursor_pointer()
        .border_1().border_color(chosen === "visual" ? t.accent : t.border).hover((s) => s.border_color(t.input)).focus((s) => s.border_color(t.accent))
        .accessibility_label(`${inWords(visual)}. ${this.position()}. Open large`).on_click(open)
        .child(h_flex().id("visuals-view").size_full().items_center().justify_center().on_size_change((size, cx) => this.measure(size, cx)).child(drawing(visual, "panel", this.room, this.frames.time, t))))
      .child(h_flex().gap(6).items_center().child(this.stepButton(-1, 28, t)).child(this.stepButton(1, 28, t))
        .child(div().id("visuals-position").role("status").flex_1().pl(4).child(this.position()))
        .children(this.stepLink(model, chosen, t))
        .child(link("visuals-open", "Open large", "Open large (Enter)", t).on_click(open)))
      .child(v_flex().gap(2).line_height("18px")
        .child(div().id("visuals-caption").font_medium().child(visual.caption))
        .child(div().id("visuals-about").text_color(t.muted).child(aboutOf(visual, shown.work, Date.now()))))
      .child(h_flex().id("visuals-thumbs").flex_wrap().items_start().gap_y(8).children(this.shownThumbs(t)))
      .when(more > 0, (el) => el.child(h_flex().child(link("visuals-more", `Show ${Math.min(more, THUMBS)} more`, "Show more thumbnails", t)
        .on_click((_e, cx) => { this.thumbs = Math.max(this.thumbs, this.index() + 1) + THUMBS; cx.notify(); })))) };
  }

  /** @param {string} id @param {string} title @param {Counted[]} all @param {Record<string, Color>} t @returns {Line[]} */
  files(id, title, all, t) {
    if (!all.length) return [];
    const more = all.length - FILES;
    return [
      { draw: () => div().flex_none().px(14).pt(14).pb(3).text_size(13).font_medium().child(title) },
      ...all.slice(0, FILES).map((file) => {
        const row = `${id}-${file.path}`;
        return { stops: [{ id: row }], draw: (/** @type {string} */ chosen) => fileRow(row, file, t).when(chosen === row, (el) => el.bg(t.selected)) };
      }),
      ...more > 0 ? [{ draw: () => note(`And ${files(more)} more.`, t).px(14).py(4) }] : [],
    ];
  }

  /** @param {Model} model @param {Record<string, Color>} t @returns {Line[]} */
  empty({ shown, look: { why, make } }, t) {
    /** @type {Line[]} */
    const items = [{ draw: () => note(why, t).px(14).pt(12) }];
    if (!make) return items;
    const action = { button: "Make visuals", about: "Asks the session to save pictures, diagrams and claims.", block: sendBlock(shown.target.terminal), primary: true };
    /** @param {Context} cx */
    const press = (cx) => sendPrompt(shown, VISUALS_PROMPT, cx);
    items.push({ stops: [{ id: "make", press }], draw: (chosen) => v_flex().flex_none().px(14).pt(10).gap(8).items_start()
      .child(actionButton("visuals-make", action, chosen === "make", t).on_click((_e, cx) => press(cx))).child(note(action.block || action.about, t)) });
    return items;
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {boolean} focused @param {Context} cx */
  panel(model, t, focused, cx) {
    this.frames.start();
    const { shown, look, scope } = model, visual = (this.visuals = look.visuals)[this.index()];
    return this.frames.finish(this.lines.draw("visuals-pictures", [
      ...visual ? [this.frame(model, t)] : this.empty(model, t),
      ...look.notes.map((text) => ({ draw: () => note(text, t).px(14).pt(12) })),
      ...visual ? this.files("visual-file", "Files in this visual", filesOf(visual, shown.tree), t) : [],
      ...this.files("other-file", scope === "pr" ? "Changed by this session, in no visual" : "Not in any visual", look.rest, t),
    ], focused, cx));
  }

  // ---- In the large view ---------------------------------------------------

  /** @param {string} key @param {Context} cx */
  largeKey(key, cx) {
    if (key === "pageup" || key === "pagedown") this.turn(this.page + (key === "pageup" ? -1 : 1), cx);
    else if (key === "up" || key === "down") this.swap(cx);
    else return this.stepped(key, cx);
    return true;
  }

  /** To a screen of a diagram that is too high for the window. @param {number} to @param {Context} cx */
  turn(to, cx) {
    this.page = Math.max(0, Math.min(this.pages().length - 1, to));
    this.stage.scroll_to_item(this.page + 1); // after the diagram itself
    cx.notify();
  }

  pages() {
    const visual = this.visuals[this.index()];
    return visual && visual.kind !== "picture" && this.room ? pagesOf(visual, this.room) : [];
  }

  /** Between before and after. @param {Context} cx */
  swap(cx) {
    const other = otherOf(this.visuals, this.visuals[this.index()]);
    if (other) this.turnTo(this.visuals.indexOf(other), cx);
  }

  leave() {
    left = this.at;
  }

  /** @param {Model} model @param {Record<string, Color>} t */
  large(model, t) {
    const { shown, look } = model;
    this.frames.start();
    const visual = (this.visuals = look.visuals)[this.index()];
    const close = iconButton("visuals-close", "x", "Close (Esc)", 28, t).on_click(() => closeOverlay(props().overlay));
    const header = h_flex().flex_none().min_h(56).pl(18).pr(12).py(8).gap(12).items_center();
    if (!visual) return v_flex().size_full().child(header.child(div().flex_1().child(look.why)).child(close));
    const content = drawing(visual, "large", this.room, this.frames.time, t); // before the pages, which come from its layout
    const none = otherOf(look.visuals, visual) ? "" : `No ${visual.when === "after" ? "before" : "after"} of “${visual.label}”`;
    /** @param {Visual["when"]} id @param {string} name */
    const side = (id, name) => ({ id, name, tip: `${name} the change (Up or Down)`, off: id === visual.when ? "" : none });
    return this.frames.finish(v_flex().size_full().min_h(0)
      .child(header
        .child(h_flex().flex_1().min_w(0).flex_wrap().gap_x(12).line_height("18px")
          .child(div().id("visuals-caption").max_w_full().text_size(14).font_medium().child(visual.caption))
          .child(div().id("visuals-about").text_color(t.muted).child(aboutOf(visual, shown.work, Date.now()))))
        .child(segments("visuals-when", [side("after", "After"), side("before", "Before")], visual.when, (id, cx) => { if (id !== visual.when) this.swap(cx); }, t))
        .children(this.stepLink(model, "", t))
        .child(div().id("visuals-position").role("status").flex_none().child(this.position()))
        .child(close))
      .child(h_flex().flex_1().min_h(0).p(24).gap(24).items_center().bg(t.canvas)
        .child(this.stepButton(-1, 40, t))
        .child(h_flex().id("visuals-stage").role("image").accessibility_label(inWords(visual)).flex_1().min_w(0).h_full()
          .on_size_change((size, cx) => this.measure(size, cx)).child(content)
          // A diagram fills the room, and scrolls if it needs more.
          .map((el) => visual.kind === "picture" ? el.items_center().justify_center() : el.relative().items_start().overflow_y_scrollbar().track_scroll(this.stage)
            .children(this.pages().map((top) => div().absolute().left(0).top(top).w(1).h(this.room.height)))))
        .child(this.stepButton(1, 40, t)))
      .child(h_flex().id("visuals-thumbs").flex_none().items_start().px(18).py(14).gap(6).overflow_x_scroll().track_scroll(this.scroll)
        // The spaces center a short row, and a long one still scrolls to its start.
        .child(div().flex_1()).children(this.shownThumbs(t)).child(div().flex_1())));
  }
}
