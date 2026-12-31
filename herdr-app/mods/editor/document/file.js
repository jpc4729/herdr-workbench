// The file of a tab: its text on disk, the edits on top of it, their draft and each save. The text on disk that the
// edits are based on goes with each save, so a save cannot replace text the person has not seen.
import { EditorState } from "gpui-base";
import { exec, notify, readTextFile, setShared, settings, shared, theme, writeTextFile } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { checkNote, makeFolder, noteTitle, notesFolder } from "../../../shared/storage/notes.js";
import { DIRTY, TROUBLE, baseName, fileKey, isMoving, keepOpen, keyPlace } from "../../../shared/window/files/open.js";
import { AutoSave } from "./auto-save.js";
import { keepCursor, restoreCursor } from "./cursors.js";
import { Drafts, readDraft, storageError } from "./draft.js";
import { indentOf, syntaxOf } from "../view/syntax.js";
import { difference, isCrlf } from "./text.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** `paint` draws again if something around the text changed, and `opened` comes once, with the text. @typedef {{ paint: (cx: Context) => void, opened: () => void }} Host */

/** Puts a value for a file in a shared table, or takes it out. @template T @param {string} table @param {string} key @param {T | null} value */
function shareFor(table, key, value) {
  const all = /** @type {Record<string, T>} */ (shared(table)) ?? {};
  if ((all[key] ?? null) === value) return;
  const { [key]: _, ...others } = all;
  setShared(table, value === null ? others : { ...others, [key]: value });
}

export class OpenFile {
  /** @type {EditorState | null} */
  editor = null;
  /** Why there is no text to edit. @type {State | null} */
  failure = null;
  // The disk text that the editor's text is based on.
  disk = "";
  dirty = false;
  gone = false; // the file was deleted while its text is still here
  conflict = false; // the disk has newer text than `disk`
  locked = false; // the file with unsaved edits is read-only
  restored = false;
  saveError = "";
  readError = "";
  busy = false; // a save or a reload runs
  reading = false;
  turn = 0; // counts saves and reloads: an older read says nothing about the disk
  closed = false;
  crlf = false; // each line of the disk's text ends in CRLF
  /** @type {string | null} */
  saving = null; // the text that a save is writing
  /** Known after the first look at the disk. @type {boolean | null} */
  note = null;
  title = ""; // of a note
  modeKnown = false;

  /** @param {string} path @param {string | null} on @param {Host} host */
  constructor(path, on, host) {
    this.path = path;
    this.on = on;
    this.key = fileKey(path, on);
    this.host = host;
    this.drafts = new Drafts();
    this.auto = new AutoSave(this);
  }

  isMarkdown() {
    return Boolean(this.note) || /\.(md|markdown)$/i.test(this.path);
  }

