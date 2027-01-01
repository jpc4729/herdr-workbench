#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { fakeHerdr, focusHandle, inputState, text } from "../../../../support/herdr.mjs";

const app = {}, made = [], state = { new: (options) => made[made.push(inputState(options, app)) - 1] };
const { View, div } = fakeHerdr(app, { InputState: state, EditorState: state, machines: () => [{ name: "studio", layout: app.layout }], appHome: () => "/fixture/herdr-app", exec: (...args) => app.history(...args) });
const { Detail } = await import("../../../../../../herdr-app/mods/prompt-insights/history/state/detail.js");
const { drawDetail } = await import("../../../../../../herdr-app/mods/prompt-insights/history/view/detail.js");
const { UI } = await import("../../../../../../herdr-app/mods/prompt-insights/view/ui.js");

const row = {
  machine: "studio", key: "studio:session", sourceKey: "key", sessionRevision: "rev",
  name: "Release notes", tool: "claude", profile: "claude", cwd: "/repo", id: "session",
  ordered: true, stale: false, messages: 500, prompts: 500,
};
const hit = { ...row, at: 114, role: "user", anchor: "a114", turn: "t114", byte: 0 };
const message = (at, said = `Turn ${at + 1}`) => ({
  at, anchor: "a" + at, turn: "t" + at, role: "user", text: said,
  start: 0, end: Buffer.byteLength(said), total: Buffer.byteLength(said),
});
const page = (body, total = 500) => ({
  key: "key", sessionRevision: "rev", ordered: true, stale: false,
  messageCount: total, promptCount: total, messages: [body], offset: body.at,
});

function setup(read) {
  const detail = new Detail((id) => ui.focus(id)), requests = [], tasks = [];
  app.layout = "ready";
  made.length = 0;
  app.history = async (_cmd, args, { on }) => {
    requests.push({ ...JSON.parse(args.at(-1)), on });
    return { code: 0, stdout: JSON.stringify(await read(requests.at(-1))) };
  };
  const cx = {
    focus_handle: () => focusHandle(app),
    notify() {},
    writes: [],
    write_to_clipboard(text) { this.writes.push(text); },
    spawn(fn) { tasks.push(fn(cx)); },
  };
  const ui = new UI(cx), { controls } = ui;
  let width = 380;
  const frame = new (class extends View {
    render() {
      ui.begin();
      return detail.row ? drawDetail(detail, ui, width) : div();
    }
  })();
  function draw(wide = width) {
    if (wide !== width) cx.notify();
    width = wide;
    return text(frame.render(cx));
  }
  async function settle() {
    draw(); // as Herdr does before an answer comes
    while (tasks.length) await Promise.all(tasks.splice(0));
    return draw();
  }
  /** What the tab does for the user, which then draws. */
  const asks = (act) => (...args) => {
    const done = act(...args);
    cx.notify();
    return done;
  };
  const open = asks((row, view) => detail.open(cx, row, view)), verify = asks(() => detail.verify(cx)), back = asks(() => detail.back()), close = asks(() => detail.close());
  const press = asks((id) => controls.get(id).action(cx));
  async function click(id) {
    ui.focus(id);
    assert.ok(asks(() => ui.key({ key: "enter" }, cx))(), id);
    return settle();
  }
  async function jump(value) {
    const field = controls.get("jump").input;
    field.set_value(String(value));
    field.emit("submit", cx);
    return settle();
  }
  return { requests, controls, cx, ui, draw, settle, open, verify, back, close, press, click, jump, reader: () => controls.get("reader")?.input };
}

