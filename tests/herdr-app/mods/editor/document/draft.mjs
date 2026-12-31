#!/usr/bin/env node
// The unsaved edits, which stay when the tab closes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, app, draft, fileKey, readDraft, removeDraft, start, storage, writeDraft, DIRTY, PATH, TROUBLE } from "../../../support/hosts/editor.mjs";

test("the largest file that opens has a draft too, soon after an edit", async () => {
  const text = "\"\n".repeat(2 ** 19);
  app.disk.set(PATH, text);
  const ui = await start();
  for (const edit of ["1", "12", "123"]) {
    ui.field.edit(edit + text);
    await advance(150);
    assert.equal(draft().base === text && draft().text === edit + text, true);
    assert.equal(app.flushed.get("draft"), storage.get("draft"));
    assert.doesNotMatch(ui.text(), /No backup/);
  }
  assert.equal(storage.size, 1 + 8 + 9, "one head, and only the parts of the last draft");
});

test("a draft in parts keeps each character, and a failed write keeps the earlier draft", async () => {
  const base = "é".repeat(200_000), text = "a" + "😀".repeat(200_000);
  writeDraft({ base, text }, null);
  assert.deepEqual([...storage.values()].filter((part) => !part.isWellFormed()), []);
  const first = readDraft();
  assert.equal(first.base === base && first.text === text, true);
  assert.throws(() => writeDraft({ base, text: "\u0001".repeat(2 ** 21) }, first), /limit/);
  assert.deepEqual(readDraft(), first);
  const { size } = storage;
  writeDraft({ base, text }, first);
  assert.equal(storage.size, size, "the failed write left no parts");
  removeDraft();
  assert.equal(readDraft(), null);
});

test("a closed tab with edits offers to reopen, and “Discard my edits” loads the disk text", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  assert.deepEqual(draft(), { base: "one\ntwo\n", text: "mine" });
  assert.equal(app.notices.length, 1);
  assert.equal(app.notices[0].body, `They are kept. Click to open ${PATH} again.`);
  assert.deepEqual(app.notices[0].action, { name: `workbench-tabs.reopen-file:${JSON.stringify(PATH)}` });
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /Your unsaved edits are back\. Discard my edits/);
  app.keyboard = null;
  await ui.click("discard");
  assert.equal(app.keyboard, ui.field);
  assert.equal(ui.field.value(), "one\ntwo\n");
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
  await ui.close();
  assert.equal(app.notices.length, 1, "a clean tab closes without a notice");
});

test("an editor that closes to open in another space keeps its edits, says so to the move and shows no notice", async () => {
  const ui = await start(), move = { until: 1e9 }, moving = "workbench-editor.moving";
  ui.field.edit("mine");
  app.shared[moving] = { [fileKey(PATH)]: move };
  await ui.close();
  assert.deepEqual([draft().text, app.notices, app.shared[moving]], ["mine", [], { [fileKey(PATH)]: { ...move, kept: true } }]);
  assert.equal((await start()).field.value(), "mine");
});

test("Markdown that shows as it reads still does after a move, and not after an ordinary close", async () => {
  const path = "/repo/plan.md", rendered = (ui) => ui.view.rendered;
  app.disk.set(path, "# Plan");
  let ui = await start({ path });
  await ui.click("rendered");
  assert.equal(rendered(ui), true);
  app.shared["workbench-editor.moving"] = { [fileKey(path)]: { until: 1e9 } };
  await ui.close();
  app.shared["workbench-editor.moving"] = {};
  ui = await start({ path });
  assert.equal(rendered(ui), true);
  await ui.close();
  assert.equal(rendered(await start({ path })), false);
});

test("edits that no draft can keep show as not saved, so that no move closes their editor", async () => {
  const ui = await start();
  app.storageError = true;
  ui.field.edit("mine");
  await advance(150);
  assert.deepEqual(app.shared[TROUBLE], { [fileKey(PATH)]: "unsaved" });
});

test("a draft whose file changed opens with the conflict", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  app.disk.set(PATH, "theirs");
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /This file changed on disk\. Discard my edits Overwrite…/);
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs");
  await ui.close();
  assert.equal(draft().base, "one\ntwo\n", "the second draft still knows its base");
  ui = await start();
  await ui.overwrite();
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(draft(), null);
});

test("a draft of a deleted or an already saved file", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  app.disk.delete(PATH);
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /deleted on disk/);
  await ui.close();
  app.disk.set(PATH, "mine");
  ui = await start();
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
});

test("Cmd+S and an immediate close: a save that lands leaves no notice, one that fails leaves the draft", async () => {
  let ui = await start();
  const { write } = app;
  app.write = async (...args) => { await app.cx.sleep(20); return write(...args); };
  ui.field.edit("mine");
  await ui.key();
  await ui.close();
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(app.notices.length, 0);
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
  app.write = async (...args) => { await app.cx.sleep(80); return write(...args); };
  ui = await start();
  ui.field.edit("slow");
  await ui.key();
  await ui.close();
  assert.deepEqual([app.disk.get(PATH), app.notices.length, draft()], ["slow", 0, null]);
  ui = await start();
  ui.field.edit("saved");
  await ui.key();
  ui.field.edit("saved and more");
  await ui.close();
  assert.deepEqual(draft(), { base: "saved", text: "saved and more" });
  ui = await start();
  assert.match(ui.text(), /^Your unsaved edits are back/, "the person's own save is no conflict");
  await ui.click("discard");
  await ui.close();
  app.notices = [];
  app.write = () => new Promise(() => {});
  ui = await start();
  ui.field.edit("more");
  await ui.key();
  await ui.close();
  assert.equal(draft().text, "more");
  assert.equal(app.notices.length, 1);
});

test("“Discard my edits” drops the old draft also after a newer one could not be stored", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  ui = await start();
  app.storageError = true;
  ui.field.edit("mine and more");
  await advance(200);
  assert.match(ui.text(), /No backup/);
  await ui.click("discard");
  assert.deepEqual([ui.field.value(), ui.text(), draft()], ["one\ntwo\n", "Save", null]);
});

test("a draft that cannot be stored says so, also at close", async () => {
  const ui = await start();
  app.storageError = true;
  ui.field.edit("mine");
  await advance(600);
  assert.match(ui.text(), /No backup of your unsaved edits: Disk full/);
  app.storageError = false;
  await advance(3000);
  assert.equal(ui.text(), "Save", "the next poll stores it");
  assert.equal(draft().text, "mine");
  app.flushError = true;
  await ui.close();
  assert.equal(app.notices.at(-1).level, "error");
  assert.equal(app.notices.at(-1).body, "Flush failed");
});
