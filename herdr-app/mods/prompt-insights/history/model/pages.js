// The pages of saved history: what each reply must have, and the order of the rows of all machines.
/** @typedef {"sessions" | "prompts"} View */
/** What a list shows. Without folders, it is those of all. @typedef {{machine: string, tool: string, folders: string[], q: string, days: number}} Scope */
/** @typedef {{machine: string, sourceKey: string, key: string, tool: string, profile: string, id: string, cwd: string, name: string, time: number, sessionRevision: string, role?: "user" | "assistant", turn?: string, at?: number, anchor?: string, byte?: number}} Selection */
/** @typedef {Selection & {prompts: number, messages: number, matched: number, stale: boolean, ordered: boolean, origin?: string, excerpt?: string, excerptAt?: number}} Row */
/** @typedef {{prompts: number, sessions: number}} Totals */
/** @typedef {{stale: number, unordered: number, withoutReplies: number, titleOnly: number}} Coverage */
/** @typedef {{counts: Totals & {projects: number}, tools: Record<string, Totals>, coverage: Coverage}} Summary */
/** @typedef {{revision: string, scope: string, offset: number}} Cursor */
/** @typedef {{rows: Row[], next?: Cursor}} Continuation */
/** @typedef {{machine: string, cursor?: Cursor, skip: number, revision?: string, rows?: Row[], next?: Cursor, pages?: Map<number, Continuation>}} Stream */
/** @typedef {{op: string, view: View, limit: number} & Record<string, unknown>} Query */

export const PAGE_SIZE = 30;

/** @returns {Summary} */
export const empty = () => ({
  counts: { prompts: 0, sessions: 0, projects: 0 }, tools: Object.create(null),
  coverage: { stale: 0, unordered: 0, withoutReplies: 0, titleOnly: 0 },
});

/** By the code that search.py gives. @type {Record<string, string>} */
const PROBLEMS = {
  changed: "The saved history changed. Try again.",
  upgrade: "The index of the history needs an upgrade. Refresh the history.",
  oversized: "This item is too large to show.",
  invalid: "The history gave no valid answer. Try again.",
};

/** Why a machine gave no page, in words for the user. */
export class PageError extends Error {
  /** @param {string} machine @param {string} [code] @param {ErrorOptions} [options] */
  constructor(machine, code = "", options) {
    super(PROBLEMS[code] ?? "Cannot read the saved history.", options);
    this.machine = machine;
    this.code = code;
  }
}

/** @param {unknown} value */
export const isText = (value) => typeof value === "string" && value !== "";
/** @param {number} n */
export const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
/** @param {Totals} item */
const isTotals = (item) => item && isCount(item.prompts) && isCount(item.sessions);
/** @param {string} machine @param {string} source @param {string} revision @param {string} view @param {number} at */
export const rowKey = (machine, source, revision, view, at) => JSON.stringify([machine, source, revision, view === "prompts" ? at : null]);

/** The reply to the next request of a stream, checked. @param {Stream} stream @param {Query} query @param {any} data @returns {Required<Pick<Stream, "rows" | "revision" | "next">> & { summary: Summary }} */
export function pageOf({ machine, cursor, revision, skip }, query, data) {
  const { counts, coverage, tools, rows, next } = data, invalid = () => new PageError(machine, "invalid");
  if (revision && revision !== data.revision) throw new PageError(machine, "changed");
  if (!isTotals(counts) || !isCount(counts.projects) || !tools || typeof tools !== "object" || !Object.values(tools).every(isTotals)
    || !coverage || !Object.keys(empty().coverage).every((k) => isCount(coverage[k]))
    || !isText(data.revision) || !Array.isArray(rows) || rows.length > query.limit
    // A stream goes on only where a row was.
    || revision && skip >= rows.length) throw invalid();
  const end = (cursor?.offset ?? 0) + rows.length;
  const prompts = query.view === "prompts", total = prompts ? counts.prompts : counts.sessions;
  if (end > total || !!next !== (end < total)) throw invalid();
  if (next && (!rows.length || next.offset !== end || next.revision !== data.revision || !isText(next.scope))) throw invalid();
  return {
    rows: rows.map(/** @param {Row} row */ (row) => {
      if (!row?.key || !row.sessionRevision || !Number.isSafeInteger(row.time)
        || prompts && (row.role !== "user" || !row.turn || !isCount(row.at))) throw invalid();
      const key = rowKey(machine, row.key, row.sessionRevision, query.view, row.at);
      return { ...row, machine, key, sourceKey: row.key };
    }),
    revision: data.revision, next, summary: { counts, tools, coverage },
  };
}

/** A host is already ordered by its stable keys. Compare only its head against the other hosts, including when a reply hit the byte cap early. @param {Stream} stream */
const latest = ({ rows, skip }) => rows[skip].time || -Infinity;

/** @param {Stream} a @param {Stream} b */
export function first(a, b) {
  const left = latest(a), right = latest(b);
  return (left === right ? a.machine < b.machine : left > right) ? a : b;
}
