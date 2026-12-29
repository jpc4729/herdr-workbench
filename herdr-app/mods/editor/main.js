// Edits one file in its own tab. The text on disk that the edits are based on
// goes with each save, so a save cannot replace text the person has not seen.
// Unsaved edits are also a draft in localStorage, which outlives the tab.
// A note in the app's notes folder saves by itself, and other files do if the person chose it.
import { View, div } from "gpui-kit";
import { Button, Editor, EditorState, Input, InputState, TextView, h_flex, v_flex } from "gpui-base";
import { checking, exec, nextCommand, notify, panes, props, readTextFile, run, setShared, settings, shared, spaces, theme, window as appWindow, writeTextFile } from "herdr";
import { readDraft, removeDraft, writeDraft } from "./draft.js";
import { NEW_NOTE, checkNote, makeFolder, noteTitle, notesFolder } from "../../shared/notes.js";
import { AUTOSAVE, DIRTY, EDITOR, GOTO, SAVE_ALL, baseName, errorMessage, fileKey, isKey, keepOpen, keyPlace, saveAll } from "../../shared/open.js";
import { indentOf, syntaxOf } from "./syntax.js";

/** @import { AsyncContext, Color, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Draft } from "./draft.js" */
/** @import { Goto } from "../../shared/open.js" */
/** @typedef {{ id: string, text: string, tip: string, click: (cx: AsyncContext) => Promise<void> }} Action */
/** @typedef {{ text: string, alert?: boolean, actions?: Action[] }} Notice */

// Quitting Herdr ends the app before close() can store text, so keep this short.
const DRAFT_DELAY = 100;
const POLL = 2000;
const REMOTE_POLL = 15_000; // each poll sends the whole file
const PANE_POLL = 500;
const NOTE_DELAY = 500;
const FILE_DELAY = 1000; // without typing
const BUSY_DELAY = 100;
// Shared: file key to the tab name that its note gave, so that a restart does
// not take the note's own name for one that the person chose.
const TITLES = "workbench-editor.titles";
// Shared: file key, start and end of the last selections, the newest last.
// Not in localStorage, which has the draft and gets empty after each save.
const CURSORS = "workbench-editor.cursors";
const CURSOR_LIMIT = 200;
/** @typedef {[string, number, number]} Cursor */

/** Whether `at` is inside a CRLF or a surrogate pair. @param {string} text @param {number} at */
const splitsPair = (text, at) => /^(\r\n|[\uD800-\uDBFF][\uDC00-\uDFFF])$/.test(text.slice(at - 1, at + 1));

/** The nearest place in the text that is not inside a pair. @param {string} text @param {number} at */
function nearest(text, at) {
  const near = Math.min(Math.max(at, 0), text.length);
  return splitsPair(text, near) ? near - 1 : near;
}

