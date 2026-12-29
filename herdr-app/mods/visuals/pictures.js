// The Pictures tab and the large view. All kinds of visuals have the same frame:
// a preview, arrows, a caption, thumbnails and files. Only `drawing` knows what
// is in the frame.
import { div, image } from "gpui-kit";
import { Button, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, notify, props, settings, window as app } from "herdr";
import { Ask, answerer, running } from "./ask.js";
import { describe, diagram, screensOf } from "./diagram.js";
import { isLive, pageJobs, start, watchJobs } from "./jobs.js";
import { Lines } from "../../shared/lines.js";
import { errorMessage } from "../../shared/open.js";
import { actionButton, fileRow, files } from "../../shared/parts.js";
import { DRAFT, VISUALS_PROMPT } from "../../shared/prompts.js";
import { sendBlock, sendPrompt } from "../../shared/send.js";
import { confirmSession } from "../../shared/session.js";
import { hasPage, openPage } from "./page.js";
import { aboutOf, filesOf, otherOf, titleOf } from "./sets.js";
import { stepOf } from "./steps.js";
import { Frames, iconButton, link, note, openLarge, segments } from "./ui.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Counted } from "../../shared/parts.js" */
/** @import { Frame, Room } from "./diagram.js" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Go } from "./main.js" */
/** @import { Model, Page, Visual } from "./sets.js" */
/** @typedef {"panel" | "large" | "thumb"} Size */

const PREVIEW = 228;
const THUMB = { width: 104, height: 66 }; // three fit beside each other in the panel
const THUMB_ROOM = { width: THUMB.width - 2, height: THUMB.height - 2 }; // in its border
const THUMBS = 24; // a branch can have many sets, so more come after a click
const FILES = 100;
const PARTS = 4; // steps of the up and down keys in each height of the pane of a page
const CLEAR = "#00000000"; // a border that only keeps its place
const AGE_ROOM = 430; // the least room, in px, for the age of a page beside its controls
const ANSWERS = { panel: 220, large: 260 }; // the most height of the answers, in a window that has the space
// The default browser. `open` without it starts what macOS chooses for a file, and each program of this user can write in the folder of a set.
const BROWSER = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js';
/** @param {string} file */
async function openInBrowser(file) {
  const { stdout } = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", BROWSER]);
  const { code, stderr } = await exec("open", ["-a", stdout.trim() || "Safari", file]);
  if (code !== 0) throw Error(stderr.trim() || "The browser did not open.");
}
/** @param {"panel" | "large"} size */
const answersHeight = (size) => Math.min(ANSWERS[size], Math.floor(window.viewport_size().height / (Number(settings().zoom) || 1) / 4));

/** The pages that the user can ask for. The helper has the instructions of each. */
const PAGES = [
  { id: "summary", name: "Summary", what: "a page with the result, the checks and the open points of this session" },
  { id: "flow", name: "User flow", what: "a page with the steps of the user flow that this session made or changed" },
  { id: "system", name: "How it works", what: "a page with the parts that this session changed and how they work together" },
];

/** The visual that the large view showed last. The panel goes on from there. */
let left = "";

/** The view of a page for a width and the theme, or null if its file is gone: the next larger one, so that it is never enlarged. @param {Page} page @param {number} width */
function viewOf({ views }, width) {
  const look = settings().dark === false ? "light" : "dark", fit = views.filter((view) => view.look === look && view.image).sort((a, b) => a.width - b.width);
  return fit.find((view) => view.width / 2 >= width) ?? fit.at(-1) ?? null;
}

/** The size of a page in this room. It is never enlarged, and only its height can exceed the room. @param {Page} page @param {Room} room */
function pageSize(page, room) {
  const view = viewOf(page, room.width);
  if (!view) return null;
  const width = Math.min(room.width, Math.round(view.width / 2));
  return { image: view.image, width, height: Math.round(width * view.height / view.width) };
}

