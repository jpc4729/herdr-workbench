#!/usr/bin/env node
// A note, which saves by itself and names its tab.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addTab, advance, app, draft, fileKey, makeCx, names, noteTitle, opened, openFile, openNote, setClock, settle, start, storage, turn, DIRTY, NEW_NOTE, NOTE, NOTES, PATH } from "../../../support/hosts/editor.mjs";

const at = (...parts) => { setClock(new Date(...parts).getTime()); };
const files = () => [...app.disk.keys()].filter((path) => path.startsWith(NOTES));
const tabName = () => app.spaces[0].tabs.find((t) => t.id === app.panes[0].tab).name;
/** Starts the note of the tab that openNote made. */
async function startNote(pane = app.panes.at(-1)) {
  const ui = await start({ path: pane.props.path, tab: false });
  ui.draw();
  await turn();
  return ui;
}

test("each click opens an empty New note tab with a dated path and the keyboard, and no file", async () => {
  at(2026, 11, 25, 9, 8, 7);
  app.disk.set(`${NOTES}/2026-12-25-090807-2.md`, "taken");
  for (let i = 0; i < 3; i++) openNote("s1", makeCx());
  await advance(1000);
  assert.deepEqual(names().map(([path]) => path), [NOTE, `${NOTES}/2026-12-25-090807-3.md`, `${NOTES}/2026-12-25-090807-4.md`]);
  assert.deepEqual(app.panes.map((p) => p.name), app.panes.map((p) => fileKey(p.props.path)));
  assert.deepEqual(app.commands.filter(([name]) => name === "tab.new").map(([, args]) => [args.name, args.space]), Array(3).fill([NEW_NOTE, "s1"]));
  const ui = await startNote();
  assert.equal(ui.field.value(), "");
  await settle();
  assert.equal(app.keyboard, ui.field);
  await advance(5000);
  ui.field.emit("blur", app.cx);
  await ui.key();
  await ui.close();
  assert.deepEqual([files().length, app.folders.has(NOTES), app.notices], [1, false, []], "no text, no file");
});

test("another file that opens does not take the tab of a new note", async () => {
  at(2026, 11, 25, 9, 8, 7);
  openNote("s1", app.cx);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(1000);
  assert.deepEqual(names().sort(), [[NOTE, fileKey(NOTE)], [PATH, fileKey(PATH)]]);
  app.disk.set(NOTE, "text");
  openFile({ path: NOTE, space: "s1", name: "text" }, app.cx);
  await advance(500);
  assert.equal(opened(), 2);
  assert.deepEqual(app.commands.at(-1), ["pane.focus", { pane: app.panes.find((p) => p.props.path === NOTE).pane }]);
});

test("the first character creates the note, also after a restart, and later edits save after 500 ms", async () => {
  let ui = await start({ path: NOTE });
  ui.crash();
  assert.deepEqual(files(), []);
  ui = await start({ path: NOTE });
  assert.equal(ui.field.value(), "", "a restored tab without a file is still an empty note");
  let writes = [];
  const { write } = app;
  app.write = (...args) => { writes.push(args); return write(...args); };
  ui.field.edit("#");
  await advance(1);
  assert.deepEqual(writes, [[NOTE, "#", null]], "create-only");
  assert.ok(app.folders.has(NOTES));
  writes = [];
  for (const text of ["# ", "# P", "# Plan"]) ui.field.edit(text);
  await advance(499);
  assert.equal(app.disk.get(NOTE), "#");
  await advance(1);
  assert.deepEqual(writes, [[NOTE, "# Plan", "#"]]);
  assert.equal(draft(), null);
  assert.equal(ui.text(), "");
  assert.deepEqual([app.shares.includes(DIRTY), app.redraws <= 2], [false, true], "typing does not redraw the window");
  ui.field.edit("");
  await advance(500);
  assert.equal(app.disk.get(NOTE), "", "an emptied note stays a file");
});

test("a note saves on blur and on close", async () => {
  app.disk.set(NOTE, "old");
  let ui = await start({ path: NOTE });
  ui.field.edit("blur");
  ui.field.emit("blur", app.cx);
  await turn();
  assert.equal(app.disk.get(NOTE), "blur");
  ui.field.edit("close");
  await ui.close();
  assert.deepEqual([app.disk.get(NOTE), draft(), app.notices], ["close", null, []]);
  app.disk.delete(NOTE);
  ui = await start({ path: NOTE });
  ui.field.edit("x");
  await ui.close();
  assert.deepEqual([app.disk.get(NOTE), app.notices], ["x", []], "also right after the first character");
  // A save is on its way when the tab closes with newer text.
  const { write } = app;
  app.write = async (...args) => { await app.cx.sleep(20); return write(...args); };
  ui = await start({ path: NOTE });
  ui.field.edit("one");
  await advance(500);
  ui.field.edit("one two");
  await ui.close();
  assert.deepEqual([app.disk.get(NOTE), app.notices, draft()], ["one two", [], null]);
});

