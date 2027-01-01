// The last selection of each file, for the next time that it opens. Not in localStorage, which has the draft and gets
// empty after each save.
import { setShared, shared } from "herdr";
import { nearest } from "../model/text.js";

/** @import { EditorState } from "gpui-base" */
/** The key of the file, and the start and end of the selection. @typedef {[string, number, number]} Cursor */

// Shared: the newest last.
const CURSORS = "workbench-editor.cursors";
const LIMIT = 200;

const cursors = () => {
  const saved = shared(CURSORS);
  return /** @type {Cursor[]} */ (Array.isArray(saved) ? saved : []);
};

/** @param {string} key @param {EditorState} editor */
export function keepCursor(key, editor) {
  const { start, end } = editor.selected_range(), all = cursors(), old = all.find((cursor) => cursor[0] === key);
  if (old ? old[1] === start && old[2] === end : !end) return;
  setShared(CURSORS, [...all.filter((cursor) => cursor !== old), [key, start, end]].slice(-LIMIT));
}

/** The file can be another one by now, so it stays inside its text. @param {string} key @param {EditorState} editor */
export function restoreCursor(key, editor) {
  const text = editor.value(), [, start, end] = cursors().find((cursor) => cursor[0] === key) ?? [];
  if (!Number.isInteger(start) || !Number.isInteger(end) || !end) return;
  editor.set_selected_range({ start: nearest(text, start), end: nearest(text, end) });
}
