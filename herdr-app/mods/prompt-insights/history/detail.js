// The open prompt or session: which message shows, the step to the whole session and back, and the copy of a prompt.
import { InputState } from "gpui-base";
import { machines } from "herdr";
import { readerState } from "../view/ui.js";
import { InvalidRead, read, sameTurn, verifiedPage } from "./read.js";

/** @import { Context } from "gpui-kit" */
/** @import { EditorState } from "gpui-base" */
/** @import { Selection } from "../data/metrics.js" */
/** @import { UI } from "../view/ui.js" */
/** @import { Cursor, Message, Page, Position } from "./read.js" */

// A UTF-8 turn can take twice its byte count in JS before the native clipboard copy.
const COPY_MIB = 8;

/** @param {InputState | EditorState} state */
function release(state) {
  state?.blur();
  state?.release();
}

export class Detail {
  /** @type {Selection} */
  row;
  /** @type {Page} */
  page;
  /** @type {Page} */
  origin;
  /** @type {Position} */
  loading;
  /** @type {symbol} */
  check;
  /** @type {Position} */
  failed;
  /** @type {InputState} */
  jump;
  /** @type {EditorState} */
  labels;
  /** @type {{text: string}} */
  copying;
  copyStatus = "";
  prompt = false;
  invalid = false;

  get pending() {
    return !!(this.loading || this.check);
  }

  /** @param {Context} cx @param {Selection} row @param {string} view */
  open(cx, row, view) {
    this.close();
    this.row = row;
    this.prompt = view === "prompts";
    const field = this.jump = InputState.new();
    field.on("submit", (_event, cx) => {
      if (this.jump === field) { this.submit(cx); cx.notify(); }
    });
    this.load(cx, { at: row.at ?? 0 });
  }

  close() {
    this.resetCopy();
    release(this.jump);
    release(this.labels);
    release(this.page?.editor);
    if (this.origin !== this.page) release(this.origin?.editor);
    this.labels = this.jump = this.row = null;
    this.page = this.origin = null;
    this.loading = this.failed = null;
    this.check = null;
  }

  /** @param {Context} cx @param {UI} ui */
  back(cx, ui) {
    if (this.labels) {
      release(this.labels);
      this.labels = null;
      ui.focus("detail-labels");
      cx.notify();
      return true;
    }
    if (!this.origin || this.failed) return false;
    this.resetCopy();
    if (this.page !== this.origin) release(this.page.editor);
    this.loading = null;
    this.page = this.origin;
    this.origin = null;
    this.prompt = true;
    this.invalid = false;
    this.jump.set_value("");
    ui.focus("context");
    cx.notify();
    return true;
  }

  /** The prompt in its session. Back returns to it. */
  showSession() {
    this.resetCopy();
    this.origin = this.page;
    this.prompt = false;
  }

  /** @param {Context} cx @param {Position} position */
  load(cx, position) {
    if (this.pending || !this.row) return;
    this.resetCopy();
    const row = this.row;
    this.invalid = false;
    delete position.stale;
    this.loading = position;
    cx.spawn(async (cx) => {
      if (this.loading !== position) return;
      try {
        const data = await read(row, position);
        if (this.loading !== position) return;
        const page = verifiedPage(data, row, position, this.page?.message);
        if (position.stale !== undefined) page.stale = position.stale;
        if (page.message) {
          page.editor = readerState(page.message.text);
          if (page.index > 0) page.editor.set_selected_range({ start: page.index, end: page.index });
        }
        if (this.page !== this.origin) release(this.page?.editor);
        this.page = page;
        this.failed = null;
      } catch {
        if (this.loading !== position) return;
        this.failed = position;
      }
      this.loading = null;
      cx.notify();
    });
  }