test("sessions use one-based indexed message positions and bounded jumps", async () => {
  for (const total of [1, 40, 100, 500]) {
    const s = setup(({ offset = 0 }) => page(message(offset), total));
    s.open({ ...row, messages: total, prompts: total }, "sessions");
    assert.match(await s.settle(), new RegExp(`1 of ${total}\\b`));
    assert.equal(s.controls.has("previous"), false);
    if (total > 1) {
      await s.click("next");
      assert.equal(s.reader().value(), "Turn 2");
      await s.click("previous");
      assert.equal(s.reader().value(), "Turn 1");
    }
    await s.jump(total);
    assert.equal(s.reader().value(), "Turn " + total);
    assert.equal(s.controls.has("next"), false);
    const n = s.requests.length;
    for (const value of [0, total + 1, -1, "", "1.5", "1e1", "9".repeat(100)]) {
      assert.match(await s.jump(value), new RegExp(`Enter.*1.*${total}\\b`));
      assert.equal(s.reader().value(), "Turn " + total);
    }
    assert.equal(s.requests.length, n);
    await s.jump(1);
    assert.equal(s.reader().value(), "Turn 1");
    assert.ok(s.requests.every((r) => r.op === "read" && r.limit === 1 && r.key === "key"
      && r.sessionRevision === "rev" && r.on === "studio"));
    s.close();
  }
});

test("the native reader preserves source, match and selection through resize, expansion and session navigation", async () => {
  const code = Array.from({ length: 300 }, (_, i) => `    line\t${i}`).join("\n");
  const text = "x".repeat(10_000) + "🐦 bold\n" + code;
  const s = setup(({ offset, at }) => page(offset === undefined ? message(at, text) : message(offset)));
  s.open({ ...hit, byte: 10005 }, "prompts");
  assert.match(await s.settle(), /Message 115 of 500/);
  const reader = s.reader();
  assert.equal(reader.value(), text);
  assert.equal(reader.options.readonly, true);
  assert.equal(reader.selected_range().start, 10003);
  reader.set_selected_range({ start: 10003, end: 10007 });
  s.cx.notify();
  s.ui.focus("reader");
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    s.draw(width);
    assert.equal(s.reader(), reader);
    assert.equal(s.ui.focused, "reader");
    assert.equal(s.ui.key({ key: "right" }, s.cx), false);
  }
  await s.click("detail-labels");
  assert.match(s.reader().value(), /Release notes/);
  s.ui.focus("reader");
  assert.equal(s.back(), true);
  assert.equal(s.ui.focused, "detail-labels");
  s.draw();
  assert.equal(s.reader(), reader);
  assert.match(await s.click("context"), /115 of 500/);
  assert.equal(s.ui.focused, "jump");
  await s.jump(500);
  assert.equal(s.reader().value(), "Turn 500");
  assert.equal(s.requests.at(-1).single, false, "the session around the prompt");
  assert.equal(s.back(), true);
  assert.equal(s.ui.focused, "context");
  assert.match(s.draw(), /115 of 500/);
  assert.equal(s.reader(), reader);
  assert.deepEqual(reader.selected_range(), { start: 10003, end: 10007 });
  assert.equal(s.back(), false);
  s.close();
  assert.ok(reader.released);
});

test("a late UTF-8 match reads contiguous fragments with the same verified target in both directions", async () => {
  const earlier = { offset: 114, byte: 65412, reverse: true, binding: "before" };
  const later = { offset: 114, byte: 65412, reverse: false, binding: "after" };
  const first = { ...message(114, "x".repeat(65412)), total: 65544 };
  const last = { ...message(114, "x".repeat(123) + "🐦 bold"), start: 65412, end: 65544, total: 65544 };
  const s = setup(({ cursor }) => cursor?.reverse ? { ...page(first), next: later } : { ...page(last), prev: earlier });
  s.open({ ...hit, byte: 65540 }, "prompts");
  assert.match(await s.settle(), /63–65 KB of 65 KB/);
  assert.equal(s.reader().selected_range().start, 126);
  assert.match(await s.click("earlier"), /0–64 KB of 65 KB/);
  assert.equal(s.reader().value(), first.text);
  assert.ok(s.reader().selected_range().start >= 0, "no match in this part");
  assert.match(await s.click("later"), /63–65 KB of 65 KB/);
  assert.equal(s.reader().value(), last.text);
  assert.deepEqual(s.requests.map((r) => r.cursor), [undefined, earlier, later]);
  for (const r of s.requests) {
    assert.deepEqual([r.key, r.sessionRevision, r.role, r.at, r.turn, r.anchor, r.byte],
      ["key", "rev", "user", 114, "t114", "a114", 65540]);
  }
});

