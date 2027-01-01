#!/usr/bin/env node
// The unsaved edits, which stay when the tab closes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, app, draft, Drafts, fileKey, setGlobal, start, storage, DIRTY, PATH, TROUBLE } from "../../../support/hosts/editor.mjs";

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
  const base = "é".repeat(200_000), text = "a" + "😀".repeat(200_000), drafts = new Drafts();
  drafts.keep({ base, text });
  assert.deepEqual([...storage.values()].filter((part) => !part.isWellFormed()), []);
  assert.equal(draft().base === base && draft().text === text, true);
  assert.throws(() => drafts.keep({ base, text: "\u0001".repeat(2 ** 21) }), /limit/);
  assert.equal(draft().base === base && draft().text === text, true);
  const { size } = storage;
  drafts.keep({ base, text });
  assert.equal(storage.size, size, "the failed write left no parts");
  drafts.drop(app.cx);
  assert.equal(draft(), null);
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

test("a file of all spaces says when its edits are only in its editor, and a close that cannot keep them tells no move that it did", async () => {
  const ui = await start(), moving = "workbench-editor.moving", key = fileKey(PATH), trouble = () => app.shared[TROUBLE]?.[key];
  setGlobal(key, "main.ts");
  ui.field.edit("mine");
  assert.equal(trouble(), "pending");
  await advance(150);
  assert.equal(trouble(), undefined, "the draft has them");
  app.shared[moving] = { [key]: { until: 1e9 } };
  app.storageError = true;
  ui.field.edit("mine and more");
  assert.equal(trouble(), "pending", "the draft has only the first edit");
  await ui.close();
  assert.deepEqual([app.shared[moving][key].kept, app.notices.at(-1).title], [undefined, "Cannot keep the unsaved edits of main.ts"]);
});

test("no move closes the editor of a file that also has the edits of another window, because the next one would open those", async () => {
  const key = fileKey(PATH), other = await start(), ui = await start(), trouble = () => app.shared[TROUBLE]?.[key];
  other.field.edit("theirs");
  await other.close();
  setGlobal(key, "main.ts");
  ui.field.edit("mine");
  await advance(150);
  assert.deepEqual([trouble(), storage.has("draft"), storage.has("draft2")], ["pending", true, true]);
});

test("no move closes an editor with the second draft also if the file shows in all spaces only after that", async () => {
  const key = fileKey(PATH), other = await start(), ui = await start();
  other.field.edit("theirs");
  await other.close();
  ui.field.edit("mine");
  await advance(150);
  setGlobal(key, "main.ts");
  assert.equal(app.shared[TROUBLE]?.[key], "pending");
});

test("the close of the first of two edited copies leaves the sign that there are two drafts", async () => {
  const key = fileKey(PATH), other = await start(), ui = await start();
  other.field.edit("theirs");
  await advance(150);
  ui.field.edit("mine");
  await advance(150);
  await other.close();
  setGlobal(key, "main.ts");
  assert.deepEqual([app.shared[TROUBLE]?.[key], storage.has("draft"), storage.has("draft2")], ["pending", true, true]);
});

test("the close of one window leaves the sign of edits that only another window has", async () => {
  const key = fileKey(PATH), other = await start(), ui = await start();
  setGlobal(key, "main.ts");
  app.storageError = true;
  ui.field.edit("mine");
  await advance(150);
  await other.close();
  assert.equal(app.shared[TROUBLE]?.[key], "unsaved");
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

test("an undo during a slow save stays, whether the save lands before the close or after it", async () => {
  const { write } = app;
  for (const ms of [20, 400]) {
    app.disk.set(PATH, "one\ntwo\n");
    app.write = async (...args) => { await app.cx.sleep(ms); return write(...args); };
    let ui = await start();
    ui.field.edit("saved");
    await ui.key();
    ui.field.edit("one\ntwo\n");
    await ui.close();
    await advance(1000);
    assert.deepEqual([app.disk.get(PATH), draft()], ["saved", { base: "saved", text: "one\ntwo\n" }], `${ms} ms`);
    ui = await start();
    assert.equal(ui.field.value(), "one\ntwo\n");
    await ui.click("discard");
    await ui.close();
  }
  // The save fails, so the disk has the text already.
  app.write = async () => { await app.cx.sleep(400); throw Error("No space"); };
  let ui = await start();
  ui.field.edit("lost");
  await ui.key();
  ui.field.edit("saved");
  await ui.close();
  await advance(1000);
  ui = await start();
  assert.deepEqual([ui.text(), draft(), app.shared[DIRTY]], ["Save", null, {}]);
});

test("two editors of one file each keep their edits", async () => {
  const first = await start(), clean = await start();
  first.field.edit("first");
  await advance(3000);
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
  await clean.close();
  assert.deepEqual([draft().text, app.shared[DIRTY]], ["first", { [fileKey(PATH)]: true }], "the editor without edits does not drop them, also not at a look at the disk");
  const second = await start();
  second.field.edit("second");
  await advance(150);
  first.field.edit("first and more");
  await advance(3000);
  await first.close();
  await second.close();
  let ui = await start();
  const seen = [ui.field.value()];
  await ui.click("discard");
  await ui.close();
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true }, "the other draft waits");
  ui = await start();
  seen.push(ui.field.value());
  assert.deepEqual(seen.sort(), ["first and more", "second"]);
  await ui.click("discard");
  await ui.close();
  assert.deepEqual([storage.size, app.shared[DIRTY]], [0, {}]);
});

test("an old editor does not take a new draft for its own, also with the same lengths", async () => {
  const first = await start();
  first.field.edit("old");
  await advance(150);
  const second = await start();
  first.field.edit("one\ntwo\n");
  first.field.edit("new");
  await first.close();
  await second.click("discard");
  assert.equal(draft().text, "new");
});

test("“Discard my edits” in a second editor of a file leaves the newer edits of the first one", async () => {
  const first = await start();
  first.field.edit("first");
  await advance(150);
  const second = await start();
  assert.equal(second.field.value(), "first");
  first.field.edit("first and more");
  await advance(150);
  await second.click("discard");
  assert.equal(draft().text, "first and more");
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
