// Proves for each reply that it is still the same message of the saved session, with all of its text.
import { isCount, isText } from "./pages.js";

/** @import { EditorState } from "gpui-base" */
/** @import { Selection } from "./pages.js" */
/** @typedef {{at: number, role: string, turn: string, anchor: string, start: number, end: number, total: number, text: string, origin?: string | null}} Message */
/** @typedef {{offset: number, byte: number, reverse: boolean, binding: string}} Cursor */
/** @typedef {{at: number, cursor?: Cursor, stale?: boolean, copy?: boolean}} Position */
/** @typedef {{messageCount: number, promptCount: number, ordered: boolean, stale: boolean, prev?: Cursor, next?: Cursor}} Coverage */
/** @typedef {Coverage & {key: string, sessionRevision: string, offset: number, messages: Message[]}} Reply */
/** @typedef {Coverage & {message?: Message, index?: number, editor?: EditorState}} Page */

// The most bytes of one reply.
const PART = 64 * 1024, COPY_PART = 1024 * 1024;
/** The history has another text now, or the reply is not whole. */
export class InvalidRead extends Error {}

/** Where in the text the byte of the message is, or -1. Search counts the bytes of UTF-8, and the editor the units of UTF-16. @param {Message} message @param {number} byte */
function matchIndex({ text, start, end }, byte) {
  let offset = start, index = 0, match = -1;
  for (const char of text) {
    if (offset === byte) match = index;
    const n = char.codePointAt(0);
    offset += n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
    index += char.length;
  }
  if (offset !== end) throw new InvalidRead("Part of its text is missing.");
  return match;
}

/** @param {Message} a @param {Message | Selection} b */
const sameTurn = (a, b) => a.at === b.at && a.role === b.role && a.turn === b.turn && a.anchor === b.anchor;

/** Whether the cursor goes on at this edge of the part. @param {Cursor} cursor @param {number} at @param {number} byte @param {boolean} reverse */
const goesOn = (cursor, at, byte, reverse) => cursor?.offset === at && cursor.byte === byte && cursor.reverse === reverse && isText(cursor.binding);

/** @param {Reply} data @param {Selection} row @param {Position} position @param {Message} [previous] the part that the cursor goes on from @returns {Page} */
export function verifiedPage(data, row, { at, cursor, copy }, previous) {
  const { key, sessionRevision, messageCount, promptCount, ordered, stale, messages, offset, prev, next } = data;
  if (key !== row.sourceKey || sessionRevision !== row.sessionRevision) throw new InvalidRead("The saved session changed.");
  if (!isCount(messageCount) || !isCount(promptCount) || promptCount > messageCount || typeof ordered !== "boolean" || typeof stale !== "boolean"
    || offset !== at || !Array.isArray(messages) || messages.length !== (messageCount ? 1 : 0)) throw Error("Invalid session");
  const coverage = { messageCount, promptCount, ordered, stale }, hit = Boolean(row.turn);
  // Only the title was saved.
  if (!messageCount && !hit) return coverage;
  const m = messages[0];
  if (hit && row.at === at && !(m && sameTurn(m, row))) throw new InvalidRead("The selected message changed.");
  if (at >= messageCount || at !== m.at || !["user", "assistant"].includes(m.role) || !isText(m.turn) || !isText(m.anchor)
    || typeof m.text !== "string" || ![m.start, m.end, m.total].every(isCount)
    || m.end <= m.start || m.end > m.total || m.end - m.start > (copy ? COPY_PART : PART)
    || m.start && !goesOn(prev, at, m.start, true) || m.end < m.total && !goesOn(next, at, m.end, false)
    || cursor && (!sameTurn(m, previous) || previous.total !== m.total
      || (cursor.reverse ? m.end !== previous.start : m.start !== previous.end))) throw new InvalidRead("Part of its text is missing.");
  const index = matchIndex(m, row.at === at ? row.byte ?? 0 : 0);
  if (!cursor && index < 0) throw Error("Missing match");
  return { ...coverage, message: m, prev, next, index };
}