test("Copy prompt reads a complete verified user turn from zero without moving the late match", async () => {
  for (const prefix of ["x".repeat(65_535), '\n  line\t"\\🐦'.repeat(11_000)]) {
    const text = prefix + "🐦 bold", bytes = Buffer.from(text);
    const at = hit.at, byte = bytes.length - 4;
    const cursorAt = (byte, reverse) => ({ offset: at, byte, reverse, binding: "part-" + byte });
    const s = setup(({ cursor, byte }) => {
      let start = cursor?.byte ?? Math.max(0, byte - 128);
      while ((bytes[start] & 0xc0) === 0x80) start++;
      let end = Math.min(start + 65536, bytes.length);
      while ((bytes[end] & 0xc0) === 0x80) end--;
      return {
        ...page({ ...message(at, bytes.toString("utf8", start, end)), start, end, total: bytes.length }),
        prev: start ? cursorAt(start, true) : null, next: end < bytes.length ? cursorAt(end, false) : null,
      };
    });
    s.open({ ...hit, byte }, "prompts");
    await s.settle();
    const reader = s.reader();
    assert.ok(reader.value().endsWith("bold") && reader.value().length < text.length);
    assert.match(await s.click("copy-prompt"), /copied/i);
    assert.deepEqual(s.cx.writes, [text]);
    assert.equal(s.reader(), reader);
    assert.equal(s.requests[1].cursor, undefined);
    assert.ok(s.requests.length >= 3);
    for (const r of s.requests.slice(1)) {
      assert.deepEqual([r.on, r.op, r.key, r.sessionRevision, r.role, r.at, r.turn, r.anchor, r.byte, r.single, r.limit],
        ["studio", "read", "key", "rev", "user", 114, "t114", "a114", 0, true, 1]);
    }
  }
});

test("session copy targets only the selected user message, including after a jump from an assistant hit", async () => {
  const s = setup(({ at, offset = at }) => page({ ...message(offset), role: offset === 114 ? "assistant" : "user" }));
  s.open({ ...hit, role: "assistant" }, "sessions");
  await s.settle();
  assert.equal(s.controls.has("copy-prompt"), false);
  await s.jump(50);
  await s.click("copy-prompt");
  assert.deepEqual(s.cx.writes, ["Turn 50"]);
  const r = s.requests.at(-1);
  assert.deepEqual([r.at, r.turn, r.role, r.anchor, r.single, r.byte], [49, "t49", "user", "a49", true, 0]);
  assert.doesNotMatch(await s.jump(51), /Prompt copied/);
});

const nextPart = { offset: 114, byte: 4, reverse: false, binding: "part" };
const opening = { ...page({ ...message(114, "part"), total: 9 }), next: nextPart };
const ending = { ...page({ ...message(114, " two!"), start: 4, end: 9, total: 9 }), prev: { ...nextPart, reverse: true } };

function unchanged(s) {
  assert.deepEqual(s.cx.writes, []);
}

test("copy rejects changed sources, roles and identities, missing bytes, failed reads and a machine that goes offline", async () => {
  const last = ending.messages[0];
  for (const reply of [
    () => { app.layout = "unavailable"; return ending; },
    { ...ending, key: "neighbor" }, { ...ending, sessionRevision: "new" }, { error: "Unavailable" },
    { ...ending, messages: [last, message(115)] },
    { ...ending, messages: [{ ...last, start: 5, text: "two!" }], prev: { ...ending.prev, byte: 5 } },
    ...[{ role: "assistant" }, { anchor: "bad" }, { turn: "wrong" }, { total: 8, end: 8, text: " two" },
      { text: "two!" }, { text: "a\ud800b" }].map((change) => ({ ...ending, messages: [{ ...last, ...change }] })),
  ]) {
    const replies = [opening, opening, reply].map((one) => typeof one === "function" ? one : () => one);
    const s = setup(() => replies.shift()());
    s.open(hit, "prompts");
    assert.doesNotMatch(s.draw(), /Release notes/);
    assert.match(await s.settle(), /Release notes/);
    const status = await s.click("copy-prompt");
    assert.match(status, /The whole prompt could not be checked|The saved session changed\.|The selected message changed|Part of its text is missing/);
    assert.doesNotMatch(status, /Release notes/);
    unchanged(s);
  }
});

