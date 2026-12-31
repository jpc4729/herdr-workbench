// The Artifacts pane: a document that the agent wrote for the user, at the right of its session. It goes
// on with the look of the terminal, and it follows the session that the user used last in the tab.
// store.js has the saved documents, and drawing.js what the pane shows of one.
import { View, div, image } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, notify, openOverlay, props, run, settings, theme, window as app } from "herdr";
import { preview } from "../../shared/storage/previews.js";
import { remember } from "../../shared/storage/saved-sets.js";
import { errorMessage } from "../../shared/errors.js";
import { NO_ARTIFACT, artifactPane } from "../../shared/window/layout/artifact-pane.js";
import { copyText } from "../../shared/window/copy.js";
import { ARTIFACTS, restoreTerminal, shownTerminal } from "../../shared/sessions/live/last-terminal.js";
import { SessionData } from "../../shared/sessions/session.js";
import { shownTarget, targetKey } from "../../shared/sessions/live/target.js";
import { linkButton } from "../../shared/ui/controls/button.js";
import { ICON } from "../../shared/ui/icon.js";
import { PAD, SMALL, TEXT } from "../../shared/ui/look.js";
import { PopupMenu, menuSize } from "../../shared/ui/layout/menu.js";
import { stateNote, tryAgain } from "../../shared/ui/layout/state.js";
import { clipOf, draw, fileOf, lookOf, openInBrowser, openSpot } from "./drawing.js";
import { SavedArtifacts, artifactsOf } from "./store.js";
import { spotButton } from "./spot.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Group } from "../../shared/ui/layout/menu.js" */
/** @import { Drawing, Spot } from "./drawing.js" */
/** @import { Artifact } from "./store.js" */
/** @typedef {{ artifact: Artifact, drawing: Drawing, target: string }} Page */

const SETTLE = 150; // ms until a new width stays, so that a drag draws once
const LINE = 40; // the px of one step of the up and down keys
const NARROW = 40; // px, below which there is nothing to read

const key = (/** @type {string} */ name) => (app()?.platform ?? "macos") === "macos" ? `⌘${name}` : `Ctrl+${name}`;
/** The page is a picture, so its text needs another way out. @param {boolean} several whether the session has more documents @returns {Group[]} */
const menuOf = (several) => [
  [
    { label: "Copy the text", icon: ICON.copy, hint: key("C"), run: () => run(`${ARTIFACTS}.copy`) },
    { label: "Open in the browser", icon: ICON.outside, hint: key("O"), run: () => run(`${ARTIFACTS}.browser`) },
  ],
  ...several ? [[
    { label: "Previous artifact", icon: "chevron-left", hint: "←", run: () => run(`${ARTIFACTS}.previous`) },
    { label: "Next artifact", icon: "chevron-right", hint: "→", run: () => run(`${ARTIFACTS}.next`) },
  ]] : [],
];

/** The session data for the pane, which is no panel of the layout. */
class PaneSession extends SessionData {
  /** @param {() => boolean} visible */
  constructor(visible) {
    super("artifacts", { tree: false });
    this.visible = visible;
  }

  /** @override */
  shown() {
    return this.visible();
  }
}

/** @param {import("../../shared/storage/saved-sets.js").Owner} owner */
const sessionKey = ({ tool, profile, id }) => JSON.stringify([tool, profile, id]);

/** The same for each save of one document. @param {Artifact} artifact */
const keyOf = ({ owner, name }) => `${sessionKey(owner)} ${name}`;

/** @param {string} title @param {unknown} error */
const failed = (title, error) => notify({ level: "error", title, body: errorMessage(error) });