test("edits during a save of a note go into the next save", async () => {
  const ui = await start({ path: NOTE }), { write } = app;
  app.write = async (...args) => { await app.cx.sleep(200); return write(...args); };
  ui.field.edit("a");
  await advance(50);
  ui.field.edit("ab");
  await advance(200);
  assert.equal(app.disk.get(NOTE), "a");
  await advance(1200);
  assert.equal(app.disk.get(NOTE), "ab");
  assert.equal(ui.text(), "");
});

test("a read-only note never saves by itself, also after an undo, a reload or a quick close", async () => {
  app.disk.set(NOTE, "old");
  app.locked = true;
  let ui = await start({ path: NOTE });
  for (const text of ["oldx", "old", "oldy"]) {
    ui.field.edit(text);
    await advance(600);
  }
  assert.equal(app.disk.get(NOTE), "old");
  assert.match(ui.text(), /^This file is read-only/);
  app.disk.set(NOTE, "newer");
  await advance(2000);
  await ui.click("discard");
  ui.field.edit("newer!");
  await advance(600);
  assert.equal(app.disk.get(NOTE), "newer");
  ui.field.edit("newer");
  await ui.close();
  ui = await start({ path: NOTE });
  ui.field.edit("x");
  await ui.close();
  assert.equal(app.disk.get(NOTE), "newer");
  assert.match(app.notices[0].title, /has unsaved edits/);
});

test("an undo during the check of a read-only note does not let the next edit save", async () => {
  app.disk.set(NOTE, "old");
  app.locked = true;
  const ui = await start({ path: NOTE }), { exec } = app;
  app.exec = async (...args) => { if (args[0] === "test") await app.cx.sleep(60); return exec(...args); };
  ui.field.edit("oldx");
  ui.field.edit("old");
  await advance(100);
  ui.field.edit("oldy");
  await advance(1200);
  assert.equal(app.disk.get(NOTE), "old");
  assert.match(ui.text(), /^This file is read-only/);
});

test("a note never replaces a change on disk without the person's choice", async () => {
  app.disk.set(NOTE, "old");
  const ui = await start({ path: NOTE });
  app.disk.set(NOTE, "newer");
  await advance(2000);
  assert.equal(ui.field.value(), "newer", "without edits it follows the disk");
  ui.field.edit("mine");
  app.disk.set(NOTE, "theirs");
  await advance(5000);
  assert.equal(app.disk.get(NOTE), "theirs");
  assert.match(ui.text(), /^This file changed on disk\. Discard my edits Overwrite…/);
  assert.deepEqual(app.shared[DIRTY], { [fileKey(NOTE)]: true });
  ui.field.emit("blur", app.cx);
  await advance(500);
  assert.equal(app.disk.get(NOTE), "theirs");
  await ui.overwrite();
  assert.equal(app.disk.get(NOTE), "mine");
  assert.deepEqual([ui.text(), app.shared[DIRTY]], ["", {}]);
  ui.field.edit("mine 2");
  app.disk.set(NOTE, "theirs 2");
  await advance(2000);
  await ui.close();
  assert.equal(app.disk.get(NOTE), "theirs 2", "also at close");
  assert.equal(draft().text, "mine 2");
});

test("a note that was deleted comes back only with new text", async () => {
  app.disk.set(NOTE, "old");
  const ui = await start({ path: NOTE });
  app.disk.delete(NOTE);
  await advance(5000);
  ui.field.emit("blur", app.cx);
  await advance(500);
  assert.deepEqual(files(), []);
  assert.match(ui.text(), /deleted on disk\. Your next edit creates it again\./);
  ui.field.edit("old and new");
  await advance(500);
  assert.equal(app.disk.get(NOTE), "old and new");
  assert.equal(ui.text(), "");
});

test("a note that cannot save keeps its draft and saves it after a restart", async () => {
  let ui = await start({ path: NOTE });
  const { write } = app;
  app.write = async () => { throw Error("Permission denied"); };
  ui.field.edit("mine");
  await advance(1000);
  assert.match(ui.text(), /^Not saved: You do not have permission\..* Save$/);
  assert.equal(draft().text, "mine");
  await ui.close();
  assert.equal(app.notices.length, 1);
  app.write = write;
  ui = await start({ path: NOTE });
  assert.equal(ui.field.value(), "mine");
  await advance(500);
  assert.deepEqual([app.disk.get(NOTE), draft(), ui.text()], ["mine", null, ""]);
  assert.deepEqual(app.shared[DIRTY], {});
});

