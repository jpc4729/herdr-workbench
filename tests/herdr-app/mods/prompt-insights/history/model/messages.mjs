#!/usr/bin/env node
// What an answer about a message must be, so that no other text ever shows in its place.
import assert from "node:assert/strict";
import test from "node:test";
import { verifiedPage } from "../../../../../../herdr-app/mods/prompt-insights/history/model/messages.js";

// The middle part of a long prompt. The match begins at its bird, which has 4 bytes and 2 units of the editor.
const row = { sourceKey: "key", sessionRevision: "rev", at: 3, role: "user", turn: "t", anchor: "a", byte: 5 };
const message = { at: 3, role: "user", turn: "t", anchor: "a", text: "x🐦é", start: 4, end: 11, total: 20 };
const prev = { offset: 3, byte: 4, reverse: true, binding: "before" }, next = { offset: 3, byte: 11, reverse: false, binding: "after" };
const reply = { key: "key", sessionRevision: "rev", messageCount: 9, promptCount: 4, ordered: true, stale: false, offset: 3, messages: [message], prev, next };
const coverage = { messageCount: 9, promptCount: 4, ordered: true, stale: false };
const check = (change = {}, position = { at: 3 }, { from = row, previous } = {}) => verifiedPage({ ...reply, ...change }, from, position, previous);
/** A reply with another message. */
const said = (change) => ({ messages: [{ ...message, ...change }] });
/** A whole message of this size. */
const long = (size) => ({ ...said({ text: "x".repeat(size), start: 0, end: size, total: size }), prev: null, next: null });

test("a part shows with its match, and the next and the last part follow it without a gap", () => {
  assert.deepEqual(check(), { ...coverage, message, prev, next, index: 1 });
  const later = { ...message, text: "y".repeat(9), start: 11, end: 20 }, earlier = { ...message, text: "zzzz", start: 0, end: 4 };
  assert.equal(check({ messages: [later], prev: { ...prev, byte: 11 }, next: null }, { at: 3, cursor: next }, { previous: message }).index, -1);
  assert.equal(check({ messages: [earlier], prev: null, next: { ...next, byte: 4 } }, { at: 3, cursor: prev }, { previous: message }).message, earlier);
  const other = { ...long(5), offset: 7 };
  Object.assign(other.messages[0], { at: 7, role: "assistant", turn: "u", anchor: "b" });
  assert.equal(check(other, { at: 7 }).index, 0, "another message of the session has no match");
  assert.deepEqual(check({ messageCount: 0, promptCount: 0, messages: [], offset: 0 }, { at: 0 }, { from: { sourceKey: "key", sessionRevision: "rev" } }),
    { ...coverage, messageCount: 0, promptCount: 0 }, "only a title was saved");
  for (const [size, copy] of [[65536, false], [1048576, true]]) {
    assert.equal(check(long(size), { at: 3, copy }).message.total, size);
    assert.throws(() => check(long(size + 1), { at: 3, copy }));
  }
});

test("one wrong field is enough to refuse an answer", () => {
  for (const change of [
    { key: "other" }, { sessionRevision: "new" }, { messageCount: -1, promptCount: 0 }, { messageCount: 9.5 }, { messageCount: 3, promptCount: 1 }, { promptCount: -1 }, { promptCount: 10 },
    { ordered: undefined }, { stale: undefined }, { offset: 2 }, { messages: null }, { messages: [] }, { messages: [message, message] }, { messageCount: 0, promptCount: 0, messages: [] },
    ...[{ at: 2 }, { role: "assistant" }, { turn: "u" }, { anchor: "b" }, { text: undefined }, { text: "x🐦e" }, { start: 5 }, { start: -1 }, { start: 11 }, { end: 10 }, { end: 21 }, { total: 20.5 }, { total: 10 }].map(said),
    ...[{ offset: 2 }, { byte: 5 }, { reverse: false }, { binding: "" }, { binding: 7 }].map((change) => ({ prev: { ...prev, ...change } })), { prev: null },
    ...[{ offset: 4 }, { byte: 12 }, { reverse: true }, { binding: "" }].map((change) => ({ next: { ...next, ...change } })), { next: null },
  ]) assert.throws(() => check(change), undefined, JSON.stringify(change));
  // Another message than the one that the search found has nothing to compare with, and it begins at its start.
  const other = { at: 3 }, from = { ...row, at: 5 }, whole = long(5);
  check(whole, other, { from });
  for (const change of [{ role: "system" }, { turn: "" }, { turn: 5 }, { anchor: "" }, { anchor: null }, { at: 2 }]) {
    assert.throws(() => check({ messages: [{ ...whole.messages[0], ...change }], prev: null, next: null }, other, { from }), undefined, JSON.stringify(change));
  }
  assert.throws(() => check({}, other, { from }), undefined, "a part without its start");
  assert.throws(() => check({ messageCount: 0, promptCount: 0, messages: [] }, other, { from }), undefined, "no message any more");
  assert.throws(() => check({}, { at: 3 }, { from: { ...row, byte: 6 } }), undefined, "the match is inside of a letter");
});

test("a part must go on from the one before", () => {
  const later = { ...message, text: "y".repeat(9), start: 11, end: 20 }, answer = { messages: [later], prev: { ...prev, byte: 11 }, next: null };
  for (const change of [{ at: 2 }, { role: "assistant" }, { turn: "u" }, { anchor: "b" }, { total: 21 }, { end: 10 }]) {
    assert.throws(() => check(answer, { at: 3, cursor: next }, { previous: { ...message, ...change } }), undefined, JSON.stringify(change));
  }
  assert.throws(() => check(answer, { at: 3, cursor: prev }, { previous: message }), undefined, "the other way");
});