/** The height of the frame in the panel. A page and a picture get only the space that they fill, and a page that has its own pane only shows its top. @param {Visual} visual @param {Room | null} room */
function frameHeight(visual, room) {
  const edge = 4; // the border and the space for it
  if (room && visual.kind === "page") {
    const { height } = pageSize(visual, room) ?? { height: PREVIEW };
    return (hasPage() ? Math.min(PREVIEW, height) : height) + edge;
  }
  if (room && visual.kind === "picture" && visual.thumb) return Math.min(PREVIEW, Math.ceil(visual.height * Math.min(1, room.width / visual.width)) + edge);
  return PREVIEW;
}

/** What the frame shows. A picture keeps its shape and is never enlarged. @param {Visual} visual @param {Size} size @param {Room | null} room null before the first layout @param {Frame} frame @param {Record<string, Color>} t */
export function drawing(visual, size, room, frame, t) {
  /** @param {string} text */
  const words = (text) => note(text, t).p(size === "thumb" ? 6 : 16).when(size === "thumb", (el) => el.text_size(11).line_height("13px"));
  if (visual.kind === "page") {
    const page = room && pageSize(visual, room);
    if (!room) return div();
    if (!page) return words(size === "thumb" ? "No file" : "The files of this page are missing.");
    const drawn = image(`data/session-visuals/${visual.set}/${page.image}`).flex_none().w(page.width).h(page.height);
    return size === "thumb" ? v_flex().size_full().overflow_hidden().child(drawn) : drawn; // a thumbnail shows the top
  }
  if (visual.kind !== "picture") return room ? diagram(visual, size, room, frame, t) : div();
  const file = size === "large" ? visual.image : visual.thumb;
  if (!file) return words(size === "thumb" ? "No file" : "The file of this picture is missing.");
  return image(`data/session-visuals/${visual.set}/${file}`).size_full().max_w(visual.width).max_h(visual.height);
}

/** What a screen reader says of a visual. @param {Visual} visual */
const inWords = (visual) => `${visual.caption}. ${titleOf(visual)}${visual.kind === "picture" ? "" : `. ${visual.kind === "page" ? visual.text : describe(visual)}`}`;