test("copy allows 8 MiB, refuses one more byte before reading and keeps paging available", async () => {
  const limit = 8 * 1024 * 1024;
  const block = "🐦".repeat(16384);
  for (const total of [limit, limit + 1]) {
    const s = setup(({ cursor, copy }) => {
      const start = cursor?.byte ?? 0, end = start + (copy ? 1024 * 1024 : 65536);
      return {
        ...page({ ...message(114, copy ? block.repeat(16) : block), start, end, total }),
        next: end < total ? { ...nextPart, byte: end } : null,
        prev: start ? { ...nextPart, byte: start, reverse: true } : null,
      };
    });
    s.open(hit, "prompts");
    await s.settle();
    const status = await s.click("copy-prompt");
    if (total === limit) {
      assert.match(status, /copied/i);
      assert.deepEqual(s.cx.writes, [block.repeat(128)]);
      assert.equal(s.requests.length, 10);
      assert.ok(s.requests.slice(1, -1).every((r) => r.copy === true));
      assert.equal(s.requests.at(-1).copy, undefined);
    } else {
      assert.match(status, /8 MiB/);
      assert.equal(s.requests.length, 1);
      assert.match(await s.click("later"), /64–128 KB/);
      unchanged(s);
    }
  }
});

test("copy reports allocation failure and leaves the full reader available", async () => {
  const s = setup(({ cursor }) => cursor ? ending : opening);
  s.open(hit, "prompts");
  await s.settle();
  for (const [failure, says] of [[Error("refused"), /Cannot write to the clipboard/], [new RangeError("allocation refused"), /memory/i]]) {
    s.cx.write_to_clipboard = () => { throw failure; };
    s.press("copy-prompt");
    assert.doesNotMatch(s.draw(), /clipboard/, "no longer the reason of the last one");
    assert.match(await s.settle(), says);
  }
  assert.equal(s.reader().value(), "part");
  await s.click("later");
  assert.equal(s.reader().value(), " two!");
  unchanged(s);
});

test("a copy ends when the user stops it or leaves the prompt, and reads no more", async () => {
  const middle = { ...ending, messages: [{ ...ending.messages[0], end: 6, text: " t" }], next: { ...nextPart, byte: 6 } };
  const leave = {
    cancel: [(s) => s.press("copy-prompt"), /Copy cancelled/], close: [(s) => s.close(), /^$/], labels: [(s) => s.press("detail-labels"), /Hide IDs/],
    session: [(s) => s.press("context"), /Go to message/],
    back: [(s) => s.back(), /View session/, (s) => s.click("context")],
  };
  // While a part in the middle, the last part, the check of the whole or an error is on its way.
  for (const [name, [act, says, before]] of Object.entries(leave)) for (const [count, part] of [[3, middle], [3, ending], [4, opening], [3, { error: "Gone" }]]) {
    const pending = Promise.withResolvers(), started = Promise.withResolvers();
    const s = setup(() => {
      if (s.requests.length < count) return [opening, opening, ending][s.requests.length - 1];
      started.resolve();
      return pending.promise;
    });
    s.open(hit, "prompts");
    await s.settle();
    await before?.(s);
    s.press("copy-prompt");
    await started.promise;
    assert.match(s.draw(), /Cancel copy/);
    act(s);
    pending.resolve(part);
    assert.match(await s.settle(), says, name);
    assert.equal(s.requests.length, count, name);
    unchanged(s);
  }
});

