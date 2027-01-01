// Reads the messages of a saved session. The history can change at any time, so each answer is checked first.
import { request } from "../../../../shared/sessions/request.js";
import { verifiedPage } from "../model/messages.js";
import { isCount } from "../model/pages.js";

/** @import { Selection } from "../model/pages.js" */
/** @import { Message, Page, Position } from "../model/messages.js" */

/** One message, or a part of a long one. @param {Selection} row @param {Position} position @param {Message} [previous] the part that the cursor of `position` goes on from @returns {Promise<Page>} */
export async function readMessage(row, position, previous) {
  const { at, cursor, copy } = position, hit = Boolean(row.role);
  if (!row.sessionRevision || !row.sourceKey || hit && !(row.turn && row.anchor && isCount(row.at))) throw Error("Missing saved message identity");
  // A jump changes the offset, never the original hit's identity. The helper
  // verifies that identity again, including when following a fragment cursor.
  const target = hit ? { at: row.at, role: row.role, turn: row.turn, anchor: row.anchor, byte: row.byte } : {};
  const reply = await request(row.machine, {
    op: "read", key: row.sourceKey, sessionRevision: row.sessionRevision, ...target, limit: 1,
    single: hit && at === row.at, offset: cursor || at === (row.at ?? 0) ? undefined : at, cursor, copy,
  });
  return verifiedPage(reply, row, position, previous);
}

/** The whole text of a prompt. @param {Selection} row @param {() => boolean} wanted whether somebody still waits */
export async function readPrompt(row, wanted) {
  const { at } = row;
  let text = "", previous, cursor;
  do {
    const { message, next } = await readMessage(row, { at, cursor, copy: true }, previous);
    text += message.text;
    previous = message;
    cursor = next;
  } while (cursor && wanted());
  // Another search can replace the session before the last part comes.
  if (wanted()) await readMessage(row, { at });
  return text;
}
