// Edits one file in its own tab. The view: what shows, the keys, the commands and the pane. The file is in document/file.js.
// Unsaved edits are also a draft in localStorage, which outlives the tab.
// A note in the app's notes folder saves by itself, and other files do if the person chose it.
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, props, setShared, shared, theme, window as appWindow } from "herdr";
import { TEXT } from "../../shared/ui/look.js";
import { AUTOSAVE, GOTO, RENDERED, SAVE_ALL, isMoving, keptForMove, saveAll } from "../../shared/window/files/open.js";
import { BUSY_DELAY } from "./document/auto-save.js";
import { OpenFile } from "./document/file.js";
import { GoToLine } from "./view/go-to-line.js";
import { TabTitle, keepPaneName, shownPane, takesCommands } from "./names.js";
import { noticeList, noticesOf } from "./view/notices.js";
import { editorBar, failurePage, floatingButton, markdownPage, textPage } from "./view/pages.js";
import { offsetOf } from "./document/text.js";

/** @import { AsyncContext, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { State } from "../../shared/ui/layout/state.js" */
/** @import { Goto } from "../../shared/window/files/open.js" */
/** @import { Action } from "./view/notices.js" */
/** @import { Page } from "./view/pages.js" */

const POLL = 2000;
const REMOTE_POLL = 15_000; // each poll sends the whole file
const PANE_POLL = 500;

/** @type {State} */
const LOADING = { title: "Loading the file…", kind: "loading" };

export default class FileEditor extends View {
  focused = false; // this pane has the keyboard
  watched = false; // this pane is shown in an active window
  view = "";
  rendered = false; // Markdown shows as it reads, not as text
  /** The last request to save all files that this copy knows. @type {unknown} */
  asked = null;
  /** Holds the keyboard while there is no text field. @type {FocusHandle | null} */
  handle = null;

