// The Artifacts pane: a document that the agent wrote for the user, at the right of its session. It goes
// on with the look of the terminal, and it follows the session that the user used last in the tab.
// store.js has the saved documents, and drawing.js what the pane shows of one.
import { View, div, image } from "gpui-kit";
import { Button, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, notify, openOverlay, props, run, settings, theme, window as app } from "herdr";
import { artifactPane } from "../../shared/artifact-pane.js";
import { ARTIFACTS, restoreTerminal, shownTerminal } from "../../shared/last-terminal.js";
import { errorMessage } from "../../shared/open.js";
import { spacesIcon } from "../../shared/paths.js";
import { MENU_WIDTH, PopupMenu, menuHeight } from "../../shared/popup-menu.js";
import { SessionData } from "../../shared/session.js";
import { clipOf, draw, fileOf, lookOf, openInBrowser, openSpot } from "./drawing.js";
import { SavedArtifacts, artifactsOf } from "./store.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Drawing, Spot } from "./drawing.js" */
/** @import { Artifact } from "./store.js" */

const SETTLE = 150; // ms until a new width stays, so that a drag draws once
const LINE = 40; // the px of one step of the up and down keys
const NARROW = 40; // px, below which there is nothing to read
const CLEAR = "#00000000";

// The page is a picture, so its text needs another way out.
const MENU = [[
  { label: "Copy the text", icon: spacesIcon("copy"), run: () => run(`${ARTIFACTS}.copy`) },
  { label: "Open in the browser", icon: "file-text", run: () => run(`${ARTIFACTS}.browser`) },
]];

const paneShown = () => app()?.visible !== false && Boolean(artifactPane());

/** The session data for the pane, which is no panel of the layout. */
class PaneSession extends SessionData {
  /** @override */
  shown() {
    return paneShown();
  }
}

/** The same for each save of one document. @param {Artifact} artifact */
const keyOf = ({ owner, name }) => `${owner.id} ${name}`;

/** @param {string} title @param {unknown} error */
const failed = (title, error) => notify({ level: "error", title, body: errorMessage(error) });