test("copy rechecks the saved revision after the last fragment arrives", async () => {
  let changed = false;
  const s = setup(({ cursor }) => {
    if (changed) return { ...opening, sessionRevision: "replacement" };
    if (!cursor) return opening;
    changed = true;
    return ending;
  });
  s.open(hit, "prompts");
  await s.settle();
  const status = await s.click("copy-prompt");
  unchanged(s);
  assert.match(status, /changed/i);
  assert.equal(s.reader(), undefined);
});

test("a pending refresh check blocks a delayed final fragment and new copy actions", async () => {
  const fragment = Promise.withResolvers(), check = Promise.withResolvers(), started = Promise.withResolvers();
  let refreshing = false;
  const s = setup(({ cursor }) => {
    if (cursor) {
      started.resolve();
      return fragment.promise;
    }
    return refreshing ? check.promise : opening;
  });
  s.open(hit, "prompts");
  await s.settle();
  s.press("copy-prompt");
  await started.promise;
  refreshing = true;
  s.verify();
  fragment.resolve(ending);
  await new Promise((resolve) => setImmediate(resolve));
  unchanged(s);
  s.draw();
  assert.ok(!s.controls.has("copy-prompt"));
  check.resolve({ error: "Deleted." });
  assert.match(await s.settle(), /could not verify|changed/i);
  assert.equal(s.reader(), undefined);
  unchanged(s);
});

test("a delayed first read cannot clear a newer stale warning", async () => {
  const delayed = Promise.withResolvers();
  let stale = false;
  const s = setup(() => stale ? { ...page(message(hit.at)), stale } : delayed.promise);
  s.open(hit, "prompts");
  stale = true;
  s.verify();
  await new Promise(resolve => setImmediate(resolve));
  delayed.resolve(page(message(hit.at)));
  assert.match(await s.settle(), /may be out of date/);
});

test("each verified user turn distinguishes unknown and inherited authorship", async () => {
  const s = setup(({ offset = 0 }) => page({ ...message(offset), origin: [null, "parent", row.sourceKey][offset] }));
  s.open(row, "sessions");
  assert.match(await s.settle(), /not known where/);
  assert.match(await s.jump(2), /Inherited/);
  assert.doesNotMatch(await s.jump(3), /not known where|Inherited/);
});

test("invalid or changed fragments never replace a selected message with a neighbor", async () => {
  for (const change of [{ key: "other" }, { sessionRevision: "new" }, { messages: [message(115)] },
    ...[{ role: "assistant" }, { turn: "wrong" }, { anchor: "wrong" }, { end: 1 }].map((m) => ({
      messages: [{ ...message(114), ...m }],
    }))]) {
    const s = setup(() => ({ ...page(message(114)), ...change }));
    s.open(hit, "prompts");
    assert.match(await s.settle(), /Try again/);
    assert.equal(s.reader(), undefined);
  }
  for (const name of ["turn", "anchor", "at", "sessionRevision", "sourceKey"]) {
    const s = setup(() => page(message(0)));
    s.open({ ...hit, [name]: undefined }, "prompts");
    assert.match(await s.settle(), /Try again/);
    assert.equal(s.requests.length, 0, name);
  }
});

test("a changed source or gap on a continuation hides the old body and retries at the same byte", async () => {
  const next = { offset: 114, byte: 4, reverse: false, binding: "continuation" };
  const first = { ...message(114, "part"), total: 9 };
  const last = { ...message(114, " two!"), start: 4, end: 9, total: 9 };
  const prev = { ...next, reverse: true };
  const replies = [
    { ...page(first), next },
    { ...page({ ...last, start: 5, text: "two!" }), prev: { ...prev, byte: 5 } },
    { ...page(last), prev, sessionRevision: "changed" },
    { ...page(last), prev },
  ];
  const s = setup(() => replies.shift());
  s.open(hit, "prompts");
  await s.settle();
  assert.match(await s.click("later"), /Try again/);
  assert.equal(s.reader(), undefined);
  s.press("detail-retry");
  s.draw();
  assert.equal(s.reader(), undefined);
  assert.match(await s.settle(), /Try again/);
  assert.equal(s.reader(), undefined);
  await s.click("detail-retry");
  assert.equal(s.reader().value(), last.text);
  assert.deepEqual(s.requests.slice(1).map((r) => r.cursor), [next, next, next]);
});

