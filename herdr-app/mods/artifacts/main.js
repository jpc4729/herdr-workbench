// The Artifacts pane: a document that the agent wrote for the user, at the right of its session. It goes
// on with the look of the terminal, and it follows the session that the user used last in the tab.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, openOverlay, props, settings, theme } from "herdr";
import { ARTIFACTS, focusTerminal, restoreTerminal } from "../../shared/window/last-terminal.js";
import { PopupMenu, menuSize } from "../../shared/ui/layout/menu.js";
import { stateNote, tryAgain } from "../../shared/ui/layout/state.js";
import { PAD, TEXT, zoom } from "../../shared/ui/look.js";
import { copyText } from "../../shared/window/copy.js";
import { onMac } from "../../shared/window/platform.js";
import { artifactPane } from "../../shared/window/layout/artifact-pane.js";
import { lookOf } from "./model.js";
import { Documents } from "./state/documents.js";
import { PageDrawing } from "./state/drawing.js";
import { Opened } from "./state/spot.js";
import { PageScroll } from "./state/scroll.js";
import { menuOf } from "./view/menu.js";
import { otherDocuments, pageLines } from "./view/page.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */

export default class ArtifactsPane extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { menu, terminal } = props() ?? {};
    if (menu) {
      this.menu = new PopupMenu(cx, () => menuOf(props().several, onMac()));
      return;
    }
    this.documents = new Documents();
    this.drawing = new PageDrawing(this.documents);
    this.opened = new Opened(this.documents);
    this.scroll = new PageScroll();
    this.handle = cx.focus_handle();
    if (checking()) return;
    const pane = artifactPane();
    if (pane && terminal) restoreTerminal(pane.tab, terminal);
    this.documents.session.follow(cx);
    if (pane?.focused ?? true) this.handle.focus(); // one from before a restart leaves the keyboard where it is
    cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  /** @param {string} command @param {Context} cx */
  command(command, cx) {
    if (command === "focus") return this.handle.focus(); // also after the menu closes
    const { documents } = this, artifact = documents.chosen(); // the one that the header names, also if its drawing failed
    if (!artifact || !documents.shows(artifact.id, documents.target)) return;
    if (command === "copy") copyText(cx, "text", artifact.text);
    else if (command === "browser") this.opened.browser(artifact.id);
    else if (command === "previous") documents.step(-1, cx);
    else if (command === "next") documents.step(1, cx);
    else if (command === "menu") this.openMenu();
  }

  openMenu() {
    const several = this.documents.list.length > 1;
    openOverlay({ mod: ARTIFACTS, kind: "popup", ...menuSize(menuOf(several, onMac())), props: { menu: true, several } });
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed({ key, modifiers }, cx) {
    const command = modifiers?.platform && { c: "copy", o: "browser" }[key] || { left: "previous", right: "next" }[key];
    if (command) this.command(command, cx);
    else if (key === "escape") focusTerminal();
    else if (!this.scroll.key(key)) return;
    cx.stop_propagation();
  }

  /** @param {Context} cx */
  drawAgain(cx) {
    this.handle.focus(); // the button goes away, and GPUI would drop the keyboard
    this.drawing.retry(cx);
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    const t = /** @type {Theme} */ (theme()), { documents, drawing, opened, scroll } = this, why = checking() ? { title: "" } : this.documents.read(cx);
    const artifact = documents.chosen(), visible = !checking() && documents.visible();
    const page = drawing.now(visible ? artifact : null, scroll.room.width, lookOf(t, settings(), zoom()), cx), { error } = drawing.asked;
    opened.check();
    if (visible) documents.nameThePane(cx);
    scroll.show(page, Boolean(artifact));
    const failed = artifact && error;
    return v_flex().id("artifacts").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Artifacts").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .when(Boolean(failed), (el) => el.child(div().id("artifact-error").flex_none().p(PAD)
        .child(stateNote({ title: "Cannot draw the page", text: error, kind: "failed", action: tryAgain("Draws the page again", (cx) => this.drawAgain(cx), { id: "artifact-retry" }) }, t))))
      .child(div().id("artifact-room").flex_1().min_h(0).w_full().relative().on_size_change((size, cx) => scroll.measure(size, cx)).overflow_y_scrollbar().track_scroll(scroll.handle)
        .on_mouse_down("right", () => { if (artifact) this.openMenu(); })
        .children(page ? pageLines(page, scroll, opened, t) : failed ? []
          : [div().id("artifact-note").p(PAD).child(stateNote(artifact ? { title: "Drawing the page…", kind: "loading" } : why, t))]))
      .when(documents.list.length > 1, (el) => el.child(otherDocuments(documents, t)));
  }
}