export default class ArtifactsPane extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    if (props()?.menu) {
      this.menu = new PopupMenu(cx, () => MENU);
      return;
    }
    /** For each session, the document that the user chose, or "" for the newest one. @type {Map<string, { newest: string, name: string }>} */
    this.choices = new Map();
    /** @type {Artifact[]} */
    this.artifacts = [];
    /** The room of the page, in px of this mod. @type {{ width: number, height: number }} */
    this.room = { width: 0, height: 0 };
    /** The last drawing. It stays until the next one is there. Read it with shown(). @type {{ artifact: Artifact, drawing: Drawing } | null} */
    this.page = null;
    /** Where the user left each document, and the one that shows. @type {Map<string, number>} */
    this.places = new Map();
    /** @type {string} */
    this.open = "";
    /** Whether the page was out of sight. A save can have removed its pictures since. */
    this.away = false;
    /** The drawing that the pane asked for last, and what went wrong with it. @type {{ key: string, id: string, error: string }} */
    this.asked = { key: "", id: "", error: "" };
    /** The video that plays, or that waits for its clip. @type {{ id: string, video: string, clip: string } | null} */
    this.playing = null;
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.session = new PaneSession("artifacts", { tree: false });
    this.saved = new SavedArtifacts(paneShown);
    if (checking()) return;
    const pane = artifactPane(), { terminal } = props() ?? {};
    if (pane && terminal) restoreTerminal(pane.tab, terminal);
    this.session.follow(cx);
    if (pane?.focused ?? true) this.handle.focus(); // one from before a restart leaves the keyboard where it is
    cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  close() {
    if (this.menu) this.menu.handle.release();
    else {
      this.scroll.release();
      this.handle.release();
    }
  }

  /** The document to show. A newer save shows at once. */
  chosen() {
    const [newest] = this.artifacts;
    if (!newest) return null;
    if (this.choices.get(newest.owner.id)?.newest !== newest.id) this.choices.set(newest.owner.id, { newest: newest.id, name: "" });
    const chosen = this.choices.get(newest.owner.id).name;
    return this.artifacts.find(({ name }) => name === chosen) ?? newest;
  }

  /** The drawing to show, and never one of another session. A tab or a session that comes back is unknown for a moment. */
  shown() {
    const { page } = this;
    return page && this.artifacts.some((one) => keyOf(one) === keyOf(page.artifact)) ? page : null;
  }

  /** @param {Artifact} artifact @param {Context} cx */
  choose({ owner, name }, cx) {
    this.choices.get(owner.id).name = name;
    cx.notify();
  }

  /** Draw the page if the document, the width or the look is new. @param {Artifact} artifact @param {string} look @param {Context} cx */
  prepare(artifact, look, cx) {
    const { width } = this.room, { id } = artifact, key = JSON.stringify([id, width, look]);
    if (width < NARROW || key === this.asked.key) return;
    const wait = this.asked.id === id ? SETTLE : 0, asked = this.asked = { key, id, error: "" };
    cx.spawn(async (cx) => {
      if (wait) await cx.sleep(wait);
      if (this.asked !== asked) return;
      try {
        const drawing = await draw(id, width, look);
        if (this.asked !== asked) return;
        if (this.playing?.id !== id) this.playing = null;
        this.page = { artifact, drawing };
        this.away = false;
      } catch (e) {
        if (this.asked !== asked) return;
        asked.error = errorMessage(e);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx */
  retry(cx) {
    this.asked = { key: "", id: "", error: "" };
    cx.notify();
  }

  /** @param {string} id @param {Spot} spot @param {Context} cx */
  press(id, spot, cx) {
    if (spot.kind !== "video") {
      openSpot(id, spot).catch((e) => failed(spot.kind === "link" ? "Cannot open the link" : "Cannot open the picture", e));
      return;
    }
    const stop = this.playing?.id === id && this.playing.video === spot.to;
    /** @type {{ id: string, video: string, clip: string } | null} */
    const playing = this.playing = stop ? null : { id, video: spot.to, clip: "" };
    cx.notify();
    if (!playing) return;
    cx.spawn(async (cx) => {
      try {
        const clip = await clipOf(id, spot.to);
        if (this.playing !== playing) return;
        if (clip) playing.clip = clip;
        else {
          this.playing = null;
          await openSpot(id, spot); // too long for the pane
        }
      } catch (e) {
        if (this.playing === playing) this.playing = null;
        failed("Cannot play the video", e);
      }
      cx.notify();
    });
  }

  /** @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "focus") return this.handle.focus(); // also after the menu closes
    const artifact = this.chosen(); // the one that the header names, also if its drawing failed
    if (!artifact || !paneShown()) return;
    const { id, text } = artifact;
    if (command === "copy") cx.write_to_clipboard(text);
    if (command === "browser") openInBrowser(id).catch((e) => failed("Cannot open the page", e));
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key, modifiers }, cx) {
    const tops = this.stops(), page = Math.max(1, Math.floor(this.room.height / LINE) - 1);
    const by = { up: -1, down: 1, pageup: -page, pagedown: page, space: page, home: -tops.length, end: tops.length }[key];
    if (modifiers?.platform && (key === "c" || key === "o")) this.command(key === "c" ? "copy" : "browser", cx);
    else if (key === "escape") {
      const beside = shownTerminal();
      if (beside) run("pane.focus", { pane: beside.pane.pane });
    } else if (key === "left" || key === "right") {
      const at = this.artifacts.indexOf(this.chosen()), next = this.artifacts[at + (key === "left" ? -1 : 1)];
      if (next) this.choose(next, cx);
    } else if (by !== undefined) {
      this.scrollTo(this.scroll.offset().y, by);
    } else return;
    cx.stop_propagation();
  }

  /** Go to the stop nearest to `top`, or some stops from it. @param {number} top @param {number} by */
  scrollTo(top, by = 0) {
    const tops = this.stops(), at = tops.reduce((best, one, i) => Math.abs(one - top) < Math.abs(tops[best] - top) ? i : best, 0);
    if (tops.length) this.scroll.scroll_to_item(Math.max(0, Math.min(tops.length - 1, at + by)) + 1); // after the page itself
  }

  /** A document that comes back is where the user left it. A new save of the shown one changes nothing. @param {Artifact | undefined} artifact */
  keepPlace(artifact) {
    const { open, places } = this, now = artifact ? keyOf(artifact) : "";
    if (now === open) return;
    if (open) places.set(open, this.scroll.offset().y);
    this.open = now;
    if (now) this.scrollTo(places.get(now) ?? 0);
  }

  /** How much larger the pane is than the drawing, until there is a new one. */
  grown() {
    return this.page ? this.room.width / this.page.drawing.width : 1;
  }

  /** The places that the keys scroll to. */
  stops() {
    if (!this.shown() || this.room.height < 1) return [];
    const last = Math.max(0, this.page.drawing.height * this.grown() - this.room.height), count = Math.min(500, Math.ceil(last / LINE));
    return Array.from({ length: count + 1 }, (_, i) => count ? i * last / count : 0);
  }

  /** @param {{ width: number, height: number }} size in px of the window @param {Context} cx */
  measure(size, cx) {
    const zoom = Number(settings().zoom) || 1, width = Math.floor(size.width / zoom), height = Math.floor(size.height / zoom);
    if (width === this.room.width && height === this.room.height) return;
    this.room = { width, height };
    cx.notify();
  }

  /** A click on a link opens it, on a picture opens it in its app, and on a video plays it here. @param {string} id @param {Spot} spot @param {number} i @param {Record<string, Color>} t */
  spot(id, spot, i, t) {
    const by = this.grown(), { kind, label } = spot, video = kind === "video", on = video && this.playing?.id === id && this.playing.video === spot.to, clip = on ? this.playing.clip : "";
    const about = kind === "link" ? spot.to : !video ? "Open the picture" : clip ? "Stop" : on ? "Preparing the video…" : "Play here without sound";
    return div().absolute().left(spot.x * by).top(spot.y * by).w(spot.width * by).h(spot.height * by)
      .child(Button.new(`artifact-spot-${i}`).relative().size_full().flex().items_center().justify_center().cursor_pointer().border_1().border_color(CLEAR).focus((s) => s.border_color(t.accent))
        .tooltip(about).accessibility_label(`${label}. ${about}`).on_click((_e, cx) => this.press(id, spot, cx))
        // Only with an ID does Herdr play an animated picture.
        .when(Boolean(clip), (el) => el.child(image(fileOf(id, clip)).id(`artifact-clip-${i}`).size_full()))
        .when(video && !clip, (el) => el.child(div().px(10).py(5).rounded(4).bg(t.background).text_color(t.foreground).child(on ? "Preparing the video…" : "▶"))))
      .when(Boolean(clip), (el) => el.child(Button.new(`artifact-open-${i}`).absolute().right(6).bottom(6).px(8).py(3).rounded(4).cursor_pointer().bg(t.background).text_color(t.foreground).text_size(12)
        .border_1().border_color(t.border).hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).tooltip("Open the video in its app").accessibility_label(`Open with sound: ${label}`)
        .on_click((_e, cx) => { this.playing = null; cx.notify(); openSpot(id, spot).catch((e) => failed("Cannot open the video", e)); }).child("Open with sound")));
  }

  /** @param {{ artifact: Artifact, drawing: Drawing }} page @param {Record<string, Color>} t */
  drawn({ artifact: { id, title, text }, drawing: { tiles, height, spots } }, t) {
    const by = this.grown(), { width } = this.room;
    return div().id("artifact").role("document").accessibility_label(`${title}. ${text}`).relative().flex_none().w(width).h(height * by)
      .children(tiles.map((tile) => image(fileOf(id, tile.image)).w(width).h(tile.height * by))).children(spots.map((spot, i) => this.spot(id, spot, i, t)));
  }

  /** The other documents of the session. @param {Artifact} shown @param {Record<string, Color>} t */
  others(shown, t) {
    return h_flex().id("artifact-others").flex_none().flex_wrap().max_h(76).overflow_y_scroll().px(12).py(5).gap_x(12).gap_y(2).border_t_1().border_color(t.border).text_size(12).text_color(t.muted)
      .child("Also in this session")
      .children(this.artifacts.filter((one) => one !== shown).map((one) => Button.new(`artifact-${one.name}`).flex_none().max_w(320).truncate().cursor_pointer().text_color(t.accent)
        .tooltip(one.title).accessibility_label(`Show ${one.title}`).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.choose(one, cx)).child(one.title)));
  }

  /** @param {string} text @param {Record<string, Color>} t */
  note(text, t) {
    return div().id("artifact-note").role("status").p(14).line_height("19px").text_color(t.muted).child(text);
  }

  /** The header of the pane has the title of the document. @param {string} title @param {Context} cx */
  rename(title, cx) {
    if (artifactPane()?.name === title) return;
    cx.timer.after(0, () => {
      const pane = artifactPane();
      if (pane && pane.name !== title) run("pane.rename", { pane: pane.pane, name: title });
    });
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    const t = /** @type {Record<string, Color>} */ (theme()), mac = (app()?.platform ?? "macos") === "macos"; // WebKit draws the page
    const found = checking() ? { artifacts: [], why: "" } : mac ? artifactsOf(this.saved.now(cx), this.session.now(cx)) : { artifacts: [], why: "Artifacts need macOS, which draws them." };
    this.artifacts = found.artifacts;
    const artifact = this.chosen();
    if (this.away && this.shown()) this.asked.key = ""; // makes a drawing only if it is gone
    this.away = Boolean(this.page) && !this.shown();
    if (artifact) this.prepare(artifact, lookOf(t), cx);
    if (!checking()) this.rename(artifact?.title ?? "Artifacts", cx);
    const page = this.shown(), { error } = this.asked;
    this.keepPlace(page?.artifact);
    return v_flex().id("artifacts").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .accessibility_label("Artifacts").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .when(Boolean(artifact && error), (el) => el.child(v_flex().flex_none().p(14).gap(6).items_start()
        .child(div().id("artifact-error").role("alert").line_height("19px").child(error))
        .child(Button.new("artifact-retry").cursor_pointer().text_color(t.accent).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.retry(cx)).child("Try again"))))
      .child(div().id("artifact-room").flex_1().min_h(0).w_full().relative().on_size_change((size, cx) => this.measure(size, cx)).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_mouse_down("right", () => { if (artifact) openOverlay({ mod: ARTIFACTS, kind: "popup", width: MENU_WIDTH, height: menuHeight(MENU), props: { menu: true } }); })
        .map((el) => page ? el.child(this.drawn(page, t)).children(this.stops().map((top) => div().absolute().left(0).top(top).w(1).h(this.room.height)))
          : error && artifact ? el : el.child(this.note(artifact ? "Drawing the page…" : found.why, t))))
      .when(this.artifacts.length > 1, (el) => el.child(this.others(artifact, t)));
  }
}