test("a failed read can retry and a delayed read cannot replace a new selection or reopen a closed reader", async () => {
  const late = Promise.withResolvers(), broken = Promise.withResolvers(), closed = Promise.withResolvers();
  const replies = [late.promise, broken.promise, { error: "Unavailable" }, page(message(0)), closed.promise];
  const s = setup(() => replies.shift());
  s.open(hit, "prompts");
  s.open(hit, "prompts");
  s.open(row, "sessions");
  late.resolve(page(message(114)));
  broken.resolve({ error: "Late" });
  assert.match(await s.settle(), /Try again/);
  await s.click("detail-retry");
  assert.equal(s.reader().value(), "Turn 1");
  s.press("next");
  s.close();
  closed.resolve(page(message(1)));
  await s.settle();
  assert.equal(s.reader(), undefined);
});

test("a step that the user or a check ended comes to nothing", async () => {
  for (const check of [false, true]) {
    const late = Promise.withResolvers(), s = setup(({ offset = hit.at }) => offset !== hit.at ? late.promise : check && s.requests.length > 1 ? { error: "Deleted." } : page(message(offset)));
    s.open(hit, "prompts");
    await s.settle();
    await s.click("context");
    s.press("next");
    if (check) s.verify();
    else s.back();
    s.draw();
    await new Promise((resolve) => setImmediate(resolve));
    late.resolve(page(message(115)));
    await s.settle();
    assert.equal(s.reader()?.value(), check ? undefined : "Turn 115");
  }
});

test("a check of the message before says nothing about the next one", async () => {
  const check = Promise.withResolvers(), replies = [page(message(hit.at)), check.promise, page(message(0))], s = setup(() => replies.shift());
  s.open(hit, "prompts");
  await s.settle();
  s.verify();
  s.open(row, "sessions");
  assert.equal(s.draw(), "Loading message…");
  check.resolve({ error: "Deleted." });
  await s.settle();
  assert.equal(s.reader().value(), "Turn 1");
});

test("only the last of two checks counts", async () => {
  for (const [first, last] of [[page(message(114)), { error: "Deleted." }], [{ error: "Busy" }, page(message(114))]]) {
    const checks = [Promise.withResolvers(), Promise.withResolvers()], replies = [page(message(114)), ...checks.map(({ promise }) => promise)];
    const s = setup(() => replies.shift());
    s.open(hit, "prompts");
    await s.settle();
    s.verify();
    s.verify();
    checks[0].resolve(first);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.draw(), "Checking the saved message…");
    checks[1].resolve(last);
    await s.settle();
    assert.equal(Boolean(s.reader()), !last.error);
  }
});

test("a prompt, a session and a long message have only their own controls, and a step says that it loads", async () => {
  const long = { ...page({ ...message(1, "part"), total: 9000 }), next: { offset: 1, byte: 4, reverse: false, binding: "continuation" } };
  const s = setup(({ offset = hit.at }) => offset === 1 ? long : page(message(offset)));
  const shown = () => [...s.controls.keys()].join(" ");
  s.open(hit, "prompts");
  const prompt = await s.settle();
  assert.match(prompt, /Release notes.*studio · Claude Code · \/repo/);
  assert.doesNotMatch(prompt, /out of date|Loading|Part of a long/);
  assert.equal(shown(), "detail-labels context copy-prompt reader");
  await s.click("context");
  assert.equal(shown(), "detail-labels previous next jump go copy-prompt reader");
  s.press("next");
  assert.match(s.draw(), /Message 115 of 500.*Loading message…/);
  assert.doesNotMatch(await s.settle(), /Loading/);
  await s.jump(2);
  assert.equal(shown(), "detail-labels previous next jump go copy-prompt later reader");
});

