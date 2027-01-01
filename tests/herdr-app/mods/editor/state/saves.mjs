#!/usr/bin/env node
// Saves and reloads of a file that others change too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, app, draft, fileKey, isPreview, saveAll, settle, start, storage, turn, AUTOSAVE, DIRTY, PATH, PREVIEW, SAVE_ALL, TROUBLE } from "../../../support/hosts/editor.mjs";
import { find } from "../../../support/herdr.mjs";

test("Cmd+S and the button save, and drop the draft", async () => {
  const ui = await start();
  ui.field.edit("1");
  assert.equal(ui.save.$disabled, false);
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
  await advance(600);
  assert.deepEqual(draft(), { base: "one\ntwo\n", text: "1" });
  await ui.key({ platform: true, shift: true });
  assert.equal(app.disk.get(PATH), "one\ntwo\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "1");
  assert.equal(draft(), null);
  assert.equal(app.flushed.size, 0, "a crash cannot bring back a saved draft");
  assert.deepEqual(app.shared[DIRTY], {});
  assert.equal(ui.save.$disabled, true);
  ui.field.edit("2");
  await ui.click("save");
  assert.equal(app.disk.get(PATH), "2");
});

test("a CRLF file keeps its line breaks, and a mixed one its text", async () => {
  app.disk.set(PATH, "a\r\nb\r\n");
  let ui = await start();
  ui.field.edit("a\n\r\nb\r\n");
  await advance(200);
  assert.equal(draft().text, "a\r\n\r\nb\r\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\r\n\r\nb\r\n");
  assert.equal(ui.save.$disabled, true);
  await advance(2000);
  assert.equal(ui.text(), "Save");
  await ui.close();
  app.disk.set(PATH, "a\r\nb\n");
  ui = await start();
  ui.field.edit("a\r\nb\nc\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\r\nb\nc\n");
});

test("a file that changes from CRLF to LF on disk is saved with LF", async () => {
  app.disk.set(PATH, "a\r\nb\r\n");
  const ui = await start();
  app.disk.set(PATH, "a\nb\n");
  await advance(2000);
  assert.equal(ui.field.value(), "a\nb\n");
  assert.equal(ui.text(), "Save");
  ui.field.edit("a\nb\nc\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\nb\nc\n");
});

test("a change on disk splits no character and no CRLF", async () => {
  for (const [from, to, change] of [["a😀b", "a😁b", [1, 3, "😁"]], ["a\u{10000}b", "a\u{10400}b", [1, 3, "\u{10400}"]], ["a\r\nb", "a\nb", [1, 3, "\n"]], ["ab", "abab", [2, 2, "ab"]], ["", "x", [0, 0, "x"]]]) {
    app.disk.set(PATH, from);
    const ui = await start();
    app.disk.set(PATH, to);
    await advance(2000);
    assert.deepEqual([ui.field.value(), app.replaced], [to, change]);
    await ui.close();
  }
});

test("the cursor stays near its place when the disk changes above and below it", async () => {
  app.disk.set(PATH, "import a\n\nfirst\nmiddle\nlast\n");
  const ui = await start();
  ui.field.set_selected_range({ start: 18, end: 20 });
  app.disk.set(PATH, "import a, b\n\nfirst\nmiddle\nlast 2\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 18, end: 20 });
  app.disk.set(PATH, "x\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 1, end: 1 });
  ui.field.set_selected_range({ start: 0, end: 2 });
  app.disk.set(PATH, "x\nadded\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 0, end: 2 }, "text added after a selection stays out of it");
  app.disk.set(PATH, "abcd");
  await advance(2000);
  ui.field.set_selected_range({ start: 2, end: 2 });
  app.disk.set(PATH, "x😀y");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 1, end: 1 }, "not inside a character");
});

test("a deleted file is not called read-only", async () => {
  const ui = await start();
  app.locked = true;
  app.disk.delete(PATH);
  ui.field.edit("mine");
  await turn();
  assert.equal(ui.text(), "Save");
  await advance(2000);
  assert.equal(ui.text(), "This file was deleted on disk. Save to create it again. Save");
});

test("a read-only file says so while it has edits", async () => {
  const ui = await start();
  app.locked = true;
  assert.equal(ui.text(), "Save");
  ui.field.edit("mine");
  await turn();
  assert.equal(ui.text(), "This file is read-only. Save replaces it anyway. Save");
  ui.field.edit("one\ntwo\n");
  assert.equal(ui.text(), "Save");
  ui.field.edit("mine");
  await ui.key();
  assert.deepEqual([ui.text(), app.disk.get(PATH)], ["Save", "mine"]);
});

test("edits made during a save stay, and no second save starts", async () => {
  const ui = await start();
  const gate = Promise.withResolvers(), write = app.write;
  let writes = 0;
  app.write = async (...args) => { writes++; await gate.promise; return write(...args); };
  ui.field.edit("first");
  await ui.key();
  ui.field.edit("first and more");
  await ui.key();
  app.reads = 0;
  await advance(2500);
  assert.deepEqual([writes, app.reads], [1, 0], "no poll during a save");
  gate.resolve();
  await advance(600);
  assert.equal(app.disk.get(PATH), "first");
  assert.equal(ui.field.value(), "first and more");
  assert.equal(ui.save.$disabled, false);
  assert.deepEqual(draft(), { base: "first", text: "first and more" });
  await ui.key();
  assert.equal(app.disk.get(PATH), "first and more");
});

test("a poll that read the disk before a save does not undo it", async () => {
  const ui = await start();
  const gate = Promise.withResolvers(), read = app.read;
  app.read = async (...args) => { const text = await read(...args); await gate.promise; return text; };
  await advance(2000);
  ui.field.edit("saved");
  await ui.key();
  gate.resolve();
  await turn();
  assert.equal(ui.field.value(), "saved");
  assert.equal(ui.text(), "Save");
});

test("a failed save keeps the edits and shows the reason", async () => {
  const ui = await start();
  const { write } = app;
  app.write = async () => { throw Error("Permission denied"); };
  ui.field.edit("mine");
  await ui.key();
  assert.match(ui.text(), /Not saved: You do not have permission\./);
  assert.equal(ui.field.value(), "mine");
  assert.equal(ui.save.$disabled, false);
  await advance(600);
  assert.equal(draft().text, "mine");
  app.write = write;
  await ui.key();
  assert.equal(ui.text(), "Save");
  assert.equal(app.disk.get(PATH), "mine");
});

test("a clean editor follows the disk and keeps a selection around the change", async () => {
  const ui = await start();
  ui.field.set_selected_range({ start: 0, end: 7 });
  app.disk.set(PATH, "one\nthree\n");
  await advance(2000);
  assert.equal(ui.field.value(), "one\nthree\n");
  assert.deepEqual(app.replaced, [5, 7, "hree"], "only the part that differs, so the view stays");
  assert.deepEqual(ui.field.selected_range(), { start: 0, end: 9 });
  app.disk.set(PATH, "x");
  await advance(2000);
  assert.equal(ui.field.value(), "x");
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
});

test("only Overwrite replaces newer disk text, and only the text that the question was about", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs", "a save before the first poll is refused");
  assert.match(ui.text(), /This file changed on disk/);
  assert.doesNotMatch(ui.text(), /Not saved/, "one notice for one fact");
  assert.equal(ui.save.$disabled, true);
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs");
  assert.equal(ui.field.value(), "mine");
  app.disk.set(PATH, "theirs again");
  app.keyboard = null;
  await ui.overwrite();
  assert.deepEqual([app.disk.get(PATH), ui.field.value()], ["theirs again", "mine"], "nobody saw this text");
  assert.match(ui.text(), /This file changed on disk\..* Not saved: The file changed outside Herdr\./);
  await ui.click("overwrite");
  const { command: { name } } = app.overlays.at(-1).props;
  app.disk.set(PATH, "newer than the question");
  await advance(2000);
  ui.view.command(name.replace("workbench-editor.", ""), app.cx);
  await turn();
  assert.equal(app.disk.get(PATH), "newer than the question", "also if the editor knows it by then");
  await ui.overwrite();
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(ui.text(), "Save");
  assert.equal(app.keyboard, ui.field, "the keyboard goes back to the text");
});

test("a yes to Overwrite writes nothing if the newer text is gone by then", async () => {
  for (const change of [() => app.disk.set(PATH, "one\ntwo\n"), () => app.disk.delete(PATH)]) {
    app.disk.set(PATH, "one\ntwo\n");
    storage.clear();
    const ui = await start();
    ui.field.edit("mine");
    app.disk.set(PATH, "theirs");
    await advance(2000);
    await ui.click("overwrite");
    change();
    const now = app.disk.get(PATH);
    await advance(2000);
    ui.view.command(app.overlays.at(-1).props.command.name.replace("workbench-editor.", ""), app.cx);
    await turn();
    assert.deepEqual([app.disk.get(PATH), ui.field.value()], [now, "mine"]);
    assert.match(ui.text(), /Not saved: The file changed outside Herdr/);
  }
});

test("“Overwrite…” asks first, and only a yes for this file saves", async () => {
  const ui = await start(), { overlays } = app;
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  await ui.click("overwrite");
  assert.match(overlays.at(-1).props.detail, /“main\.ts”/);
  await advance(2000);
  for (const key of [fileKey("/repo/other.ts"), fileKey(PATH, "vps")]) ui.view.command(`overwrite:${JSON.stringify(key)}`, app.cx);
  for (const command of ["overwrite", "overwrite:", "overwrite:{"]) ui.view.command(command, app.cx);
  await settle();
  assert.deepEqual([app.disk.get(PATH), ui.field.value()], ["theirs", "mine"]);
  await ui.overwrite();
  assert.equal(app.disk.get(PATH), "mine");
});

test("an Overwrite that loses a race keeps both texts", async () => {
  const ui = await start(), { write } = app;
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.write = (...args) => { app.disk.set(PATH, "even newer"); return write(...args); };
  await ui.overwrite();
  assert.equal(app.disk.get(PATH), "even newer");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /^This file changed on disk\. Discard my edits Overwrite… Not saved: The file changed outside Herdr\. Save$/);
});

