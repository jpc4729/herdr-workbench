// Reads the saved history of each machine, and merges the machines into one page.
import { request } from "../../../../shared/sessions/request.js";
import { PageError, first, pageOf } from "../model/pages.js";

/** @import { Query, Row, Stream } from "../model/pages.js" */

const CACHED_CONTINUATIONS = 8;

/** Gives the stream its next page. Each error of it is a PageError. @param {Stream} stream @param {Query} query */
async function read(stream, query) {
  const { machine, cursor, revision } = stream;
  const reply = await request(machine, { ...query, cursor, revision }).catch((cause) => { throw new PageError(machine, cause.code, { cause }); });
  const { summary, ...page } = pageOf(stream, query, reply);
  Object.assign(stream, page);
  return summary;
}

/** The first page of a machine. @param {string} machine @param {Query} query */
export async function begin(machine, query) {
  /** @type {Stream} */
  const stream = { machine, skip: 0, pages: new Map() };
  try {
    const summary = await read(stream, query);
    return { stream, summary, error: "" };
  } catch (error) {
    return { stream, summary: undefined, error: /** @type {PageError} */ (error).message };
  }
}

/** Each first page owns a bounded prefix of its revision. Reuse it on a background replay, but keep explicit page turns and retries on fresh reads. @param {Stream} stream @param {Query} query @param {boolean} replay */
async function resumeStream(stream, query, replay) {
  const { cursor, pages } = stream;
  const saved = replay && cursor && pages?.get(cursor.offset);
  if (saved) {
    stream.rows = saved.rows;
    stream.next = saved.next;
    return;
  }
  await read(stream, query);
  if (cursor && pages && pages.size < CACHED_CONTINUATIONS) {
    pages.set(cursor.offset, { rows: stream.rows, next: stream.next });
  }
}

/** The next page of all machines. @param {Stream[]} streams @param {Query} query @param {() => boolean} current whether somebody still waits @param {boolean} replay */
export async function merge(streams, query, current, replay) {
  /** @type {Row[]} */
  const rows = [];
  /** Why the rows end here. @type {PageError | null} */
  let blocked = null;
  while (current() && !blocked && streams.length && rows.length < query.limit) {
    const unread = streams.filter((s) => !s.rows);
    if (unread.length) {
      await Promise.all(unread.map(async (s) => {
        try {
          await resumeStream(s, query, replay);
        } catch (error) {
          const failure = /** @type {PageError} */ (error);
          if (!rows.length || failure.code !== "oversized") throw error;
          blocked = failure;
        }
      }));
      continue;
    }
    const stream = streams.reduce(first);
    rows.push(stream.rows[stream.skip++]);
    if (stream.skip < stream.rows.length) continue;
    if (!stream.next) streams.splice(streams.indexOf(stream), 1);
    else {
      stream.cursor = stream.next;
      stream.skip = 0;
      stream.rows = undefined;
    }
  }
  return { rows, blocked };
}
