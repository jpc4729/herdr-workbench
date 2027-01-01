// The saves that nobody asks for: a note always saves by itself, and another file does if the person chose it.
import { setShared, shared } from "herdr";
import { AUTOSAVE } from "../../../shared/window/files/shared-keys.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { OpenFile } from "./file.js" */

const NOTE_DELAY = 500;
const FILE_DELAY = 1000; // without typing
export const BUSY_DELAY = 100;

export class AutoSave {
  waits = false;
  touched = false; // the person typed since the last save
  typedAt = 0;

  /** @param {OpenFile} file */
  constructor(file) {
    this.file = file;
  }

  /** Turn it on or off for all files. Edits that wait here are saved too. @param {Context} cx */
  toggle(cx) {
    setShared(AUTOSAVE, !shared(AUTOSAVE));
    this.touched = this.file.dirty;
    this.later(cx);
  }

  /** The person changed the text. @param {Context} cx */
  typed(cx) {
    this.touched = this.file.dirty;
    this.typedAt = Date.now();
    if (this.file.gone) cx.spawn((cx) => this.run(cx)); // the first character creates the note
    else this.later(cx);
  }

  // A note always does. Another file does after new typing, so that the person can
  // still drop edits that came back, and not when it was deleted on disk.
  counts() {
    const { note, on, gone } = this.file;
    return Boolean(note) || (Boolean(shared(AUTOSAVE)) && !on && !gone && this.touched);
  }

  // How long ago the person stopped typing counts only for a file.
  quietIn() {
    return this.file.note ? 0 : this.typedAt + FILE_DELAY - Date.now();
  }

  /** @param {Context} cx */
  later(cx) {
    if (!this.counts() || !this.file.dirty || this.waits) return;
    this.waits = true;
    cx.timer.after(this.file.note ? NOTE_DELAY : Math.max(this.quietIn(), BUSY_DELAY), (cx) => {
      this.waits = false;
      if (this.quietIn() > 0) this.later(cx);
      else cx.spawn((cx) => this.run(cx));
    });
  }

  /** @param {AsyncContext} cx */
  async run(cx) {
    const { file } = this;
    if (!this.counts() || file.closed) return;
    if (file.busy) return this.later(cx);
    await file.saveSafely(cx);
    if (!file.saveError && !file.closed && !file.conflict && !file.locked) this.later(cx); // typed during the save
  }
}