test("“Discard my edits” takes the disk text, and a conflict ends when the disk goes back", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  assert.match(ui.text(), /changed on disk/);
  app.disk.set(PATH, "one\ntwo\n");
  await advance(2000);
  assert.equal(ui.text(), "Save");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.keyboard = null;
  await ui.click("discard");
  assert.equal(ui.field.value(), "theirs");
  assert.equal(app.undo.at(-1), "mine", "Cmd+Z brings the edits back");
  assert.equal(app.keyboard, ui.field);
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
});

test("a reload that cannot read the disk keeps the edits", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.disk.set(PATH, Error("Permission denied"));
  await ui.click("discard");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /Cannot read the file on disk: You do not have permission\./);
});

test("a deleted file says so, and a save creates it again", async () => {
  const ui = await start();
  app.disk.delete(PATH);
  await advance(2000);
  assert.match(ui.text(), /deleted on disk/);
  assert.deepEqual(app.shared[DIRTY] ?? {}, {}, "text that the person did not edit is no draft");
  assert.equal(ui.save.$disabled, false);
  ui.field.edit("again");
  await ui.key();
  assert.equal(app.disk.get(PATH), "again");
  app.disk.delete(PATH);
  ui.field.edit("mine");
  await advance(2000);
  app.disk.set(PATH, "came back");
  await ui.key();
  assert.equal(app.disk.get(PATH), "came back");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /changed on disk/);
});