export default class ArtifactsPane extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    if (props()?.menu) {
      this.menu = new PopupMenu(cx, () => menuOf(props().several));
      return;
    }
    /** For each session, the document that the user chose, or "" for the newest one. @type {Map<string, { newest: string, name: string }>} */
    this.choices = new Map();
    /** @type {Artifact[]} */
    this.artifacts = [];
    /** The room of the page, in px of this mod. @type {{ width: number, height: number }} */
    this.room = { width: 0, height: 0 };
    this.target = "";
    /** The last drawing. It stays until the next one is there. Read it with shown(). @type {Page | null} */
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
    /** The playing video under the pointer, which then shows how to stop it. */
    this.over = "";
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    const pane = artifactPane(), { terminal } = props() ?? {};
    this.saved = new SavedArtifacts(() => {
      const active = artifactPane();
      return Boolean(active && (!pane || pane.pane === active.pane));
    });
    this.session = new PaneSession(() => this.saved.shown());
    if (checking()) return;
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
      this.saved.close();
      this.playing = null;
      this.scroll.release();
      this.handle.release();
    }
  }

  /** The document to show. A newer save shows at once. */
  chosen() {
    const [newest] = this.artifacts;
    if (!newest) return null;
    const key = sessionKey(newest.owner);
    if (this.choices.get(key)?.newest !== newest.id) remember(this.choices, key, { newest: newest.id, name: "" });
    const chosen = this.choices.get(key).name;
    return this.artifacts.find(({ name }) => name === chosen) ?? newest;
  }

  /** Only the document named by the header can supply visible links and buttons. */
  shown() {
    const { page } = this;
    return page && page.target === this.target && page.artifact.id === this.chosen()?.id ? page : null;
  }

  /** The terminal can change before the next render. @param {string} id @param {string} target */
  current(id, target) {
    if (!this.saved.shown() || this.target !== target || this.chosen()?.id !== id) return false;
    const now = shownTarget();
    return now && targetKey(now) === target;
  }

  /** @param {Artifact} artifact @param {Context} cx */
  choose({ owner, name }, cx) {
    remember(this.choices, sessionKey(owner), { newest: this.artifacts[0].id, name });
    cx.notify();
  }

  /** Draw the page if the document, the width or the look is new. @param {Artifact} artifact @param {string} look @param {Context} cx */
  prepare(artifact, look, cx) {
    const { target } = this, { width } = this.room, { id } = artifact, key = JSON.stringify([target, id, width, look]);
    if (width < NARROW || key === this.asked.key) return;
    const wait = this.asked.id === id ? SETTLE : 0, asked = this.asked = { key, id, error: "" };
    const current = () => {
      if (this.asked !== asked) return false;
      if (this.room.width === width && this.current(id, target)) return true;
      asked.key = ""; // try again when the document shows
      return false;
    };
    cx.timer.after(wait, cx => cx.spawn(async cx => {
      if (!current()) return;
      try {
        const drawing = await draw(id, width, look);
        if (!current()) return;
        await preview("artifacts", id, drawing.tiles.map(tile => tile.image));
        if (!current()) return;
        this.page = { artifact, drawing, target };
        this.away = false;
      } catch (e) {
        if (!current()) return;
        asked.error = errorMessage(e);
      }
      cx.notify();
    }));
  }

  /** @param {Context} cx */
  retry(cx) {
    this.asked = { key: "", id: "", error: "" };
    cx.notify();
  }

  /** @param {Page} page @param {Spot} spot @param {Context} cx */
  press({ artifact: { id }, target }, spot, cx) {
    if (!this.current(id, target)) return;
    if (spot.kind !== "video") {
      openSpot(id, spot).catch((e) => failed(spot.kind === "link" ? "Cannot open the link" : "Cannot open the picture", e));
      return;
    }
    const stop = this.playing?.id === id && this.playing.video === spot.to;
    /** @type {{ id: string, video: string, clip: string } | null} */
    const playing = this.playing = stop ? null : { id, video: spot.to, clip: "" };
    cx.notify();
    if (!playing) return;
    const current = () => {
      if (this.playing !== playing) return false;
      if (this.current(id, target)) return true;
      this.playing = null;
      return false;
    };
    cx.spawn(async (cx) => {
      try {
        const clip = await clipOf(id, spot.to);
        if (!current()) return;
        if (clip) {
          await preview("artifacts", id, [clip]);
          if (!current()) return;
          playing.clip = clip;
        } else {
          await openSpot(id, spot); // too long for the pane
          if (!current()) return;
          this.playing = null;
        }
      } catch (e) {
        if (!current()) return;
        this.playing = null;
        failed("Cannot play the video", e);
      }
      cx.notify();
    });
  }

  /** @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "focus") return this.handle.focus(); // also after the menu closes
    const artifact = this.chosen(); // the one that the header names, also if its drawing failed
    if (!artifact || !this.current(artifact.id, this.target)) return;
    const { id, text } = artifact;
    if (command === "copy") copyText(cx, "text", text);
    else if (command === "browser") openInBrowser(id).catch((e) => failed("Cannot open the page", e));
    else if (command === "previous" || command === "next") this.step(command === "next" ? 1 : -1, cx);
    else if (command === "menu") this.openMenu();
  }

  openMenu() {
    const several = this.artifacts.length > 1;
    openOverlay({ mod: ARTIFACTS, kind: "popup", ...menuSize(menuOf(several)), props: { menu: true, several } });
  }

  /** @param {number} by @param {Context} cx */
  step(by, cx) {
    const next = this.artifacts[this.artifacts.indexOf(this.chosen()) + by];
    if (next) this.choose(next, cx);
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key, modifiers }, cx) {
    const tops = this.stops(), page = Math.max(1, Math.floor(this.room.height / LINE) - 1);
    const by = { up: -1, down: 1, pageup: -page, pagedown: page, space: page, home: -tops.length, end: tops.length }[key];
    if (modifiers?.platform && (key === "c" || key === "o")) this.command(key === "c" ? "copy" : "browser", cx);
    else if (key === "escape") {
      const beside = shownTerminal();
      if (beside) run("pane.focus", { pane: beside.pane.pane });
    } else if (key === "left" || key === "right") this.step(key === "right" ? 1 : -1, cx);
    else if (by !== undefined) this.scrollTo(this.scroll.offset().y, by);
    else return;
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
    if (open) remember(places, open, this.scroll.offset().y);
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

  /** Leave the pane for the app of the video. @param {Page} page @param {Spot} spot @param {Context} cx */
  openOutside({ artifact: { id }, target }, spot, cx) {
    if (!this.current(id, target)) return;
    this.playing = null;
    cx.notify();
    openSpot(id, spot).catch((e) => failed("Cannot open the video", e));
  }

  /** @param {Page} page @param {Theme} t */
  drawn(page, t) {
    const { artifact: { id, title, text }, drawing: { tiles, height, spots } } = page;
    const by = this.grown(), { width } = this.room, { playing } = this;
    return div().id("artifact").role("document").accessibility_label(`${title}. ${text}`).relative().flex_none().w(width).h(height * by)
      .children(tiles.map((tile) => image(fileOf(id, tile.image)).w(width).h(tile.height * by)))
      .children(spots.map((spot, i) => spotButton({
        id, spot, i, by, on: spot.kind === "video" && playing?.id === id && playing.video === spot.to, clip: playing?.clip ?? "", over: this.over === spot.to,
        press: (cx) => this.press(page, spot, cx), outside: (cx) => this.openOutside(page, spot, cx),
        point: (over, cx) => { this.over = over ? spot.to : ""; cx.notify(); },
      }, t)));
  }

  /** The other documents of the session. @param {Artifact} shown @param {Theme} t */
  others(shown, t) {
    return h_flex().id("artifact-others").flex_none().flex_wrap().max_h(76).overflow_y_scroll().px(PAD).py(4).gap_x(10).items_center().border_t_1().border_color(t.border).text_size(SMALL).text_color(t.muted)
      .child("Also in this session")
      .children(this.artifacts.filter((one) => one !== shown).map((one) =>
        linkButton({ id: `artifact-${one.name}`, text: one.title, about: `Show ${one.title}`, press: (cx) => this.choose(one, cx) }, t).max_w(320).py(3)));
  }

  /** The header of the pane has the title of the document. @param {string} title @param {Context} cx */
  rename(title, cx) {
    if (artifactPane()?.name === title) return;
    cx.timer.after(0, () => {
      const pane = artifactPane();
      if (pane && this.saved.shown() && (this.chosen()?.title ?? NO_ARTIFACT) === title && pane.name !== title) run("pane.rename", { pane: pane.pane, name: title });
    });
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    const t = /** @type {Theme} */ (theme()), mac = (app()?.platform ?? "macos") === "macos"; // WebKit draws the page
    const session = mac && !checking() ? this.session.now(cx) : null;
    const target = session?.target ? targetKey(session.target) : "";
    const found = checking() ? { artifacts: [], why: { title: "" } } : mac ? artifactsOf(this.saved.now(cx), session) : { artifacts: [], why: { title: "Artifacts need macOS", text: "It draws the pages." } };
    this.artifacts = found.artifacts;
    const artifact = this.chosen(), visible = !checking() && this.saved.shown();
    if (!visible || !artifact) this.asked = { key: "", id: "", error: "" };
    if (!visible || this.playing?.id !== artifact?.id || target !== this.target) this.playing = null;
    this.target = target;
    if (this.away && this.shown()) this.asked.key = ""; // makes a drawing only if it is gone
    this.away = Boolean(this.page) && !this.shown();
    if (artifact && visible) this.prepare(artifact, lookOf(t), cx);
    if (visible) this.rename(artifact?.title ?? NO_ARTIFACT, cx);
    const page = visible && this.shown(), { error } = this.asked;
    if (page || !artifact) this.keepPlace(page?.artifact);
    return v_flex().id("artifacts").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Artifacts").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .when(Boolean(artifact && error), (el) => el.child(div().id("artifact-error").flex_none().p(PAD)
        .child(stateNote({ title: "Cannot draw the page", text: error, kind: "failed", action: tryAgain("Draws the page again", (cx) => this.retry(cx), { id: "artifact-retry" }) }, t))))
      .child(div().id("artifact-room").flex_1().min_h(0).w_full().relative().on_size_change((size, cx) => this.measure(size, cx)).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_mouse_down("right", () => { if (artifact) this.openMenu(); })
        .map((el) => page ? el.child(this.drawn(page, t)).children(this.stops().map((top) => div().absolute().left(0).top(top).w(1).h(this.room.height)))
          : error && artifact ? el : el.child(div().id("artifact-note").p(PAD).child(stateNote(artifact ? { title: "Drawing the page…", kind: "loading" } : found.why, t)))))
      .when(this.artifacts.length > 1, (el) => el.child(this.others(artifact, t)));
  }
}