test("Markdown wraps, and only files in the notes folder have the accent in headings and save by themselves", async () => {
  for (const [path, language, note] of [[NOTE, "md", true], [`${NOTES}/plan.txt`, "md", true], ["/home/me/notes.md", "md", false], ["/home/me/notes2/a.txt", "txt", false]]) {
    app.disk.set(path, "old");
    const ui = await start({ path });
    const { options } = ui.field;
    assert.deepEqual([options.language, options.soft_wrap, options.syntax.heading === "accent"], [language, language === "md", note], path);
    ui.field.edit("new");
    await advance(1000);
    ui.field.emit("blur", app.cx);
    await advance(500);
    assert.equal(app.disk.get(path), note ? "new" : "old", path);
    ui.crash();
    storage.clear();
  }
});

test("a linked notes folder cannot open a note outside Workbench", async () => {
  app.links[NOTES] = "/cloud/notes";
  app.folders.add("/cloud/notes");
  openNote("s1", app.cx);
  await advance(500);
  assert.equal(opened(), 0);
  assert.match(app.notices[0].body, /symbolic link/);
});

test("a link added after opening cannot redirect a note save", async () => {
  app.disk.set(NOTE, "old");
  const ui = await start({ path: NOTE });
  app.links[NOTE] = "/outside";
  ui.field.edit("mine");
  await advance(1000);
  assert.match(ui.text(), /symbolic link/);
  assert.equal(app.disk.get(NOTE), "old");
  assert.equal(draft().text, "mine");
});

test("a title is the first line with text, without its #", () => {
  for (const [text, title] of [["# Plan\nmore", "Plan"], ["###Plan  B", "Plan B"], ["\n \r\n  Later \r\nx", "Later"], ["#", ""], ["", ""], ["C# notes", "C# notes"], ["x".repeat(200), "x".repeat(80)]]) {
    assert.equal(noteTitle(text), title);
  }
});

test("the first line names the tab, until the person renames it", async () => {
  at(2026, 11, 25, 9, 8, 7);
  openNote("s1", app.cx);
  await advance(500);
  let ui = await startNote();
  const [pane] = app.panes, [tab] = app.spaces[0].tabs;
  await advance(1000);
  assert.equal(tabName(), NEW_NOTE);
  ui.field.edit("# Release");
  await advance(1100);
  assert.equal(tabName(), "Release");
  ui.field.edit("# Release checklist\n\ntext");
  await advance(1100);
  assert.equal(tabName(), "Release checklist");
  assert.equal(pane.name, fileKey(NOTE), "the pane keeps the file's key");
  // The file changes while Herdr is closed.
  ui.crash();
  app.disk.set(NOTE, "# Other\n");
  ui = await startNote();
  await advance(1100);
  assert.equal(tabName(), "Other");
  Object.assign(tab, { name: "Mine", named: true });
  ui.field.edit("# Third");
  await advance(1100);
  assert.equal(tabName(), "Mine");
  ui.crash();
  ui = await startNote();
  ui.field.edit("# Fourth");
  await advance(1100);
  assert.equal(tabName(), "Mine", "also after a restart");
  assert.deepEqual(app.shared["workbench-editor.titles"], { [fileKey(NOTE)]: "Other" });
  Object.assign(tab, { name: "1", named: false });
  await advance(1100);
  assert.equal(tabName(), "Fourth", "a tab whose name the person removed");
});

test("a note beside another pane does not rename that pane's tab, and other files name none", async () => {
  const main = addTab({ mod: "terminal" }, "x"), ui = await start({ path: NOTE });
  app.panes.unshift({ ...main, tab: app.panes[0].tab, focused: false });
  ui.field.edit("Title");
  await advance(2000);
  app.disk.set("/home/me/a.md", "# Title");
  await start({ path: "/home/me/a.md" });
  await advance(2000);
  assert.deepEqual(app.commands.filter(([name]) => name === "tab.rename"), []);
});

test("a new note that cannot open says so", async () => {
  app.exec = async () => { throw Error("no shell"); };
  openNote("s1", app.cx);
  await advance(100);
  assert.deepEqual([app.notices[0].title, app.notices[0].body, opened()], ["Cannot open a new note", "no shell", 0]);
});