test("other views learn that a save failed or that the file is gone, until it is not so", async () => {
  const ui = await start(), trouble = () => app.shared[TROUBLE]?.[fileKey(PATH)], { write } = app;
  assert.equal(trouble(), undefined);
  ui.field.edit("mine");
  app.write = async () => { throw Error("Disk full"); };
  await ui.key();
  assert.equal(trouble(), "unsaved");
  app.write = write;
  await ui.key();
  assert.equal(trouble(), undefined);
  app.disk.delete(PATH);
  await advance(2000);
  assert.equal(trouble(), "deleted");
  await ui.close();
  assert.equal(trouble(), undefined);
});

test("a file that turns unreadable keeps the editor and its draft", async () => {
  let ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "a\0b");
  await advance(2000);
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /not a text file/);
  await ui.close();
  ui = await start();
  assert.equal(ui.field, undefined);
  assert.match(ui.text(), /Your unsaved edits are kept/);
  await ui.close();
  assert.equal(draft().text, "mine");
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
});

test("an edit, a draft that comes back and a deleted file keep a preview open", async () => {
  const preview = () => { app.shared[PREVIEW] = { s1: fileKey(PATH), s2: "other" }; };
  let ui = await start();
  preview();
  await advance(3000);
  assert.equal(isPreview(fileKey(PATH)), true);
  ui.field.edit("mine");
  assert.deepEqual(app.shared[PREVIEW], { s2: "other" });
  await ui.close();
  preview();
  ui = await start();
  assert.equal(isPreview(fileKey(PATH)), false);
  await ui.click("discard");
  preview();
  app.disk.delete(PATH);
  await advance(3000);
  assert.equal(isPreview(fileKey(PATH)), false, "its tab has the only copy");
});