/** Where a line and column start, or the last place before them. Both count from 1. @param {string} text @param {number} line @param {number} column */
function offsetOf(text, line, column) {
  let start = 0;
  for (let n = 1; n < line; n++) {
    const end = text.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  const end = text.indexOf("\n", start);
  return nearest(text, Math.min(start + Math.max(column, 1) - 1, end < 0 ? text.length : end));
}

/** The range of `old` that differs from `text`, and what `text` has there. @param {string} old @param {string} text @returns {[number, number, string]} */
function difference(old, text) {
  const shorter = Math.min(old.length, text.length);
  let start = 0, end = 0;
  while (start < shorter && old[start] === text[start]) start++;
  while (end < shorter - start && old.at(-1 - end) === text.at(-1 - end)) end++;
  if (splitsPair(old, start)) start--;
  if (splitsPair(old, old.length - end)) end--;
  return [start, old.length - end, text.slice(start, text.length - end)];
}

/** @param {string | null} text */
const isCrlf = (text) => Boolean(text?.includes("\r\n")) && !/(^|[^\r])\n/.test(text);

export default class FileEditor extends View {
  path = "";
  /** @type {string | null} */
  on = null;
  key = "";
  /** @type {EditorState | null} */
  editor = null;
  /** @type {{ title: string, detail: string }} */
  message = { title: "", detail: "" };
  // The disk text that the editor's text is based on.
  disk = "";
  dirty = false;
  gone = false; // the file was deleted while its text is still here
  conflict = false; // the disk has newer text than `disk`
  locked = false; // the file with unsaved edits is read-only
  restored = false;
  saveError = "";
  readError = "";
  draftError = "";
  /** @type {Draft | null} */
  stored = null;
  draftWaits = false;
  busy = false; // a save or a reload runs
  reading = false;
  turn = 0; // counts saves and reloads: an older read says nothing about the disk
  closed = false;
  crlf = false; // each line of the disk's text ends in CRLF
  /** @type {string | null} */
  saving = null; // the text that a save is writing
  /** Known after the first look at the disk. @type {boolean | null} */
  note = null;
  title = "";
  opened = ""; // the title when the note opened
  given = ""; // the last name that the note gave its tab
  saveWaits = false;
  modeKnown = false;
  focused = false; // this pane has the keyboard
  watched = false; // this pane is shown in an active window
  view = "";
  touched = false; // the person typed since the last save
  typedAt = 0;
  /** The last request to save all files that this copy knows. @type {unknown} */
  asked = null;
  rendered = false; // Markdown shows as it reads, not as text
  /** Holds the keyboard while there is no text field. @type {FocusHandle | null} */
  handle = null;
  /** The field of Go to Line. @type {InputState | null} */
  jump = null;
  jumpError = false;

  /** @param {unknown} _props @param {AsyncContext} cx */
  init(_props, cx) {
    /** @type {{ path?: string, on?: string | null } | null} */
    const p = props();
    this.handle = cx.focus_handle();
    this.asked = shared(SAVE_ALL);
    if (checking()) {
      // Let the check draw the native editor and the buttons.
      this.edit("");
      this.dirty = this.conflict = this.restored = true;
      return;
    }
    if (!p?.path) {
      this.message = { title: "No file", detail: "Open a file from the Files panel." };
      return;
    }
    this.path = p.path;
    this.on = p.on ?? null;
    this.key = fileKey(this.path, this.on);
    cx.spawn((cx) => this.refresh(cx));
    cx.timer.every(this.on ? REMOTE_POLL : POLL, (cx) => {
      if (this.shownPane() && appWindow()?.active) cx.spawn((cx) => this.refresh(cx));
    });
    cx.timer.every(PANE_POLL, (cx) => {
      this.followSaveAll(cx); // a hidden tab does not draw
      // In an inactive window, poll until this pane is neither watched nor
      // focused: then its return reads the disk and takes the keyboard.
      if (!appWindow()?.active && !this.watched && !this.focused) return;
      this.keepName();
      this.nameTab();
      this.followPane(cx);
    });
    cx.spawn(async () => {
      for (;;) {
        if (await nextCommand() === "focus") this.focusText();
      }
    });
  }

  focusText() {
    if (this.rendered) this.handle?.focus();
    else this.editor?.focus();
  }

  // This file's pane in the shown tab. A new pane gets its name a moment
  // after this copy starts.
  shownPane(unnamed = false) {
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    return tab && panes().find((p) => p.tab === tab.id && p.mod === EDITOR && (p.name === this.key || (unnamed && !p.name)));
  }

  // The pane's name says which file it shows, so undo a rename: else the file
  // could open twice. The tab can have any name. Herdr does not tell a mod its
  // pane, but only this one can lack a file's name when this file has no pane.
  keepName() {
    if (this.closed) return;
    const editors = panes().filter((p) => p.mod === EDITOR), renamed = editors.filter((p) => !isKey(p.name));
    if (renamed.length !== 1 || editors.some((p) => p.name === this.key)) return;
    run("pane.rename", { pane: renamed[0].pane, name: this.key });
  }

  // A note's first line names its tab, until the person renames the tab. In a
  // split, only the first pane names it.
  nameTab() {
    if (!this.note || !this.editor || this.closed) return;
    const all = panes(), pane = all.find((p) => p.mod === EDITOR && p.name === this.key);
    if (!pane || all.find((p) => p.tab === pane.tab) !== pane) return;
    const tab = spaces().flatMap((s) => s.tabs).find((t) => t.id === pane.tab);
    if (!tab) return;
    const titles = /** @type {Record<string, string>} */ (shared(TITLES)) ?? {}, title = this.title || NEW_NOTE;
    // A rename shows a moment later. Until then the tab has another name too.
    const own = this.given ? [this.given] : [titles[this.key], this.opened, NEW_NOTE, baseName(this.path)];
    if (tab.named && !own.includes(tab.name)) return;
    this.given = title;
    if (titles[this.key] !== title) {
      const open = Object.entries(titles).filter(([key]) => all.some((p) => p.name === key));
      setShared(TITLES, { ...Object.fromEntries(open), [this.key]: title });
    }
    if (tab.name !== title) run("tab.rename", { id: tab.id, name: title });
  }

  // Herdr does not always give the keyboard back to the text of a tab that
  // shows again, so take it when this pane becomes the focused one. Read the
  // disk too: an edit of older text would be a conflict.
  /** @param {Context} cx */
  followPane(cx) {
    if (!this.editor) return;
    const pane = this.shownPane(true), focused = Boolean(pane?.focused), watched = Boolean(pane && appWindow()?.active);
    if (focused && !this.focused) cx.spawn(async () => this.focusText());
    if (pane && /** @type {Goto | null} */ (shared(GOTO))?.key === this.key) cx.spawn((cx) => this.followGoto(cx));
    if (watched && !this.watched) {
      this.modeKnown = false;
      cx.spawn((cx) => this.refresh(cx));
    }
    Object.assign(this, { focused, watched });
  }

  // Another mod, or a link in a terminal, asks for a line of this file.
  /** @param {AsyncContext} cx */
  async followGoto(cx) {
    await cx.sleep(0); // a task starts inside the draw, where the cursor cannot move
    const goto = /** @type {Goto | null} */ (shared(GOTO));
    if (goto?.key !== this.key || !this.editor || this.closed) return; // two draws can ask for one place
    setShared(GOTO, null);
    this.goTo(Number(goto.line) || 1, Number(goto.column) || 1, cx);
  }

  /** @param {number} line @param {number} column @param {Context} cx */
  goTo(line, column, cx) {
    const at = offsetOf(this.editor.value(), line, column);
    this.rendered = false;
    this.editor.set_selected_range({ start: at, end: at });
    this.focusText();
    cx.notify();
  }

  /** Shows the field of Go to Line. @param {Context} cx */
  askLine(cx) {
    if (!this.editor) return;
    if (this.jump) return this.jump.focus();
    const jump = this.jump = InputState.new({ placeholder: "Line, or line:column" });
    this.jumpError = false;
    jump.on("change", (_e, cx) => {
      if (this.jump !== jump || !this.jumpError) return;
      this.jumpError = false;
      cx.notify();
    });
    jump.on("submit", (_e, cx) => {
      if (this.jump !== jump) return;
      const [, line, column = "1"] = /^\s*(\d+)\s*(?:[:,]\s*(\d+)\s*)?$/.exec(jump.value()) ?? [];
      this.jumpError = !line;
      if (!line) return cx.notify();
      this.closeJump(cx);
      this.goTo(Number(line), Number(column), cx);
    });
    jump.on("blur", (_e, cx) => { if (this.jump === jump) this.closeJump(cx); });
    jump.focus();
    cx.notify();
  }

  /** @param {Context} cx */
  closeJump(cx) {
    const { jump } = this;
    this.jump = null;
    cx.spawn(async () => { jump.release(); }); // not inside its own event
    cx.notify();
  }

  /** @param {Context} cx */
  toggleRendered(cx) {
    if (!this.editor || !this.isMarkdown()) return;
    this.rendered = !this.rendered;
    this.focusText();
    cx.notify();
  }

  isMarkdown() {
    return Boolean(this.note) || /\.(md|markdown)$/i.test(this.path);
  }

  keepCursor() {
    const { start, end } = this.editor.selected_range(), saved = shared(CURSORS);
    const all = /** @type {Cursor[]} */ (Array.isArray(saved) ? saved : []), old = all.find(([key]) => key === this.key);
    if (old ? old[1] === start && old[2] === end : !end) return;
    setShared(CURSORS, [...all.filter((cursor) => cursor !== old), [this.key, start, end]].slice(-CURSOR_LIMIT));
  }

  // The file can be another one by now, so stay inside its text.
  restoreCursor() {
    const saved = shared(CURSORS), text = this.editor.value();
    const [, start, end] = /** @type {Cursor[]} */ (Array.isArray(saved) ? saved : []).find(([key]) => key === this.key) ?? [];
    if (!Number.isInteger(start) || !Number.isInteger(end) || !end) return;
    this.editor.set_selected_range({ start: nearest(text, start), end: nearest(text, end) });
  }

  // The editor puts a plain line break in a CRLF file.
  value() {
    const value = this.editor.value();
    return this.crlf ? value.replace(/\r?\n/g, "\r\n") : value;
  }

  async read() {
    if (this.note) await checkNote(this.path);
    const text = await readTextFile(this.path, { on: this.on });
    if (text?.includes("\0")) throw Error("This is not a text file. Open it in another app.");
    return text;
  }

  /** @param {string} value */
  edit(value) {
    const { foreground, accent } = theme();
    const { language, syntax } = syntaxOf(this.note ? "note.md" : baseName(this.path), value, Boolean(settings().dark), foreground);
    const editor = EditorState.new({
      value, readonly: Boolean(this.on), soft_wrap: Boolean(this.note), ...indentOf(value),
      language, syntax: this.note ? { ...syntax, heading: accent } : syntax,
    });
    editor.on("change", (_e, cx) => {
      if (this.editor !== editor) return;
      this.update(cx);
      this.touched = this.dirty;
      this.typedAt = Date.now();
      if (this.gone) cx.spawn((cx) => this.autoSave(cx)); // the first character creates the note
      else this.saveLater(cx);
    });
    editor.on("blur", (_e, cx) => {
      if (this.editor !== editor) return;
      this.keepCursor();
      if (this.note) cx.spawn((cx) => this.autoSave(cx));
    });
    this.editor = editor;
  }

  // Opens the text just read, with the draft of an earlier edit on top.
  /** @param {string | null} text */
  open(text) {
    this.stored = readDraft();
    if (text === null && !this.stored && !this.note) {
      this.message = { title: "This file no longer exists", detail: "" };
      this.share(false);
      return;
    }
    const draft = this.stored?.text === text ? null : this.stored;
    this.restored = Boolean(draft) && !this.note; // a note saves its edits now
    this.gone = text === null;
    this.disk = draft?.base ?? text ?? "";
    this.conflict = !this.gone && this.disk !== text;
    this.crlf = isCrlf(this.disk);
    this.edit(draft?.text ?? text ?? "");
    this.restoreCursor();
    this.opened = noteTitle(this.editor.value());
    this.watched = true; // the text is new
  }

  // Compares the text just read with the editor's.
  /** @param {string | null} text */
  compare(text) {
    this.gone = text === null;
    this.conflict = false;
    if (text === null || text === this.disk) return;
    const value = this.value();
    if (value === text) this.disk = text;
    else if (value === this.disk) this.replace(text);
    else this.conflict = true;
  }

  // Only the part that differs changes, as one edit: the view stays, and Cmd+Z
  // brings back what a Reload discards.
  /** @param {string} text */
  replace(text) {
    const old = this.editor.value(), { start, end } = this.editor.selected_range();
    this.disk = text; // first, because replace() reports a change
    this.crlf = isCrlf(text);
    if (this.on) this.editor.set_value(text); // Herdr edits no read-only text
    else if (old !== text) {
      const [from, to, part] = difference(old, text);
      this.editor.set_selected_range({ start: from, end: to });
      this.editor.replace(part);
      // Two changes at once make one range, and the cursor can be between them.
      const moved = (/** @type {number} */ at) => {
        if (at > from && at >= to) return at + text.length - old.length;
        const near = Math.min(at, from + part.length);
        return near > from && splitsPair(text, near) ? near - 1 : near;
      };
      this.editor.set_selected_range({ start: moved(start), end: moved(end) });
    }
  }

  // Reads the disk, to open the file or to find what others changed.
  /** @param {AsyncContext} cx */
  async refresh(cx) {
    if (this.reading || this.busy || this.closed) return;
    this.reading = true;
    const { turn } = this;
    const old = () => this.closed || turn !== this.turn;
    try {
      this.note ??= !this.on && this.path.startsWith(`${notesFolder()}/`);
      const text = await this.read();
      if (old()) return;
      if (this.editor) this.compare(text);
      else this.open(text);
      this.readError = "";
    } catch (e) {
      if (old()) return;
      if (this.editor) this.readError = errorMessage(e);
      else this.message = { title: "Cannot open this file", detail: errorMessage(e) };
    } finally {
      this.reading = false;
    }
    this.update(cx);
    // Edits of an earlier tab, or edits whose conflict is over.
    if (!this.saveError && !this.deleted()) this.saveLater(cx);
  }

  // A note without a file and without text on which its edits are based is new.
  deleted() {
    return this.gone && (!this.note || this.disk !== "");
  }

  // A note always does. Another file does after new typing, so that Revert can
  // still drop edits that came back, and not when it was deleted on disk.
  savesItself() {
    return Boolean(this.note) || (Boolean(shared(AUTOSAVE)) && !this.on && !this.gone && this.touched);
  }

  // How long ago the person stopped typing counts only for a file.
  quietIn() {
    return this.note ? 0 : this.typedAt + FILE_DELAY - Date.now();
  }

  /** @param {Context} cx */
  saveLater(cx) {
    if (!this.savesItself() || !this.dirty || this.saveWaits) return;
    this.saveWaits = true;
    cx.timer.after(this.note ? NOTE_DELAY : Math.max(this.quietIn(), BUSY_DELAY), (cx) => {
      this.saveWaits = false;
      if (this.quietIn() > 0) this.saveLater(cx);
      else cx.spawn((cx) => this.autoSave(cx));
    });
  }

  /** @param {AsyncContext} cx */
  async autoSave(cx) {
    if (!this.savesItself() || this.closed) return;
    if (this.busy) return this.saveLater(cx);
    await this.saveSafely(cx);
    if (!this.saveError && !this.closed && !this.conflict && !this.locked) this.saveLater(cx); // typed during the save
  }

  // Not over newer disk text or a read-only file: the bar offers these choices.
  /** @param {AsyncContext} cx */
  async saveSafely(cx) {
    if (!this.dirty || this.conflict || this.locked || this.closed) return;
    if (!this.modeKnown) {
      await this.checkMode(cx);
      if (this.locked || this.closed) return;
    }
    await this.save(cx);
  }

  // Someone chose Save All, here or in another tab.
  /** @param {Context} cx */
  followSaveAll(cx) {
    const asked = shared(SAVE_ALL);
    if (asked === this.asked) return;
    this.asked = asked;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // not inside a draw
      while (this.busy && !this.closed) await cx.sleep(BUSY_DELAY); // that save can have older text
      await this.saveSafely(cx);
    });
  }

  /** @param {Context} cx */
  toggleAutoSave(cx) {
    setShared(AUTOSAVE, !shared(AUTOSAVE));
    this.touched = this.dirty;
    this.saveLater(cx);
    cx.notify();
  }

  /** @param {string} text @param {string | null} expected null creates the file */
  async write(text, expected) {
    if (this.note) {
      if (expected === null) await makeFolder();
      await checkNote(this.path);
    }
    await writeTextFile(this.path, text, expected);
  }

  /** @param {AsyncContext} cx @param {boolean} [overwrite] */
  async save(cx, overwrite = false) {
    if (!this.editor || this.on || this.busy || (this.conflict && !overwrite)) return;
    if (!overwrite && !this.gone && this.value() === this.disk) return;
    if (this.note && this.gone && !this.value()) return; // no text, no file
    this.busy = true;
    this.turn++;
    this.saveError = "";
    try {
      const expected = overwrite ? await this.read() : this.gone ? null : this.disk;
      if (this.closed) return;
      const text = this.saving = this.value();
      await this.write(text, expected);
      // The editor can have newer edits by now: update() compares them.
      this.disk = text;
      this.gone = this.conflict = this.restored = false;
      this.readError = "";
    } catch (e) {
      this.saveError = errorMessage(e) || "Save failed";
    } finally {
      this.busy = false;
      this.saving = null;
    }
    // A write also fails because the disk changed: find out and offer a choice.
    if (this.saveError) await this.refresh(cx);
    if (!this.closed) this.update(cx);
  }

  /** @param {AsyncContext} cx */
  async reload(cx) {
    if (!this.editor || this.busy) return;
    this.busy = true;
    this.turn++;
    try {
      const text = await this.read();
      if (this.closed) return;
      this.gone = text === null;
      this.conflict = false;
      if (text !== null) this.replace(text);
      this.readError = this.saveError = "";
    } catch (e) {
      this.readError = errorMessage(e);
    } finally {
      this.busy = false;
    }
    if (!this.closed) this.update(cx);
  }

  /** @param {boolean} dirty */
  share(dirty) {
    const files = /** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {};
    if (Boolean(files[this.key]) === dirty) return;
    const { [this.key]: _, ...others } = files;
    setShared(DIRTY, dirty ? { ...others, [this.key]: true } : others);
  }

  /** @param {string} text */
  keepDraft(text) {
    const draft = { base: this.disk, text };
    writeDraft(draft, this.stored);
    this.stored = draft;
  }

  /** @param {Context} cx */
  dropDraft(cx) {
    if (!localStorage.length) return; // `stored` is also null after a failed write
    removeDraft();
    this.stored = null;
    // Without a flush, a crash would bring back a draft that was saved. If it
    // fails, that is still the only harm.
    cx.spawn(() => localStorage.flush().catch(() => {}));
  }

  /** @param {AsyncContext} cx */
  async saveDraft(cx) {
    this.draftWaits = false;
    if (this.closed || !this.dirty) return;
    let error = "";
    try {
      this.keepDraft(this.value());
      await localStorage.flush();
    } catch (e) {
      this.stored = null; // the next poll tries again
      error = errorMessage(e) || "Storage failed";
    }
    if (this.closed) return;
    this.draftError = error;
    this.paint(cx);
  }

  async readOnly() {
    return (await exec("test", ["-e", this.path, "-a", "!", "-w", this.path])).code === 0;
  }

  // Herdr's write also replaces a file without write permission, so say so
  // before the save.
  /** @param {AsyncContext} cx */
  async checkMode(cx) {
    const readOnly = await this.readOnly();
    if (this.closed) return;
    this.modeKnown = !readOnly || this.dirty; // after an undo, the next edit asks again
    this.locked = readOnly && this.dirty;
    this.paint(cx);
  }

  // Follows each change of the editor's text or of what is known of the disk.
  /** @param {Context} cx */
  update(cx) {
    if (this.editor && !this.on) {
      const value = this.value(), edited = this.dirty;
      this.dirty = value !== this.disk;
      // A note turns dirty at each pause, so ask once for each visit.
      if (this.dirty && !edited && !(this.note && this.modeKnown)) {
        this.modeKnown = false; // a save by itself waits for the answer
        cx.spawn((cx) => this.checkMode(cx));
      }
      if (this.note) this.title = noteTitle(value);
      else this.share(this.dirty);
      if (!this.dirty) {
        this.dropDraft(cx);
        if (this.locked) this.modeKnown = false; // the next edit asks again
        this.restored = this.locked = false;
        this.draftError = "";
        if (!this.gone) this.saveError = "";
      } else if (!this.draftWaits && (this.stored?.text !== value || this.stored.base !== this.disk)) {
        this.draftWaits = true;
        cx.timer.after(DRAFT_DELAY, (cx) => { cx.spawn((cx) => this.saveDraft(cx)); });
      }
    }
    if (this.dirty || this.deleted()) keepOpen(this.key); // the only copy of a text is no preview
    this.paint(cx);
  }

  // The native editor repaints its own text. A redraw of this view redraws
  // the whole window, so ask for one only when something around it changed.
  /** @param {Context} cx */
  paint(cx) {
    const notices = this.notices();
    // A note shows unsaved edits only when they cannot save.
    const dirty = this.dirty && (!this.note || notices.length > 0);
    if (this.note) this.share(dirty);
    const view = JSON.stringify([Boolean(this.editor), this.message, dirty, this.deleted(), notices.map((n) => n.text), this.rendered && this.editor?.value()]);
    if (view === this.view) return;
    this.view = view;
    cx.notify();
  }

  // The tab, the pane or the app closes: 250 ms at most.
  /** @param {AsyncContext} cx */
  async close(cx) {
    const { editor, saving } = this;
    this.closed = true;
    if (!editor) return;
    const text = this.value();
    this.keepCursor();
    this.editor = null;
    editor.release();
    this.jump?.release();
    this.jump = null;
    if (this.on) return;
    let clean = text === this.disk && saving === null, error = "";
    if (!clean) {
      try {
        this.keepDraft(text);
      } catch (e) {
        error = errorMessage(e) || "Storage failed";
      }
      // A save can be on its way, as after Cmd+S and Cmd+W. Its task may not
      // run again, so ask the disk.
      for (let i = 0; saving !== null && this.disk !== saving && i < 4; i++) {
        await cx.sleep(40);
        if (await this.read().catch(/** @returns {null} */ () => null) === saving) {
          this.disk = saving;
          this.gone = false;
        }
      }
      if (this.savesItself() && text !== this.disk && !this.conflict && !this.locked && !(this.gone && !text)) {
        try {
          if (this.modeKnown || !await this.readOnly()) {
            await this.write(text, this.gone ? null : this.disk);
            this.disk = text;
          }
        } catch {
          // The draft is there.
        }
      }
      clean = text === this.disk;
      if (!clean && this.disk === saving) {
        try {
          this.keepDraft(text); // newer edits, now based on the saved text
        } catch {
          // The first draft is still there.
        }
      }
    }
    this.share(!clean);
    if (clean) {
      this.dropDraft(cx);
      return localStorage.flush();
    }
    const name = baseName(this.path);
    if (!error) {
      notify({
        level: "warning", title: `${name} has unsaved edits`, body: `They are kept. Click to open ${keyPlace(this.key)} again.`,
        action: { name: `workbench-tabs.reopen-file:${JSON.stringify(this.path)}` },
      });
      try {
        await localStorage.flush();
      } catch (e) {
        error = errorMessage(e) || "Storage failed";
      }
    }
    if (error) notify({ level: "error", title: `Could not keep the unsaved edits of ${name}`, body: error });
  }

  notices() {
    /** @type {Notice[]} */
    const list = [];
    if (!this.editor) return list;
    if (this.on) list.push({ text: `Read-only, because this file is on ${this.on}` });
    if (this.conflict) {
      list.push({ text: "This file changed on disk", alert: true, actions: [
        { id: "reload", text: "Reload", tip: "Discard your edits and load the text on disk", click: (cx) => this.reload(cx) },
        { id: "overwrite", text: "Overwrite", tip: "Replace the text on disk with yours", click: (cx) => this.save(cx, true) },
      ] });
    } else if (this.restored) {
      list.push({ text: "Your unsaved edits are back", actions: this.gone ? [] : [
        { id: "revert", text: "Revert", tip: "Discard your edits and load the text on disk", click: (cx) => this.reload(cx) },
      ] });
    }
    if (this.locked && !this.gone) list.push({ text: "This file is read-only. Save replaces it anyway.", alert: true });
    // A note saves its edits, so typing is enough.
    const again = this.note && !this.locked ? "Your next edit creates it again." : "Save to create it again.";
    if (this.deleted()) list.push({ text: `This file was deleted on disk. ${again}`, alert: true });
    if (this.saveError && !this.conflict) list.push({ text: `Not saved: ${this.saveError}`, alert: true });
    if (this.readError) list.push({ text: `Cannot read the file on disk: ${this.readError}`, alert: true });
    if (this.draftError) list.push({ text: `No backup of your unsaved edits: ${this.draftError}`, alert: true });
    return list;
  }

  /** @param {Action} action @param {Record<string, Color>} t @param {boolean} [disabled] */
  button({ id, text, tip, click }, t, disabled = false) {
    return Button.new(id).disabled(disabled).tooltip(tip).accessibility_label(text).flex().flex_none().items_center()
      .h(22).px(9).rounded(5).border_1().border_color(t.border).focus((s) => s.border_color(t.accent))
      .text_color(disabled ? t.dim : t.foreground)
      .when(!disabled, (el) => el.bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        // The button can go or turn off. Give the keyboard back to the text.
        this.focusText();
        cx.spawn(click);
      })
      .child(text);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { platform, shift, alt, control } = e.modifiers, key = e.key.toLowerCase();
    if (key === "s" && platform && !shift && !control) {
      if (alt) {
        saveAll();
        this.followSaveAll(cx);
      } else cx.spawn((cx) => this.save(cx));
    } else if (key === "v" && platform && shift && !alt && !control && this.isMarkdown()) this.toggleRendered(cx);
    else if (key === "g" && control && !platform && !shift && !alt) this.askLine(cx);
    else if (key === "escape" && this.jump) {
      this.closeJump(cx);
      this.focusText();
    } else return;
    cx.stop_propagation();
  }

  /** @param {Record<string, Color>} t */
  renderedButton(t) {
    const [text, tip] = this.rendered ? ["Edit", "Show the text (⇧⌘V)"] : ["Preview", "Show the Markdown as it reads (⇧⌘V)"];
    return this.button({ id: "rendered", text, tip, click: async (cx) => this.toggleRendered(cx) }, t);
  }

  /** @param {Record<string, Color>} t */
  jumpField(t) {
    const error = "Type a line, such as 12 or 12:5";
    return h_flex().absolute().top(8).left(0).right(0).justify_center()
      .child(v_flex().id("go-to-line").w(220).p(6).gap(4).rounded(7).bg(t.popover).border_1().border_color(t.border).shadow_lg()
        .child(h_flex().h(26).px(8).items_center().rounded(5).bg(t.background).border_1().border_color(this.jumpError ? t.blocked : t.accent)
          .child(Input.new(this.jump).accessibility_label("Go to line, or line:column").w_full()))
        .when(this.jumpError, (el) => el.child(div().role("alert").px(2).child(error))));
  }

  /** @param {Context} cx */
  render(cx) {
    this.followPane(cx);
    this.followSaveAll(cx);
    const t = /** @type {Record<string, Color>} */ (theme());
    const root = v_flex().id("workbench-editor").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12);
    if (!this.editor) {
      const { title, detail } = this.message;
      const drafts = /** @type {Record<string, boolean>} */ (shared(DIRTY));
      return root.items_center().justify_center().gap(4).p(16)
        .child(div().text_size(13).font_medium().child(title))
        .when(Boolean(detail), (el) => el.child(div().text_color(t.muted).child(detail)))
        .when(Boolean(drafts?.[this.key]), (el) => el.child(div().text_color(t.muted).child("Your unsaved edits are kept.")));
    }
    const font = /** @type {{ font_family: string, font_size: number }} */ (settings());
    const notices = this.notices(), place = keyPlace(this.key), bar = !this.note || notices.length > 0, autosave = Boolean(shared(AUTOSAVE));
    return root.relative()
      .on_key_down((e, cx) => this.keyPressed(e, cx))
      .when(!this.rendered, (el) => el.child(Editor.new(this.editor).accessibility_label(`Text of ${baseName(this.path)}`)
        .font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)))
      .when(this.rendered, (el) => el.child(v_flex().id("markdown").role("document").accessibility_label(`Preview of ${baseName(this.path)}`)
        .track_focus(this.handle).tab_index(0).flex_1().min_h(0).overflow_y_scroll().px(24).py(16).text_size(13)
        // The files of a checkout are not all the person's own, so their HTML stays text.
        .child(TextView.markdown("markdown-text", this.editor.value()).raw_html(false).selectable(true)
          // Nor are their links: only a web page opens.
          .on_link_click((url, cx) => { if (/^https?:/i.test(url)) cx.open_url(url); }))))
      // A note without notices has no bar, so the button floats in the corner with the least text.
      .when(!bar, (el) => el.child(div().absolute().right(16).bottom(8).child(this.renderedButton(t))))
      .when(Boolean(this.jump), (el) => el.child(this.jumpField(t)))
      .when(bar, (el) => el.child(h_flex().id("editor-bar").flex_none().items_end().gap(8).px(10).border_t_1().border_color(t.border)
        .child(v_flex().flex_1().min_w(0)
          .when(!notices.length, (el) => el.child(h_flex().h(30).items_center().text_color(t.muted)
            .child(div().id("place").min_w(0).truncate().tooltip(place).child(place))))
          .children(notices.map(({ text, alert, actions = [] }) =>
            h_flex().role(alert ? "alert" : "status").h(30).gap(8).items_center().text_color(alert ? t.foreground : t.muted)
              .when(Boolean(alert), (el) => el.child(div().size(6).flex_none().rounded(3).bg(t.blocked)))
              .child(div().min_w(0).truncate().tooltip(text).child(text))
              .children(actions.map((action) => this.button(action, t))))))
        .when(this.isMarkdown(), (el) => el.child(h_flex().h(30).flex_none().items_center().child(this.renderedButton(t))))
        .when(!this.on, (el) => el.child(h_flex().h(30).flex_none().items_center().gap(8)
          .when(!this.note, (el) => el.child(this.button({
            id: "autosave", text: `Auto save: ${autosave ? "on" : "off"}`, tip: "Save edits of all files 1 second after you stop typing",
            click: async (cx) => this.toggleAutoSave(cx),
          }, t)))
          .child(this.button({ id: "save", text: "Save", tip: "Save (⌘S)", click: (cx) => this.save(cx) }, t,
            this.conflict || !(this.dirty || this.gone)))))));
  }
}
