#!/usr/bin/env node
// What an answer with rows must be, so that a list is never short without saying so.
import assert from "node:assert/strict";
import test from "node:test";
import { PageError, pageOf } from "../../../../../../herdr-app/mods/prompt-insights/history/model/pages.js";

const stream = { machine: "air", skip: 0 }, query = { op: "insights", view: "prompts", limit: 2 };
const row = { key: "s", sessionRevision: "rev", time: 5, role: "user", turn: "t", at: 0 }, totals = { prompts: 3, sessions: 2 };
const summary = { counts: { ...totals, projects: 1 }, tools: { codex: totals }, coverage: { stale: 0, unordered: 0, withoutReplies: 0, titleOnly: 0 } };
const next = { revision: "r1", offset: 2, scope: "x" }, reply = { ...summary, revision: "r1", rows: [row, { ...row, at: 1 }], next };
const read = (change = {}, from = {}, view = "prompts") => pageOf({ ...stream, ...from }, { ...query, view }, { ...reply, ...change });

test("each row gets its machine and a key of its own, a session one for all its prompts", () => {
  const { rows, ...rest } = read();
  assert.deepEqual(rest, { revision: "r1", next, summary });
  assert.deepEqual(rows.map(({ machine, sourceKey, key }) => [machine, sourceKey, key]), [["air", "s", '["air","s","rev",0]'], ["air", "s", '["air","s","rev",1]']]);
  const session = { key: "s", sessionRevision: "rev", time: 0 };
  assert.equal(read({ rows: [session], next: { ...next, offset: 1 } }, {}, "sessions").rows[0].key, '["air","s","rev",null]');
  assert.equal(read({ rows: [row], next: null }, { revision: "r1", cursor: next }).rows.length, 1, "the last page");
});

test("one wrong field is enough to refuse an answer", () => {
  /** @returns the code of the error */
  const code = (...args) => {
    try { read(...args); } catch (error) {
      assert.ok(error instanceof PageError && error.machine === "air");
      return error.code;
    }
    return "";
  };
  const withRow = (change) => ({ rows: [row, { ...row, ...change }] });
  for (const change of [
    { counts: null }, { counts: totals }, ...[{ prompts: -1 }, { sessions: 1.5 }, { projects: "1" }].map((change) => ({ counts: { ...summary.counts, ...change } })),
    { tools: null }, { tools: 1 }, { tools: { codex: null } }, { tools: { codex: { prompts: 1 } } }, { tools: { codex: { sessions: 1 } } },
    { coverage: null }, { coverage: { ...summary.coverage, stale: undefined } }, { revision: "" }, { revision: 1 },
    { rows: null }, { rows: [row, row, row], next: null }, { rows: [], next: { ...next, offset: 0 } }, { next: null },
    ...[{ offset: 1 }, { revision: "r2" }, { scope: "" }, { scope: 5 }].map((change) => ({ next: { ...next, ...change } })),
    { counts: { ...summary.counts, prompts: 1 }, next: null }, { counts: { ...summary.counts, prompts: 2 } },
    ...[{ key: "" }, { sessionRevision: "" }, { time: "5" }, { role: "assistant" }, { turn: "" }, { at: -1 }].map(withRow), { rows: [row, null] },
  ]) assert.equal(code(change), "invalid", JSON.stringify(change));
  assert.equal(code({}, { revision: "r0" }), "changed");
  assert.equal(code({}, { revision: "r1", skip: 2 }), "invalid", "a list goes on only where a row was");
  assert.equal(code({}, { revision: "r1", skip: 1 }), "");
});
