// The file whose diff shows below the list of files.
import { errorMessage } from "../../../../shared/errors.js";
import { readFile } from "../data/diff.js";
import { withMarks } from "../model/marks.js";
import { cutLines, diffRows, measure } from "../model/rows.js";

/** @import { At } from "../../data/git.js" */
/** @import { File } from "../../model/status.js" */

const LIMIT = 1500; // lines

export class Preview {
  /** The key of the file. @type {string | null} */
  open = null;
  closed = false; // by the user
  /** @type {string[]} */
  lines = [];
  /** Why there are no lines. */
  note = "";
  mismatch = false; // the index is not the one of the list any more
  rows = diffRows([]);
  size = measure([]);

  leave() {
    this.open = null;
    this.closed = false;
    this.set();
  }

  /** Shows this file. The one that shows closes. @param {string} key */
  toggle(key) {
    this.open = this.open === key ? null : key;
    this.closed = !this.open;
    this.set();
  }

  /** Stays at the file in a new list. A file that got staged or unstaged stays open, and the first one shows until the user picks another. @param {File[]} files */
  follow(files) {
    if (this.open && !files.some((file) => file.key === this.open)) {
      const path = this.open.slice(this.open.indexOf(":") + 1);
      this.open = files.find((file) => file.path === path)?.key ?? null;
      this.set();
    }
    if (!this.open && !this.closed && files.length) this.open = files[0].key;
  }

  /** The same `rows` mean the same diff, so they stay if nothing changed. @param {string[]} [lines] @param {{ note?: string, conflict?: boolean, mismatch?: boolean }} [more] */
  set(lines = [], { note = "", conflict = false, mismatch = false } = {}) {
    this.note = note;
    this.mismatch = mismatch;
    if (lines.length === this.lines.length && lines.every((line, i) => line === this.lines[i])) return;
    this.lines = lines;
    this.rows = conflict ? withMarks(diffRows(lines)) : diffRows(lines);
    this.size = measure(this.rows);
  }

  /** @param {At} at @param {File} file @param {() => boolean} current whether the user still looks at this file */
  async load(at, file, current) {
    try {
      const { lines, note, mismatch } = await readFile(at, file, LIMIT);
      if (current()) this.set(cutLines(lines, LIMIT), { note, mismatch, conflict: file.status === "!" });
    } catch (e) {
      if (current()) this.set([], { note: `Cannot show this diff. ${errorMessage(e)}` });
    }
  }
}