  // A refresh can delete a result outside the visible list. Recheck its
  // original anchor without replacing the editor or its scroll position.
  /** @param {Context} cx */
  verify(cx) {
    const row = this.row, position = { at: row.at ?? 0 };
    const token = this.check = Symbol();
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled, because the history was read again";
    }
    cx.spawn(async (cx) => {
      try {
        const data = await read(row, position);
        if (this.check !== token || this.row !== row) return;
        const { stale } = verifiedPage(data, row, position, undefined);
        if (this.loading) this.loading.stale = stale;
        if (this.page) this.page.stale = stale;
        if (this.origin) this.origin.stale = stale;
      } catch {
        if (this.check !== token || this.row !== row) return;
        this.resetCopy();
        this.loading = null;
        this.failed = position;
      }
      this.check = null;
      cx.notify();
    });
  }

  resetCopy() {
    // Release the accumulated text even if a cancelled request is still in flight.
    if (this.copying) this.copying.text = "";
    this.copying = null;
    this.copyStatus = "";
  }

  /** @param {Selection} target @param {number} total @param {{text: string}} copy */
  async readCopy(target, total, copy) {
    /** @type {Message} */
    let previous;
    /** @type {Cursor} */
    let cursor;
    do {
      if (this.copying !== copy) return;
      const position = { at: target.at, cursor, copy: true };
      const data = await read(target, position);
      if (this.copying !== copy) return;
      const { message, next } = verifiedPage(data, target, position, previous);
      if (message.total !== total || !!next !== (message.end < total)
        || (data.more !== undefined && data.more !== !!next)) throw new InvalidRead("The length of the prompt changed.");
      copy.text += message.text;
      previous = message;
      cursor = next;
    } while (cursor);
  }

  /** @param {Context} cx @param {Page} page */
  copyPrompt(cx, page) {
    if (this.page !== page || this.pending || this.failed || this.labels || page.message.role !== "user") return;
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled";
      return;
    }
    const { at, turn, anchor, total } = page.message;
    if (total > COPY_MIB * 1024 * 1024) {
      this.copyStatus = `Cannot copy more than ${COPY_MIB} MiB. You can still read all of it here.`;
      return;
    }
    // In Sessions the visible turn may differ from the original search hit.
    /** @type {Selection} */
    const target = { ...this.row, at, turn, anchor, role: "user", byte: 0 };
    const copy = this.copying = { text: "" };
    this.copyStatus = "";
    cx.spawn(async (cx) => {
      let writing = false;
      try {
        await this.readCopy(target, total, copy);
        if (this.copying !== copy) return;
        // The last fragment can arrive after another search replaced the session.
        const position = { at };
        const data = await read(target, position);
        if (this.copying !== copy) return;
        const { message } = verifiedPage(data, target, position, undefined);
        if (message.total !== total || this.page !== page || this.row.machine !== target.machine
          || this.row.sourceKey !== target.sourceKey || this.row.sessionRevision !== target.sessionRevision
          || !sameTurn(page.message, target)) {
          throw new InvalidRead("The selected prompt changed.");
        }
        if (!machines().some((m) => (m.name ?? "") === target.machine && m.layout === "ready")) {
          throw new InvalidRead("The machine is offline.");
        }
        writing = true;
        cx.write_to_clipboard(copy.text);
        this.copyStatus = "Prompt copied";
      } catch (error) {
        if (this.copying !== copy) return;
        if (error instanceof RangeError) this.copyStatus = "Not enough memory to copy. You can still read all of it here.";
        else if (writing) this.copyStatus = "Cannot write to the clipboard";
        else {
          this.failed = { at };
          this.copyStatus = error instanceof InvalidRead ? error.message : "The whole prompt could not be checked.";
        }
      } finally {
        if (this.copying === copy) {
          this.copying = null;
          copy.text = "";
          cx.notify();
        }
      }
    });
  }

  /** @param {Context} cx */
  submit(cx) {
    if (!this.page?.message || this.prompt || this.labels || this.failed || this.pending) return;
    const value = this.jump.value().trim(), number = Number(value);
    this.invalid = !/^\d+$/.test(value) || number < 1 || number > this.page.messageCount;
    if (this.invalid) return;
    this.jump.set_value("");
    if (number !== this.page.message.at + 1) this.load(cx, { at: number - 1 });
  }
}