test("what the history lacks or is not sure of is said", async () => {
  const s = setup(() => ({ ...page(message(0)), ordered: false, stale: true }));
  s.open(row, "sessions");
  assert.match(await s.settle(), /This session may be out of date.*The order of the messages is not certain · The replies were not saved/);
});

test("only what can show again is kept", async () => {
  const s = setup(({ offset = hit.at }) => page(message(offset))), kept = () => made.filter((one) => !one.released).length;
  s.open(hit, "prompts");
  await s.settle();
  assert.equal(kept(), 2, "the field of the jump and the prompt");
  await s.click("detail-labels");
  assert.equal(kept(), 3);
  await s.click("detail-labels");
  assert.deepEqual([s.ui.focused, kept()], ["detail-labels", 2]);
  await s.click("context");
  for (const number of [2, 3]) {
    await s.jump(number);
    assert.equal(kept(), 3, "also the prompt that Back returns to");
  }
  s.back();
  s.draw();
  await s.click("context");
  s.back();
  assert.equal(kept(), 2);
  s.draw();
  await s.click("context");
  await s.jump(4);
  await s.click("detail-labels");
  s.close();
  assert.equal(kept(), 0);
  s.open(row, "sessions");
  assert.equal(s.draw(), "Loading message…", "nothing of the one before");
  await s.settle();
});

test("a press counts only for the message that the user saw", async () => {
  const s = setup(({ offset = hit.at }) => page(message(offset)));
  s.open(hit, "prompts");
  await s.settle();
  await s.click("context");
  s.press("next");
  s.press("next");
  await s.settle();
  assert.equal(s.reader().value(), "Turn 116", "two presses before the next picture are one");
  s.back();
  s.press("next");
  await s.settle();
  assert.deepEqual([s.reader().value(), s.requests.length], ["Turn 115", 2]);
});

test("a number goes to its message, and a wrong one says so until the next step", async () => {
  const s = setup(({ at = 0, offset = at }) => page(message(offset)));
  s.open(row, "sessions");
  await s.settle();
  const field = s.controls.get("jump").input;
  assert.match(await s.jump(0), /Enter a message number/);
  assert.doesNotMatch(await s.click("next"), /Enter a message number/);
  await s.jump(2);
  assert.deepEqual([field.value(), s.requests.length], ["", 2], "that message shows already");
  s.press("next");
  field.set_value("9");
  field.emit("submit", s.cx);
  await s.settle();
  assert.deepEqual([field.value(), s.reader().value()], ["9", "Turn 3"], "a step is on its way");
  s.open(hit, "prompts");
  await s.settle();
  await s.click("context");
  await s.jump(0);
  s.back();
  assert.doesNotMatch(s.draw(), /Enter a message number/);
  await s.click("context");
  assert.equal(s.controls.get("jump").input.value(), "");
});

test("a check after a refresh ends a copy, and its warning also shows on the prompt that Back returns to", async () => {
  let stale = false;
  const pending = Promise.withResolvers(), s = setup(({ offset = hit.at, copy }) => copy ? pending.promise : { ...page(message(offset)), stale });
  s.open(hit, "prompts");
  await s.settle();
  s.verify();
  assert.doesNotMatch(await s.settle(), /Copy cancelled/);
  await s.click("context");
  await s.jump(2);
  s.press("copy-prompt");
  stale = true;
  s.verify();
  pending.resolve(page(message(1)));
  const status = await s.settle();
  assert.match(status, /out of date.*Copy cancelled, because the history was read again/);
  assert.equal(s.reader().value(), "Turn 2", "the reader stays");
  s.back();
  assert.match(s.draw(), /out of date/);
  unchanged(s);
});
