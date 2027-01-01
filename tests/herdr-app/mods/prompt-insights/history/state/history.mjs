#!/usr/bin/env node
// What opens in the history, what closes it, and where Back goes.
import assert from "node:assert/strict";
import test from "node:test";
import { all, find, text } from "../../../../support/herdr.mjs";
import { OPEN, ready, sample, savedHit, setup, tick } from "../../support/host.mjs";

/** The IDs of the rows in the list. */
const rows = (s) => find(s.draw(), "results").kids.map(({ $id }) => $id);
const isOpen = (s) => Boolean(find(s.draw(), "reader"));
/** From a search in the sidebar. */
const from = (hit) => ({ hit, caller: "sidebar", restore: {} });

test("another page and each list close what is open, and the keyboard goes to the lists", async () => {
  // After a search there is also Back, which a second Enter must not press.
  for (const opening of [null, from(savedHit())]) {
    const s = setup((input) => sample(input), opening, [ready(null), ready("studio"), ready("mini")]), steps = ["prev-page", "next-page"];
    await tick();
    s.resize(1040);
    for (const [id, ...on] of [["next-page", ...steps], ["next-page", "prev-page"], ["prev-page", ...steps], ["views-0", ...steps], ["views-1", "next-page"]]) {
      await s.click(rows(s)[0]);
      assert.equal(isOpen(s), true);
      await s.click(id);
      assert.deepEqual([isOpen(s), s.view.ui.focused, ...steps.filter((step) => s.view.ui.controls.has(step))], [false, "views", ...on], id);
    }
  }
});

test("after a search, Back closes another row first and then returns to the search", async () => {
  const s = setup(sample, from(savedHit()));
  await tick();
  s.resize(1040);
  const [, other] = rows(s);
  await s.click(other);
  s.press("escape");
  assert.deepEqual([isOpen(s), s.view.ui.focused, s.app.actions], [false, other, []]);
  await s.command("sessions");
  s.press("escape");
  assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
});

test("a copy ends when the prompt leaves the screen, so that it never replaces what the user copied after it", async () => {
  for (const leave of [(s) => s.command("overview"), (s) => s.command("work"), (s) => s.click("incomplete")]) {
    const last = Promise.withResolvers();
    let copying = false;
    const s = setup((input, on) => copying ? last.promise.then(() => sample(input, on)) : sample(input, on), from(savedHit())), copied = [];
    s.cx.write_to_clipboard = (text) => { copied.push(text); };
    await tick();
    s.resize(1040);
    copying = true;
    await s.click("copy-prompt");
    await leave(s);
    last.resolve();
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(copied, []);
  }
});

test("a list takes the place of a result that cannot open, and of the page about what is missing", async () => {
  const s = setup(sample, from({ ...savedHit(), sessionRevision: undefined }));
  await tick();
  s.resize(1040);
  assert.match(text(s.draw()), /Cannot open this result It changed, or it could not be checked\./);
  assert.equal(s.view.ui.focused, "back");
  assert.ok(find(await s.command("sessions"), "results"));
  assert.match(text(await s.activate("incomplete")), /What is missing.*Esc back/);
  assert.ok(find(await s.command("prompts"), "results"));
});

test("a new result shows that it loads, also in place of one that could not open", async () => {
  let reply = { error: "Gone." };
  const s = setup((input, on) => input.op === "read" ? reply : sample(input, on), from(savedHit()));
  await tick();
  assert.match(text(s.draw()), /Cannot open this result/);
  reply = new Promise(() => {});
  s.app.shared[OPEN] = from(savedHit());
  s.cx.notify();
  s.draw();
  assert.match(text(s.draw()), /Loading message…/);
});

test("while nothing is open, a wide tab says what to do and counts the prompts of each tool, or of the chosen one", async () => {
  const s = setup(), counts = () => all(s.draw()).map((el) => el.$accessibility_label).filter((label) => /, \d+ prompts?$/.test(label));
  await tick();
  assert.match(text(s.resize(1040)), /Select a prompt to read it in context/);
  assert.deepEqual(counts(), ["Claude Code, 0 prompts", "Codex, 30 prompts", "Antigravity, 0 prompts", "Grok, 0 prompts"]);
  await s.pick("tool", "Codex");
  assert.deepEqual(counts(), ["Codex, 30 prompts"]);
  await s.click("views-1");
  assert.match(text(s.draw()), /Select a session to read the conversation/);
});