export class Pictures {
  /** @param {Go} go @param {boolean} large @param {(cx: Context) => void} back gives the keyboard to the panel @param {boolean} [isPane] whether it shows only pages, in their own pane */
  constructor(go, large, back, isPane = false) {
    this.ask = new Ask(back);
    /** The pages that run now, to show each one when it is done. @type {Set<string>} */
    this.making = new Set();
    this.go = go;
    this.isLarge = large;
    this.isPane = isPane;
    /** The page that the pane drew last. */
    this.drawnKey = "";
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
    this.screen = 0;
    this.frames = new Frames();
    /** Whether the last page was not made because the terminal has another session. */
    this.moved = false;
    /** Whether a click on a page waits for the check of the session, so that a second click starts no other run. */
    this.confirming = false;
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
    this.ask.release();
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

  onlyPages() {
    return this.visuals.every(({ kind }) => kind === "page");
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

  /** A page in the panel, if there are only pages. Their thumbnails would all be the same small text. @param {Visual} visual @param {number} i @param {Record<string, Color>} t */
  tag(visual, i, t) {
    const on = i === this.index();
    return Button.new(`visual-${visual.key}`).selected(on).h(22).px(7).flex().flex_none().items_center().max_w(180).rounded(5).border_1().border_color(on ? t.accent : t.border).cursor_pointer()
      .text_size(12).text_color(on ? t.foreground : t.muted).tooltip(`${titleOf(visual)}\n${visual.caption}`).accessibility_label(`${titleOf(visual)}. ${visual.caption}. ${i + 1} of ${this.visuals.length}`)
      .hover((s) => s.text_color(t.foreground)).focus((s) => s.border_color(t.foreground)).on_click((_e, cx) => this.turnTo(i, cx)).child(div().min_w(0).truncate().child(visual.label));
  }

  /** The thumbnails, always with the shown one. @param {Record<string, Color>} t */
  shownThumbs(t) {
    const count = Math.max(this.thumbs, this.index() + 1), small = !this.isLarge && this.onlyPages();
    return this.visuals.slice(0, count).map((visual, i) => small ? this.tag(visual, i, t) : this.thumb(visual, i, t));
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

  /** The row that makes a page of the session, with what runs now or failed last. @param {Model} model @param {Record<string, Color>} t @param {Context} cx */
  maker(model, t, cx) {
    const { shown: { work, target }, look } = model;
    // `look` has a reason if the session cannot be read.
    if (work?.status !== "ok" || !look.make && !look.visuals.length) return [];
    watchJobs(cx);
    const jobs = pageJobs(work.session), live = jobs.filter(isLive), last = jobs.at(-1), name = answerer(work.session);
    if (!name) return [];
    for (const { id, state, set } of jobs) {
      if (state === "done" && this.making.delete(id)) this.at = `${set}/1`;
    }
    for (const { id } of live) this.making.add(id);
    const elsewhere = (app()?.platform ?? "macos") !== "macos"; // WebKit of macOS draws a page
    const busy = elsewhere || live.length > 0 || this.confirming;
    return [v_flex().id("visuals-maker").flex_none().px(14).pt(10).gap(4)
      .child(h_flex().flex_wrap().gap_x(6).gap_y(4).items_center().child(div().text_color(t.muted).child("Make a page"))
        .children(PAGES.map(({ id, name: title, what }) => {
          const about = elsewhere ? "Pages need macOS." : busy ? "Wait for the page, or stop it." : `${name} reads the transcript and makes ${what}. It uses your quota. The session gets no prompt.`;
          return Button.new(`visuals-page-${id}`).disabled(busy).flex().flex_none().items_center().h(24).px(8).rounded(6).border_1().border_color(t.border).bg(t.raised).text_size(12).text_color(busy ? t.dim : t.foreground)
            .tooltip(about).accessibility_label(`Make a page: ${title}. ${about}`).focus((s) => s.border_color(t.foreground))
            .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.make(id, title, model, cx))).child(title);
        })))
      .children(live.map(({ id, prompt }) => running(id, `${name} is making “${prompt}”. This can take some minutes.`, t).text_size(12)))
      .when(last?.state === "failed", (el) => el.child(div().id("visuals-page-error").role("alert").text_size(12).line_height("17px").text_color(t.ansi1).child(`“${last.prompt}” was not made. ${last.error}`)))
      .when(this.moved && target !== null, (el) => el.child(note("The terminal has another session now, so nothing was made.", t).role("alert")))];
  }

  /** @param {string} page @param {string} prompt @param {Model} model @param {Context} cx */
  make(page, prompt, { shown }, cx) {
    const { work, tree, target } = shown;
    if (work?.status !== "ok" || this.confirming) return;
    const { profile, id } = work.session;
    this.moved = false;
    this.confirming = true;
    if (!this.isPane) openPage("", "session"); // it shows the run, and then the page
    cx.notify();
    cx.spawn(async (cx) => {
      // /clear and /resume can change the session with no sign.
      this.moved = !await confirmSession(shown).catch(() => false);
      this.confirming = false;
      if (this.moved) cx.notify();
      else start({ kind: "page", page, prompt, session: { profile, id }, cwd: tree?.root ?? target.live.cwd }, cx);
    });
  }

  /** @param {Page} page */
  browserLink({ set, page }, /** @type {Record<string, Color>} */ t) {
    return page ? [link("visuals-browser", "Browser", "Open the HTML file of this page in your browser", t).on_click(() => { openInBrowser(`${appHome()}/data/session-visuals/${set}/${page}`).catch((e) => notify({ level: "error", title: "Cannot open the page", body: errorMessage(e) })); })] : [];
  }

  /** @param {Model} model @param {Record<string, Color>} t @returns {Line} */
  frame(model, t) {
    const { shown, scope } = model;
    const visual = this.visuals[this.index()], more = this.visuals.length - Math.max(this.thumbs, this.index() + 1);
    const page = visual.kind === "page" ? visual : null, step = stepOf(visual, model);
    const open = () => page ? openPage(visual.key, scope) : openLarge("pictures", visual.key, scope), opens = page ? "Open in a pane" : "Open large";
    const age = aboutOf(visual, shown.work, Date.now()), about = () => div().id("visuals-about").text_color(t.muted).child(age).when(Boolean(page), (el) => el.text_size(12).line_height("17px"));
    const beside = page && (this.visuals.length < 2 || this.room?.width >= AGE_ROOM); // never cut: it says if the page is old
    /** @param {string} chosen */
    const preview = (chosen) => Button.new("visuals-preview").flex().items_center().justify_center().w_full().h(frameHeight(visual, this.room)).p(1).rounded(8).overflow_hidden().bg(t.canvas).cursor_pointer()
      .border_1().border_color(chosen === "visual" ? t.accent : t.border).hover((s) => s.border_color(t.input)).focus((s) => s.border_color(t.accent))
      .accessibility_label(`${inWords(visual)}. ${this.position()}. ${opens}`).on_click(open)
      .child(h_flex().id("visuals-view").size_full().justify_center().map((el) => page ? el.items_start() : el.items_center()).on_size_change((size, cx) => this.measure(size, cx)).child(drawing(visual, "panel", this.room, this.frames.time, t)));
    /** @param {string} chosen */
    const controls = (chosen) => h_flex().gap(6).items_center().children(page && this.visuals.length < 2 ? [] : [this.stepButton(-1, page ? 22 : 28, t), this.stepButton(1, page ? 22 : 28, t),
      div().id("visuals-position").role("status").flex_none().pl(4).child(this.position())])
      .child(beside ? about().flex_1().min_w(0) : div().flex_1())
      .children(this.stepLink(model, chosen, t)).children(page ? this.browserLink(page, t) : [])
      .child(link("visuals-open", page ? "Open" : opens, `${opens}${page ? " beside the terminal" : ""} (Enter)`, t).on_click(open));
    const words = () => v_flex().gap(2).line_height("18px").child(div().id("visuals-caption").font_medium().child(visual.caption)).child(about());
    const thumbs = () => page && this.visuals.length < 2 ? [] : [
      h_flex().id("visuals-thumbs").flex_wrap().items_start().gap_y(this.onlyPages() ? 4 : 8).when(this.onlyPages(), (el) => el.gap_x(4)).children(this.shownThumbs(t)),
      ...more > 0 ? [h_flex().child(link("visuals-more", `Show ${Math.min(more, THUMBS)} more`, "Show more thumbnails", t)
        .on_click((_e, cx) => { this.thumbs = Math.max(this.thumbs, this.index() + 1) + THUMBS; cx.notify(); }))] : [],
    ];
    return { stops: [{ id: "visual", press: open }, ...step ? [{ id: "step", press: (/** @type {Context} */ cx) => this.go("map", step, cx) }] : []], draw: (chosen) => v_flex().flex_none().px(14).pt(page ? 6 : 12).gap(page ? 6 : 12)
      // A page can be higher than the panel, so what belongs to it is above it. The page itself has its caption.
      .children(page ? [controls(chosen), ...thumbs(), ...beside ? [] : [about()], preview(chosen)] : [preview(chosen), controls(chosen), words(), ...thumbs()]) };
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
    const action = { button: "Make visuals", about: `Asks the session to save pictures, pages, diagrams and claims. ${DRAFT}`, block: sendBlock(shown.target.terminal), primary: true };
    /** @param {Context} cx */
    const press = (cx) => sendPrompt(shown, VISUALS_PROMPT, cx);
    items.push({ stops: [{ id: "make", press }], draw: (chosen) => v_flex().flex_none().px(14).pt(10).gap(8).items_start()
      .child(actionButton("visuals-make", action, chosen === "make", t).on_click((_e, cx) => press(cx))).child(note(action.block || action.about, t)) });
    return items;
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {boolean} focused @param {Context} cx */
  panel(model, t, focused, cx) {
    this.frames.start();
    const maker = this.maker(model, t, cx);
    const { shown, look, scope } = model, visual = (this.visuals = look.visuals)[this.index()];
    return this.frames.finish(v_flex().flex_1().min_h(0).children(maker).child(this.lines.draw("visuals-pictures", [
      ...visual ? [this.frame(model, t)] : this.empty(model, t),
      ...look.notes.map((text) => ({ draw: () => note(text, t).px(14).pt(12) })),
      ...visual ? this.files("visual-file", "Files in this visual", filesOf(visual, shown.tree), t) : [],
      ...this.files("other-file", scope === "pr" ? "Changed by this session, in no visual" : "Not in any visual", look.rest, t),
    ], focused, cx)).children(visual?.kind === "page" && hasPage() ? [] : this.askField(visual, "panel", t, cx)));
  }

  /** @param {Visual | undefined} visual @param {"panel" | "large"} size @param {Record<string, Color>} t @param {Context} cx */
  askField(visual, size, t, cx) {
    return visual && !checking() && answerer(visual.owner.session) ? [this.ask.draw(visual, answersHeight(size), t, cx)] : [];
  }

  // ---- In its own pane -----------------------------------------------------

  /** @param {string} key @param {Context} cx */
  paneKey(key, cx) {
    const by = { up: -1, down: 1, pageup: -PARTS, pagedown: PARTS }[key];
    if (by === undefined) return this.stepped(key, cx);
    const tops = this.stops(), now = this.stage.offset().y;
    if (!tops.length) return true;
    const at = tops.reduce((best, top, i) => Math.abs(top - now) < Math.abs(tops[best] - now) ? i : best, 0);
    this.stage.scroll_to_item(Math.max(0, Math.min(tops.length - 1, at + by)) + 1); // after the page itself
    return true;
  }

  /** The places that the keys scroll to, some for each height of the pane. */
  stops() {
    const visual = this.visuals[this.index()];
    if (visual?.kind !== "page" || !this.room || this.room.height < 1) return [];
    const { height } = this.room, last = Math.max(0, (pageSize(visual, this.room)?.height ?? 0) - height), step = height / PARTS;
    return Array.from({ length: Math.ceil(last / step) + 1 }, (_, i) => Math.min(i * step, last));
  }

  /** Only pages, each one whole. @param {Model} model @param {Record<string, Color>} t @param {Context} cx */
  pane(model, t, cx) {
    const { shown, look } = model, maker = this.maker(model, t, cx);
    const visual = (this.visuals = look.visuals.filter(({ kind }) => kind === "page"))[this.index()];
    const root = v_flex().size_full().min_h(0).children(maker), making = shown.work?.status === "ok" && pageJobs(shown.work.session).some(isLive);
    if (visual?.kind !== "page") return making ? root : root.child(note(look.visuals.length || look.make ? "This session has no page yet. Make one above." : look.why, t).id("visuals-none").px(14).pt(12));
    this.frames.start();
    if (this.drawnKey !== visual.key) {
      if (this.drawnKey) cx.timer.after(0, () => { if (this.stops().length) this.stage.scroll_to_item(1); }); // a new page starts at its top
      this.drawnKey = visual.key;
    }
    return this.frames.finish(root
      .child(h_flex().flex_none().px(14).py(6).gap(8).items_start().border_b_1().border_color(t.border)
        .child(h_flex().flex_1().min_w(0).min_h(20).flex_wrap().gap_x(8).gap_y(4).items_center()
          .children(this.visuals.length > 1 ? [h_flex().id("visuals-thumbs").flex_wrap().gap(4).children(this.shownThumbs(t))] : [])
          .child(div().id("visuals-about").text_size(12).line_height("17px").text_color(t.muted).child(aboutOf(visual, shown.work, Date.now()))))
        .children(this.browserLink(visual, t)))
      // With its own edge, the text of the page starts below the text above it.
      .child(h_flex().flex_1().min_h(0).w_full().px(4).child(h_flex().id("visuals-stage").role("image").accessibility_label(inWords(visual)).size_full().min_w(0).relative().items_start().justify_center()
        .on_size_change((size, cx) => this.measure(size, cx)).overflow_y_scrollbar().track_scroll(this.stage).child(drawing(visual, "large", this.room, this.frames.time, t))
        .children(this.stops().map((top) => div().absolute().left(0).top(top).w(1).h(this.room.height)))))
      .children(this.askField(visual, "large", t, cx)));
  }

  // ---- In the large view ---------------------------------------------------

  /** @param {string} key @param {Context} cx */
  largeKey(key, cx) {
    if (key === "pageup" || key === "pagedown") this.turn(this.screen + (key === "pageup" ? -1 : 1), cx);
    else if (key === "up" || key === "down") this.swap(cx);
    else return this.stepped(key, cx);
    return true;
  }

  /** To a screen of a page or a diagram that is too high for the window. @param {number} to @param {Context} cx */
  turn(to, cx) {
    this.screen = Math.max(0, Math.min(this.screens().length - 1, to));
    this.stage.scroll_to_item(this.screen + 1); // after the visual itself
    cx.notify();
  }

  /** Where each of them starts. */
  screens() {
    const visual = this.visuals[this.index()];
    if (!visual || visual.kind === "picture" || !this.room) return [];
    if (visual.kind !== "page") return screensOf(visual, this.room);
    if (this.room.height < 1) return [];
    const { height } = this.room, whole = pageSize(visual, this.room)?.height ?? 0;
    return Array.from({ length: Math.ceil(whole / height) }, (_, i) => Math.max(0, Math.min(i * height, whole - height)));
  }

  /** Between before and after. @param {Context} cx */
  swap(cx) {
    const other = otherOf(this.visuals, this.visuals[this.index()]);
    if (other) this.turnTo(this.visuals.indexOf(other), cx);
  }

  leave() {
    left = this.at;
  }

  /** @param {Model} model @param {Record<string, Color>} t @param {Context} cx */
  large(model, t, cx) {
    const { shown, look } = model;
    this.frames.start();
    const visual = (this.visuals = look.visuals)[this.index()];
    const close = iconButton("visuals-close", "x", "Close (Esc)", 28, t).on_click(() => closeOverlay(props().overlay));
    const header = h_flex().flex_none().min_h(56).pl(18).pr(12).py(8).gap(12).items_center();
    if (!visual) return v_flex().size_full().child(header.child(div().flex_1().child(look.why)).child(close));
    const content = drawing(visual, "large", this.room, this.frames.time, t); // before the screens, which come from its layout
    const none = otherOf(look.visuals, visual) ? "" : `No ${visual.when === "after" ? "before" : "after"} of “${visual.label}”`;
    /** @param {Visual["when"]} id @param {string} name */
    const side = (id, name) => ({ id, name, tip: `${name} the change (Up or Down)`, off: id === visual.when ? "" : none });
    return this.frames.finish(v_flex().size_full().min_h(0)
      .child(header
        .child(h_flex().flex_1().min_w(0).flex_wrap().gap_x(12).line_height("18px")
          .child(div().id("visuals-caption").max_w_full().text_size(14).font_medium().child(visual.caption))
          .child(div().id("visuals-about").text_color(t.muted).child(aboutOf(visual, shown.work, Date.now()))))
        .child(segments("visuals-when", [side("after", "After"), side("before", "Before")], visual.when, (id, cx) => { if (id !== visual.when) this.swap(cx); }, t))
        .children(this.stepLink(model, "", t)).children(visual.kind === "page" ? this.browserLink(visual, t) : [])
        .child(div().id("visuals-position").role("status").flex_none().child(this.position()))
        .child(close))
      .child(h_flex().flex_1().min_h(0).p(24).gap(24).items_center().bg(t.canvas)
        .child(this.stepButton(-1, 40, t))
        .child(h_flex().id("visuals-stage").role("image").accessibility_label(inWords(visual)).flex_1().min_w(0).h_full()
          .on_size_change((size, cx) => this.measure(size, cx)).child(content)
          // A diagram fills the room, and scrolls if it needs more.
          .map((el) => visual.kind === "picture" ? el.items_center().justify_center() : el.relative().items_start().when(visual.kind === "page", (el) => el.justify_center()).overflow_y_scrollbar().track_scroll(this.stage)
            .children(this.screens().map((top) => div().absolute().left(0).top(top).w(1).h(this.room.height)))))
        .child(this.stepButton(1, 40, t)))
      .child(h_flex().id("visuals-thumbs").flex_none().items_start().px(18).py(14).gap(6).overflow_x_scroll().track_scroll(this.scroll)
        // The spaces center a short row, and a long one still scrolls to its start.
        .child(div().flex_1()).children(this.shownThumbs(t)).child(div().flex_1()))
      .children(this.askField(visual, "large", t, cx)));
  }
}