  /** @param {unknown} _props @param {AsyncContext} cx */
  init(_props, cx) {
    /** @type {{ path?: string, on?: string | null } | null} */
    const p = props();
    const file = this.file = new OpenFile(p?.path ?? "", p?.on ?? null, this);
    this.title = new TabTitle(file.key, file.path);
    this.jump = new GoToLine((line, column, cx) => this.goTo(line, column, cx));
    this.handle = cx.focus_handle();
    this.asked = shared(SAVE_ALL);
    if (checking()) {
      // Let the check draw the native editor and the buttons.
      file.edit("");
      file.dirty = file.conflict = file.restored = true;
      return;
    }
    if (!file.path) {
      file.failure = { title: "No file", text: "Open a file from the Explorer." };
      return;
    }
    cx.spawn((cx) => file.refresh(cx));
    cx.timer.every(file.on ? REMOTE_POLL : POLL, (cx) => {
      if (shownPane(file.key) && appWindow()?.active) cx.spawn((cx) => file.refresh(cx));
    });
    cx.timer.every(PANE_POLL, (cx) => this.pollPane(cx));
    cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  /** @param {Context} cx */
  pollPane(cx) {
    const { file } = this;
    this.followSaveAll(cx); // a hidden tab does not draw
    // In an inactive window, poll until this pane is neither watched nor
    // focused: then its return reads the disk and takes the keyboard.
    if (!appWindow()?.active && !this.watched && !this.focused) return;
    if (!file.closed) keepPaneName(file.key);
    if (file.note && file.editor && !file.closed) this.title.give(file.title);
    this.followPane(cx);
  }

  /** @param {string} command @param {AsyncContext} cx */
  command(command, cx) {
    const { file } = this, [, name, arg] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [];
    if (name === "focus") return this.focusText();
    // The answer to the question of a notice.
    if (name === "overwrite" && arg === JSON.stringify(file.key)) cx.spawn((cx) => file.save(cx, file.conflict));
    if (!takesCommands(file.key)) return;
    if (name === "save") cx.spawn((cx) => file.save(cx));
    if (name === "go-to-line") this.askLine(cx);
    if (name === "preview-markdown") this.toggleRendered(cx);
  }

  /** The text is there for the first time. */
  opened() {
    this.watched = true; // it is new
    this.title.opened = this.file.title;
    const { [this.file.key]: rendered, ...others } = /** @type {Record<string, boolean>} */ (shared(RENDERED)) ?? {};
    if (!rendered) return;
    this.rendered = this.file.isMarkdown();
    setShared(RENDERED, others);
  }

  /** A field over the text keeps the keyboard. */
  focusText() {
    if (this.jump.input) this.jump.input.focus();
    else if (this.rendered) this.handle?.focus();
    else this.file.editor?.focus();
  }

  // Herdr does not always give the keyboard back to the text of a tab that
  // shows again, so take it when this pane becomes the focused one. Read the
  // disk too: an edit of older text would be a conflict.
  /** @param {Context} cx */
  followPane(cx) {
    const { file } = this;
    if (!file.editor) return;
    const pane = shownPane(file.key, true), focused = Boolean(pane?.focused), watched = Boolean(pane && appWindow()?.active);
    if (focused && !this.focused) cx.spawn(async (cx) => {
      await cx.sleep(0); // not inside a draw
      this.focusText();
    });
    if (pane && /** @type {Goto | null} */ (shared(GOTO))?.key === file.key) cx.spawn((cx) => this.followGoto(cx));
    if (watched && !this.watched) {
      file.modeKnown = false;
      cx.spawn((cx) => file.refresh(cx));
    }
    Object.assign(this, { focused, watched });
  }

  // Another mod, or a link in a terminal, asks for a line of this file.
  /** @param {AsyncContext} cx */
  async followGoto(cx) {
    await cx.sleep(0); // a task starts inside the draw, where the cursor cannot move
    const goto = /** @type {Goto | null} */ (shared(GOTO)), { key, editor, closed } = this.file;
    if (goto?.key !== key || !editor || closed) return; // two draws can ask for one place
    setShared(GOTO, null);
    this.goTo(Number(goto.line) || 1, Number(goto.column) || 1, cx);
  }

  /** @param {number} line @param {number} column @param {Context} cx */
  goTo(line, column, cx) {
    const { editor } = this.file, at = offsetOf(editor.value(), line, column);
    this.rendered = false;
    editor.set_selected_range({ start: at, end: at });
    this.focusText();
    cx.notify();
  }

  /** @param {Context} cx */
  askLine(cx) {
    if (this.file.editor) this.jump.open(cx);
  }

  /** @param {Context} cx */
  toggleRendered(cx) {
    if (!this.file.editor || !this.file.isMarkdown()) return;
    this.rendered = !this.rendered;
    this.jump.close(cx);
    this.focusText();
    cx.notify();
  }

  /** @param {Context} cx */
  toggleAutoSave(cx) {
    const { file } = this;
    setShared(AUTOSAVE, !shared(AUTOSAVE));
    file.auto.touched = file.dirty;
    file.auto.later(cx);
    cx.notify();
  }

  // Someone chose Save All, here or in another tab.
  /** @param {Context} cx */
  followSaveAll(cx) {
    const { file } = this, asked = shared(SAVE_ALL);
    if (asked === this.asked) return;
    this.asked = asked;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // not inside a draw
      while (file.busy && !file.closed) await cx.sleep(BUSY_DELAY); // that save can have older text
      await file.saveSafely(cx);
    });
  }

  // The native editor repaints its own text. A redraw of this view redraws
  // the whole window, so ask for one only when something around it changed.
  /** @param {Context} cx */
  paint(cx) {
    const { file } = this, notices = noticesOf(file);
    // A note shows unsaved edits only when they cannot save.
    const dirty = file.dirty && (!file.note || notices.length > 0);
    if (file.editor && !file.on) file.share(dirty);
    const view = JSON.stringify([Boolean(file.editor), file.failure, dirty, file.deleted(), notices.map((n) => n.text), this.rendered && file.editor?.value()]);
    if (view === this.view) return;
    this.view = view;
    cx.notify();
  }

  /** @param {AsyncContext} cx */
  async close(cx) {
    this.jump.release();
    if (this.rendered && isMoving(this.file.key)) setShared(RENDERED, { .../** @type {Record<string, boolean>} */ (shared(RENDERED)), [this.file.key]: true });
    try {
      await this.file.close(cx);
    } finally {
      keptForMove(this.file.key);
    }
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { file } = this, { platform, shift, alt, control } = e.modifiers, key = e.key.toLowerCase();
    if (key === "s" && platform && !shift && !control) {
      if (alt) {
        saveAll();
        this.followSaveAll(cx);
      } else cx.spawn((cx) => file.save(cx));
    } else if (key === "v" && platform && shift && !alt && !control && file.isMarkdown()) this.toggleRendered(cx);
    else if (key === "g" && control && !platform && !shift && !alt) this.askLine(cx);
    else if (key === "escape" && this.jump.input) {
      this.jump.close(cx);
      this.focusText();
    } else return;
    cx.stop_propagation();
  }

  /** @returns {Page} */
  page() {
    return {
      file: this.file, rendered: this.rendered, toggleRendered: (cx) => this.toggleRendered(cx), toggleAutoSave: (cx) => this.toggleAutoSave(cx),
      // The button can go or turn off. Give the keyboard back to the text.
      press: (work) => (cx) => {
        this.focusText();
        work(cx);
      },
    };
  }

  /** @param {Context} cx */
  render(cx) {
    this.followPane(cx);
    this.followSaveAll(cx);
    const { file } = this, t = /** @type {Theme} */ (theme());
    const root = v_flex().id("workbench-editor").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT);
    // The text of another machine can take seconds.
    if (!file.editor) return file.failure || file.on ? root.child(failurePage(file, file.failure ?? LOADING, t)) : root;
    const notices = noticesOf(file), page = this.page(), bar = !file.note || notices.length > 0;
    return root
      .on_key_down((e, cx) => this.keyPressed(e, cx))
      .when(notices.length > 0, (el) => el.child(noticeList(notices, (/** @type {Action} */ action) => page.press((cx) => cx.spawn(async (cx) => { await action.run(cx); })), t)))
      // What floats is over the text, not over the notices.
      .child(v_flex().relative().flex_1().min_h(0).child(this.rendered ? markdownPage(file, this.handle) : textPage(file))
        .when(!bar, (el) => el.child(floatingButton(page, t)))
        .when(Boolean(this.jump.input), (el) => el.child(this.jump.render(t))))
      .when(bar, (el) => el.child(editorBar(page, t)));
  }
}
