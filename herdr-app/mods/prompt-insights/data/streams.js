// The pages of saved history of one machine, each checked, and their merge into one page of all machines.
import { request } from "../../../shared/sessions/request.js";

/** @import { Host, Pattern, Row, Summary, Totals, View } from "./metrics.js" */
/** @typedef {{revision: string, scope: string, offset: number}} Cursor */
/** @typedef {{rows: (Row | Pattern)[], next?: Cursor}} Continuation */
/** @typedef {{machine: string, cursor?: Cursor, skip: number, revision?: string, rows?: (Row | Pattern)[], next?: Cursor, pages?: Map<number, Continuation>}} Stream */
/** @typedef {{op: string, view: View | "examples", limit: number} & Record<string, unknown>} Query */

const CACHED_CONTINUATIONS = 8;

/** @returns {Summary} */
export const empty = () => ({
  counts: { prompts: 0, sessions: 0, projects: 0 }, tools: Object.create(null),
  coverage: { stale: 0, unordered: 0, withoutReplies: 0, titleOnly: 0 },
});

/** @param {string} machine "" is this Mac */
export const hostName = (machine) => machine || "This Mac";
/** @param {unknown} error */
export const code = (error) => error && typeof error === "object" && "code" in error ? error.code : "";
/** @param {unknown} error */
export function problem(error) {
  switch (code(error)) {
    case "changed": return "The saved history changed. Try again.";
    case "upgrade": return "The index of the history needs an upgrade. Refresh the history.";
    case "oversized": return "This item is too large to show.";
    case "invalid": return "The history gave no valid answer. Try again.";
    default: return "Cannot read the saved history.";
  }
}

/** @param {number} n */
const count = (n) => Number.isSafeInteger(n) && n >= 0;
/** @param {Totals} item */
const valid = (item) => item && count(item.prompts) && count(item.sessions);
/** @param {string} view */
export const grouped = (view) => view === "patterns" || view === "recommendations";
/** @param {string} machine @param {string} source @param {string} revision @param {string} view @param {number} at */
export const rowKey = (machine, source, revision, view, at) => JSON.stringify([machine, source, revision, view === "prompts" || view === "examples" ? at : null]);

/** @param {Pattern} row @param {string} machine @param {string} revision */
function patternRow(row, machine, revision) {
  if (!row?.key || !row.version || !row.name || !count(row.occurrences) || !count(row.sessions)
    || !count(row.independent) || row.sessions < 3 || row.sessions > row.occurrences || row.independent > row.sessions
    || typeof row.rule !== "string" || row.rule && row.independent < 3
    || !["", "useful", "dismissed"].includes(row.feedback)) throw { code: "invalid" };
  const key = JSON.stringify([machine, row.key, row.version]);
  return { ...row, machine, key, sourceKey: row.key, revision };
}

/** @param {Stream} stream @param {Query} query @returns {Promise<Summary>} */
export async function read(stream, query) {
  const { machine, cursor, revision, skip } = stream;
  const data = await request(machine, { ...query, cursor, revision });
  if (revision && revision !== data.revision) throw { code: "changed" };
  const { counts, coverage, tools, rows, next } = data;
  if (!valid(counts) || !count(counts.projects) || !tools || typeof tools !== "object" || !Object.values(tools).every(valid)
    || !coverage || !Object.keys(empty().coverage).every((k) => count(coverage[k]))
    || typeof data.revision !== "string" || !data.revision || !Array.isArray(rows) || rows.length > query.limit
    || (skip && skip >= rows.length)) throw { code: "invalid" };
  const end = (cursor?.offset ?? 0) + rows.length;
  const prompts = query.view === "prompts" || query.view === "examples";
  const total = grouped(query.view) ? counts.patterns : prompts ? counts.prompts : counts.sessions;
  if (!count(total) || query.view !== "overview" && (end > total || !!next !== (end < total))) throw { code: "invalid" };
  if (next && (!rows.length || next.offset !== end || next.revision !== data.revision
    || typeof next.scope !== "string")) throw { code: "invalid" };
  stream.rows = grouped(query.view) ? rows.map((row) => patternRow(row, machine, data.revision)) : rows.map(/** @param {Row} row */ (row) => {
    if (!row?.key || !row.sessionRevision || !Number.isSafeInteger(row.time)
      || prompts && (row.role !== "user" || !row.turn || !count(row.at))) throw { code: "invalid" };
    const key = rowKey(machine, row.key, row.sessionRevision, query.view, row.at);
    return { ...row, machine, key, sourceKey: row.key };
  });
  stream.revision = data.revision;
  stream.next = next;
  return { counts, tools, coverage };
}

/** @param {Host} host @param {Query} query */
export async function begin(host, query) {
  /** @type {Stream} */
  const stream = { machine: host.machine, skip: 0, pages: new Map() };
  try {
    const summary = await read(stream, query);
    return { host, stream, summary, error: "" };
  } catch (error) {
    if (code(error) === "changed") throw error;
    return { host, stream, summary: undefined, error: problem(error) };
  }
}

// A host is already ordered by its stable keys. Compare only its head
// against the other hosts, including when a reply hit the byte cap early.
/** @param {Stream} stream */
function priority(stream) {
  const row = stream.rows[stream.skip];
  return "independent" in row ? row.independent : row.time || -Infinity;
}

/** @param {Stream} a @param {Stream} b */
function first(a, b) {
  const left = priority(a), right = priority(b);
  return (left === right ? a.machine < b.machine : left > right) ? a : b;
}

// Each first page owns a bounded prefix of its revision. Reuse it on a
// background replay, but keep explicit page turns and retries on fresh reads.
/** @param {Stream} stream @param {Query} query @param {boolean} replay */
async function resumeStream(stream, query, replay) {
  const { cursor, pages } = stream;
  const saved = replay && cursor && pages?.get(cursor.offset);
  if (saved) {
    stream.rows = saved.rows;
    stream.next = saved.next;
    return;
  }
  await read(stream, query);
  if (!stream.rows.length) throw { code: "invalid" };
  if (cursor && pages && pages.size < CACHED_CONTINUATIONS) {
    pages.set(cursor.offset, { rows: stream.rows, next: stream.next });
  }
}

/** @param {Stream[]} streams @param {Query} query @param {() => boolean} current @param {boolean} replay */
export async function merge(streams, query, current, replay) {
  const rows = [];
  let blocked = "";
  while (streams.length && rows.length < query.limit) {
    const missing = streams.filter((s) => !s.rows);
    if (missing.length) {
      await Promise.all(missing.map(async (s) => {
        try {
          await resumeStream(s, query, replay);
        } catch (error) {
          if (rows.length && code(error) === "oversized") {
            blocked = `${hostName(s.machine)} · ${problem(error)}`;
            return;
          }
          throw { machine: s.machine, code: code(error) };
        }
      }));
      if (!current() || blocked) break;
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