test("Save All saves each open file, also in a hidden tab, but nothing over newer text or a read-only file", async () => {
  const files = ["/a", "/b", "/conflict", "/readonly"], { exec } = app;
  app.exec = async (command, args, ...rest) => command === "test" && args[1] === "/readonly" ? { code: 0 } : exec(command, args, ...rest);
  const uis = [];
  for (const path of files) {
    app.disk.set(path, "old");
    uis.push(await start({ path }));
    uis.at(-1).view.file.editor.edit(`new ${path}`);
  }
  app.disk.set("/conflict", "theirs");
  await uis[0].key({ platform: true, alt: true });
  await settle();
  assert.equal(app.disk.get("/a"), "new /a", "at once where the key was pressed");
  await advance(1000);
  assert.deepEqual(files.map((path) => app.disk.get(path)), ["new /a", "new /b", "theirs", "old"]);
  assert.match(uis[2].text(), /changed on disk/);
  uis[1].view.file.editor.edit("later");
  await advance(3000);
  assert.equal(app.disk.get("/b"), "new /b", "one request saves once");
  app.active = false;
  saveAll();
  await advance(1000);
  assert.equal(app.disk.get("/b"), "later", "also in an inactive window");
  assert.equal(typeof app.shared[SAVE_ALL], "string");
  const late = await start({ path: "/a" });
  late.field.edit("newer");
  await advance(1000);
  assert.equal(app.disk.get("/a"), "new /a", "an old request does not count for a new copy");
});

test("Save All during a save also saves the newer text", async () => {
  const ui = await start(), { write } = app;
  app.write = async (...args) => { await app.cx.sleep(300); return write(...args); };
  ui.field.edit("one");
  await ui.key();
  ui.field.edit("one two");
  saveAll();
  ui.draw();
  await advance(1500);
  assert.equal(app.disk.get(PATH), "one two");
});

test("auto save is off at first, and saves 1 second after the last edit", async () => {
  const ui = await start();
  ui.field.edit("1");
  await advance(3000);
  assert.equal(app.disk.get(PATH), "one\ntwo\n");
  assert.equal(find(ui.draw(), "autosave").$checked, false);
  find(ui.draw(), "autosave").$on_change(true, app.cx);
  await turn();
  assert.deepEqual([app.shared[AUTOSAVE], find(ui.draw(), "autosave").$checked], [true, true]);
  await advance(200);
  assert.equal(app.disk.get(PATH), "1", "edits that wait are saved now");
  for (const text of ["12", "123", "1234"]) {
    ui.field.edit(text);
    await advance(900);
  }
  assert.equal(app.disk.get(PATH), "1");
  await advance(100);
  assert.deepEqual([app.disk.get(PATH), draft(), ui.text()], ["1234", null, "Save"]);
  ui.field.edit("closed");
  await ui.close();
  assert.deepEqual([app.disk.get(PATH), app.notices], ["closed", []]);
});

test("auto save never replaces newer text or a read-only file, and creates no deleted file", async () => {
  app.shared[AUTOSAVE] = true;
  let ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(5000);
  assert.deepEqual([app.disk.get(PATH), draft().text], ["theirs", "mine"]);
  await ui.close();
  assert.equal(app.disk.get(PATH), "theirs");
  ui = await start();
  await ui.click("discard");
  app.locked = true;
  ui.field.edit("mine");
  await advance(3000);
  assert.equal(app.disk.get(PATH), "theirs");
  await ui.close();
  assert.equal(app.disk.get(PATH), "theirs");
  app.locked = false;
  ui = await start();
  await advance(3000);
  assert.match(ui.text(), /^Your unsaved edits are back\. Discard my edits/);
  assert.equal(app.disk.get(PATH), "theirs", "edits that came back wait for new typing");
  app.disk.delete(PATH);
  await advance(2000);
  ui.field.edit("mine too");
  await advance(3000);
  assert.equal(app.disk.has(PATH), false);
});
