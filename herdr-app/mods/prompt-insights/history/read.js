// Reads the messages of a saved session, and proves for each reply that it is still the same message.
import { request } from "../../../shared/sessions/request.js";

/** @import { EditorState } from "gpui-base" */
/** @import { Selection } from "../data/metrics.js" */
/** @typedef {{at: number, role: string, turn: string, anchor: string, start: number, end: number, total: number, text: string, origin?: string | null}} Message */
/** @typedef {{offset: number, byte: number, reverse: boolean, binding: string}} Cursor */
/** @typedef {{at: number, cursor?: Cursor, stale?: boolean, copy?: boolean}} Position */
/** @typedef {{messageCount: number, promptCount: number, ordered: boolean, stale: boolean, prev?: Cursor, next?: Cursor}} Coverage */
/** @typedef {Coverage & {key: string, sessionRevision: string, offset: number, messages: Message[], more?: boolean}} Reply */
/** @typedef {Coverage & {message?: Message, index?: number, editor?: EditorState}} Page */

const COPY_CHUNK = 1024 * 1024;
/** The history has another text now, or the reply is not whole. */
export class InvalidRead extends Error {}

// Search uses UTF-8 byte offsets. The editor selects UTF-16 code units.
/** @param {Message} message @param {number} byte */
function matchIndex({ text, start, end }, byte) {
  let offset = start, index = 0, match = -1;
  for (const char of text) {
    if (offset === byte) match = index;
    const n = char.codePointAt(0);
    if (n >= 0xd800 && n <= 0xdfff) throw new InvalidRead("Part of its text cannot be read.");
    offset += n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
    index += char.length;
  }
  if (offset !== end) throw new InvalidRead("Part of its text is missing.");
  return match;
}

/** @param {Message} a @param {Pick<Message, "role" | "turn" | "anchor" | "at"> | Selection} b */
export const sameTurn = (a, b) => a.at === b.at && a.role === b.role && a.turn === b.turn && a.anchor === b.anchor;

/** @param {Cursor} cursor @param {number} at @param {number} byte @param {boolean} reverse */
const boundary = (cursor, at, byte, reverse) => cursor?.offset === at && cursor.byte === byte
  && cursor.reverse === reverse && typeof cursor.binding === "string" && cursor.binding.length > 0;

/** @param {Selection} row @param {Position} position @returns {Promise<Reply>} */
export async function read(row, { at, cursor, copy }) {
  const hit = row.turn != null;
  if (!row.sessionRevision || !row.sourceKey || (row.role && !hit)
    || (hit && (!row.turn || !row.role || !row.anchor || !Number.isSafeInteger(row.at)))) {
    throw Error("Missing saved message identity");
  }
  // A jump changes the offset, never the original hit's identity. The helper
  // verifies that identity again, including when following a fragment cursor.
  const target = hit ? { at: row.at, role: row.role, turn: row.turn, anchor: row.anchor, byte: row.byte } : {};
  return request(row.machine, {
    op: "read", key: row.sourceKey, sessionRevision: row.sessionRevision, ...target, limit: 1,
    single: hit && at === row.at, offset: cursor || at === (row.at ?? 0) ? undefined : at, cursor, copy,
  });
}

/** @param {Reply} data @param {Selection} row @param {Position} position @param {Message} previous @returns {Page} */
export function verifiedPage(data, row, { at, cursor, copy }, previous) {
  const { key, sessionRevision, messageCount, promptCount, ordered, stale, messages, offset, prev, next } = data;
  if (key !== row.sourceKey || sessionRevision !== row.sessionRevision) throw new InvalidRead("The saved session changed.");
  if (!Array.isArray(messages)
    || !Number.isSafeInteger(messageCount) || messageCount < 0 || !Number.isSafeInteger(promptCount)
    || promptCount < 0 || promptCount > messageCount || typeof ordered !== "boolean" || typeof stale !== "boolean"
    || offset !== at || messages.length !== (messageCount ? 1 : 0)) throw Error("Invalid session");
  const coverage = { messageCount, promptCount, ordered, stale };
  if (!messageCount && !row.turn && at === 0 && !cursor) return coverage;
  const m = messages[0];
  if (row.turn && row.at === at && (!m || !sameTurn(m, row))) throw new InvalidRead("The selected message changed.");
  if (!m || at >= messageCount || at !== m.at || !["user", "assistant"].includes(m.role)
    || typeof m.turn !== "string" || !m.turn || typeof m.anchor !== "string" || !m.anchor
    || typeof m.text !== "string" || ![m.start, m.end, m.total].every(Number.isSafeInteger)
    || m.start < 0 || m.end <= m.start || m.end > m.total || m.end - m.start > (copy ? COPY_CHUNK : 65536)
    || (m.start && !boundary(prev, at, m.start, true)) || (m.end < m.total && !boundary(next, at, m.end, false))
    || (cursor && (!sameTurn(m, previous) || previous.total !== m.total
      || (cursor.reverse ? m.end !== previous.start : m.start !== previous.end)))) throw new InvalidRead("Part of its text is missing.");
  const byte = row.at === at ? row.byte ?? 0 : 0;
  const index = matchIndex(m, byte);
  if (!cursor && index < 0) throw Error("Missing match");
  return { ...coverage, message: m, prev, next, index };
}