  // A note without a file and without text on which its edits are based is new.
  deleted() {
    return this.gone && (!this.note || this.disk !== "");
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
      value, readonly: Boolean(this.on), soft_wrap: this.isMarkdown(), ...indentOf(value),
      language, syntax: this.note ? { ...syntax, heading: accent } : syntax,
    });
    editor.on("change", (_e, cx) => {
      if (this.editor !== editor) return;
      this.update(cx);
      this.auto.typed(cx);
    });
    editor.on("blur", (_e, cx) => {
      if (this.editor !== editor) return;
      keepCursor(this.key, editor);
      if (this.note) cx.spawn((cx) => this.auto.run(cx));
    });
    this.editor = editor;
  }

  // Opens the text just read, with the draft of an earlier edit on top.
  /** @param {string | null} text */
  open(text) {
    const stored = this.drafts.stored = readDraft();
    if (text === null && !stored && !this.note) {
      this.failure = { title: "This file no longer exists", kind: "failed" };
      shareFor(DIRTY, this.key, null);
      return;
    }
    const draft = stored?.text === text ? null : stored;
    this.restored = Boolean(draft) && !this.note; // a note saves its edits now
    this.gone = text === null;
    this.disk = draft?.base ?? text ?? "";
    this.conflict = !this.gone && this.disk !== text;
    this.crlf = isCrlf(this.disk);
    this.edit(draft?.text ?? text ?? "");
    restoreCursor(this.key, this.editor);
    this.title = noteTitle(this.editor.value());
    this.failure = null;
    this.host.opened();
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
  // brings back what a reload discards.
  /** @param {string} text */
  replace(text) {
    const { editor } = this, old = editor.value(), { start, end } = editor.selected_range();
    this.disk = text; // first, because replace() reports a change
    this.crlf = isCrlf(text);
    if (this.on) editor.set_value(text); // Herdr edits no read-only text
    else if (old !== text) {
      const { from, to, part, moved } = difference(old, text);
      editor.set_selected_range({ start: from, end: to });
      editor.replace(part);
      editor.set_selected_range({ start: moved(start), end: moved(end) });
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
      else this.failure = { title: "Cannot open this file", text: errorMessage(e), kind: "failed" };
    } finally {
      this.reading = false;
    }
    this.update(cx);
    // Edits of an earlier tab, or edits whose conflict is over.
    if (!this.saveError && !this.deleted()) this.auto.later(cx);
  }

  // Not over newer disk text or a read-only file: the notices offer these choices.
  /** @param {AsyncContext} cx */
  async saveSafely(cx) {
    if (!this.dirty || this.conflict || this.locked || this.closed) return;
    if (!this.modeKnown) {
      await this.checkMode(cx);
      if (this.locked || this.closed) return;
    }
    await this.save(cx);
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

  /** Takes the text on disk in place of the edits. @param {AsyncContext} cx */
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
    this.host.paint(cx);
  }

  /** What other views show of the file, such as its tab. @param {boolean} dirty */
  share(dirty) {
    shareFor(DIRTY, this.key, dirty || null);
    shareFor(TROUBLE, this.key, this.saveError || this.drafts.error ? "unsaved" : this.deleted() ? "deleted" : null);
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
      if (this.dirty) this.drafts.keepSoon({ base: this.disk, text: value }, () => this.edits(), (cx) => { if (!this.closed) this.host.paint(cx); }, cx);
      else {
        this.drafts.drop(cx);
        if (this.locked) this.modeKnown = false; // the next edit asks again
        this.restored = this.locked = false;
        if (!this.gone) this.saveError = "";
      }
    }
    if (this.dirty || this.deleted()) keepOpen(this.key); // the only copy of a text is no preview
    this.host.paint(cx);
  }

  /** What a draft has to keep. @returns {import("./draft.js").Draft | null} */
  edits() {
    return this.closed || !this.dirty ? null : { base: this.disk, text: this.value() };
  }

  // The tab, the pane or the app closes: 250 ms at most.
  /** @param {AsyncContext} cx */
  async close(cx) {
    const { editor } = this;
    this.closed = true;
    if (!editor) return;
    const text = this.value();
    keepCursor(this.key, editor);
    this.editor = null;
    editor.release();
    shareFor(TROUBLE, this.key, null);
    if (this.on) return;
    let error = "";
    if (text !== this.disk || this.saving !== null) {
      try {
        this.drafts.keep({ base: this.disk, text });
      } catch (e) {
        error = storageError(e);
      }
      await this.lastSave(text, cx);
    }
    const clean = text === this.disk;
    shareFor(DIRTY, this.key, clean ? null : true);
    if (clean) {
      this.drafts.drop(cx);
      return localStorage.flush();
    }
    await this.tellKept(error);
  }

  /** Lets a save on its way end, and does the one that this file does by itself. @param {string} text @param {AsyncContext} cx */
  async lastSave(text, cx) {
    const { saving } = this;
    // A save can be on its way, as after Cmd+S and Cmd+W. Its task may not
    // run again, so ask the disk.
    for (let i = 0; saving !== null && this.disk !== saving && i < 4; i++) {
      await cx.sleep(40);
      if (await this.read().catch(/** @returns {null} */ () => null) === saving) {
        this.disk = saving;
        this.gone = false;
      }
    }
    if (this.auto.counts() && text !== this.disk && !this.conflict && !this.locked && !(this.gone && !text)) {
      try {
        if (this.modeKnown || !await this.readOnly()) {
          await this.write(text, this.gone ? null : this.disk);
          this.disk = text;
        }
      } catch {
        // The draft is there.
      }
    }
    if (text !== this.disk && this.disk === saving) {
      try {
        this.drafts.keep({ base: this.disk, text }); // newer edits, now based on the saved text
      } catch {
        // The first draft is still there.
      }
    }
  }

  /** @param {string} error why the edits could not be kept, or "" */
  async tellKept(error) {
    const name = baseName(this.path);
    if (!error) {
      // A file that moves to another space opens there at once.
      if (!isMoving(this.key)) notify({
        level: "warning", title: `${name} has unsaved edits`, body: `They are kept. Click to open ${keyPlace(this.key)} again.`,
        action: { name: `workbench-tabs.reopen-file:${JSON.stringify(this.path)}` },
      });
      try {
        await localStorage.flush();
      } catch (e) {
        error = storageError(e);
      }
    }
    if (error) notify({ level: "error", title: `Cannot keep the unsaved edits of ${name}`, body: error });
  }
}
