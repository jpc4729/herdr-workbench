#!/usr/bin/env node
// What the tab of a file shows, and who has the keyboard.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addTab, advance, app, draft, fileKey, handleLink, opened, openFile, settle, show, start, storage, tabs, turn, waiting, DIRTY, FileEditor, GOTO, NOTE, PATH } from "../../support/hosts/editor.mjs";
import { all, counted, find, text as words } from "../../support/herdr.mjs";

test("the editor shows the file with its font, language and indent", async () => {
  app.disk.set(PATH, "a {\n\tb {\n\t\tc\n");
  const ui = await start();
  assert.equal(ui.field.value(), "a {\n\tb {\n\t\tc\n");
  const { language, soft_wrap, readonly, tab_size, hard_tabs, syntax } = ui.field.options;
  assert.deepEqual({ language, soft_wrap, readonly, tab_size, hard_tabs }, { language: "go", soft_wrap: false, readonly: false, tab_size: 4, hard_tabs: true });
  assert.deepEqual([syntax.keyword, syntax.variable, syntax.punctuation], ["#c586c0", "#d2a8ff", "foreground"]);
  const box = all(ui.draw()).find((node) => node.$font_family);
  assert.deepEqual([box.$font_family, box.$text_size, box.$accessibility_label], ["Mono", 15, "Text of main.ts"]);
  assert.equal(ui.save.$accessibility_label, "Save. Write your edits to the file (⌘S)");
  assert.equal(typeof ui.save.$focus, "function");
});

test("the keyboard also goes to a pane that has no name yet, and to a tab when it shows again", async () => {
  addTab({ props: { path: PATH } });
  let ui = await start({ tab: false });
  ui.draw();
  await settle();
  assert.equal(app.keyboard, ui.field);
  app.keyboard = null;
  const other = addTab({ mod: "other" }, "x");
  await advance(1000);
  assert.equal(app.keyboard, null);
  const [file] = app.panes, tabs = app.spaces[0].tabs;
  tabs.forEach((t) => { t.active = t.id === file.tab; });
  ui.draw();
  await settle();
  assert.equal(app.keyboard, ui.field);
  app.keyboard = null;
  ui.draw();
  await advance(1000);
  assert.equal(app.keyboard, null, "it takes the keyboard once");
  // A split: the other pane in this tab has the focus, then this one.
  Object.assign(other, { tab: file.tab, focused: true });
  file.focused = false;
  await advance(1000);
  assert.equal(app.keyboard, null);
  Object.assign(other, { focused: false });
  file.focused = true;
  await advance(500);
  assert.equal(app.keyboard, ui.field);
});

test("the text takes the keyboard each time its pane gets it", async () => {
  assert.equal(JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/editor/mod.json", import.meta.url), "utf8")).focusable, true);
  const ui = await start();
  for (const command of ["focus", "other", "focus"]) {
    app.keyboard = null;
    app.send(command);
    await turn();
    assert.equal(app.keyboard, command === "focus" ? ui.field : null);
  }
});

test("a renamed pane gets its name back, so the file cannot open twice", async () => {
  await start();
  await advance(2000);
  assert.deepEqual(app.commands, []);
  for (const name of ["notes", null]) {
    app.panes[0].name = name;
    await advance(2100);
    assert.equal(app.panes[0].name, fileKey(PATH));
  }
  app.panes[0].name = "again";
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(1000);
  assert.deepEqual([opened(), app.panes[0].name], [0, fileKey(PATH)], "also right after the rename");
});

test("typing redraws and shares only when the state changes", async () => {
  app.shared[DIRTY] = { "/other": true };
  const ui = await start();
  app.redraws = 0;
  app.shares = [];
  for (const text of ["a", "ab", "abc"]) ui.field.edit(text);
  await advance(1900);
  assert.equal(app.redraws, 1);
  assert.deepEqual(app.shares, [DIRTY]);
  assert.equal(app.draftWrites, 1);
  await advance(10_000);
  assert.deepEqual([app.redraws, app.draftWrites], [1, 1], "a poll without news does nothing");
  assert.deepEqual(app.shared[DIRTY], { "/other": true, [fileKey(PATH)]: true });
  ui.field.edit("one\ntwo\n");
  assert.equal(draft(), null, "typing back to the disk text drops the draft");
  assert.deepEqual(app.shared[DIRTY], { "/other": true });
  assert.equal(ui.save.$disabled, true);
});

test("only a shown tab in an active window reads the disk", async () => {
  await start();
  app.reads = 0;
  app.active = false;
  await advance(10_000);
  app.active = true;
  const shown = app.spaces[0].tabs.find((t) => t.active);
  shown.active = false;
  await advance(10_000);
  shown.active = true;
  app.spaces[0].active = false;
  await advance(10_000);
  assert.equal(app.reads, 0);
  app.spaces[0].active = true;
  await advance(500);
  assert.equal(app.reads, 1);
});

test("a tab that shows again and a window that returns read the disk at once", async () => {
  const ui = await start(), [{ tab }] = app.panes, tabs = app.spaces[0].tabs;
  addTab({ mod: "other" }, "x");
  await advance(3000);
  app.disk.set(PATH, "while hidden");
  for (const t of tabs) t.active = t.id === tab;
  ui.draw();
  await turn();
  assert.equal(ui.field.value(), "while hidden");
  app.active = false;
  await advance(3000);
  app.disk.set(PATH, "in another app");
  app.active = true;
  await advance(500);
  assert.equal(ui.field.value(), "in another app");
});

test("an inactive window gets one last pane poll without the focus, and an active one keeps names in hidden tabs", async () => {
  const ui = await start(), [pane] = app.panes;
  pane.focused = false;
  app.active = false;
  const first = counted("panes");
  await advance(500);
  assert.ok(first() > 0, "the poll that sees the change");
  const later = counted("panes");
  await advance(1000); // ends before the next disk poll, which looks for the pane too
  assert.equal(later(), 0);
  app.disk.set(PATH, "in another app");
  app.active = true;
  await advance(500);
  assert.equal(ui.field.value(), "in another app");
  addTab({ mod: "other" }, "x");
  pane.name = "renamed";
  await advance(1000);
  assert.equal(pane.name, fileKey(PATH, null));
});

test("the text takes the keyboard when the return to the window shows its tab again", async () => {
  const ui = await start(), [pane] = app.panes, tabs = app.spaces[0].tabs;
  await advance(500);
  app.active = false;
  await advance(3000);
  addTab({ mod: "other" }, "x"); // for example from the CLI
  pane.focused = false;
  await advance(500);
  app.keyboard = null;
  for (const t of tabs) t.active = t.id === pane.tab;
  pane.focused = true;
  app.active = true;
  await advance(500);
  assert.equal(app.keyboard, ui.field);
});

test("a file that is no text shows a message and no editor", async () => {
  for (const [text, message] of [[undefined, /no longer exists/], ["a\0b", /not a text file/], [Error("`herdr.readTextFile`: Text file exceeds 1 MiB"), /Herdr edits text up to 1 MiB/]]) {
    if (text === undefined) app.disk.delete(PATH);
    else app.disk.set(PATH, text);
    const ui = await start();
    assert.equal(ui.field, undefined);
    assert.match(ui.text(), message);
    await ui.close();
  }
  assert.equal(app.notices.length, 0);
  const ui = await start();
  app.disk.set(PATH, "text now");
  await advance(2000);
  assert.equal(ui.field.value(), "text now");
});

test("a file that cannot show here offers its folder and its path, and a file that is gone does not", async () => {
  app.disk.set(PATH, "a\0b");
  let ui = await start();
  const ran = [], copied = [], { exec } = app, cx = { ...app.cx, write_to_clipboard: (text) => copied.push(text) };
  app.exec = async (...args) => { ran.push(args.slice(0, 2)); return { code: 0, stdout: "", stderr: "" }; };
  find(ui.draw(), "reveal").$on_click({}, cx);
  find(ui.draw(), "copy-path").$on_click({}, cx);
  await turn();
  assert.deepEqual([ran, copied], [[["/usr/bin/open", ["-R", PATH]]], [PATH]]);
  app.exec = exec;
  await ui.close();
  ui = await start({ on: "vps" });
  assert.deepEqual([find(ui.draw(), "reveal"), Boolean(find(ui.draw(), "copy-path"))], [undefined, true], "Finder does not have it");
  await ui.close();
  app.disk.delete(PATH);
  ui = await start();
  assert.match(ui.text(), /no longer exists/);
  assert.deepEqual([find(ui.draw(), "reveal"), find(ui.draw(), "copy-path")], [undefined, undefined]);
});

test("only a file of another machine says that it loads", async () => {
  const { read } = app;
  app.read = () => new Promise(() => {});
  assert.equal((await start()).text(), "");
  assert.match((await start({ on: "vps" })).text(), /Loading the file…/);
  app.read = read;
});

test("a file on another machine is read-only", async () => {
  const ui = await start({ on: "vps" });
  assert.deepEqual(app.readOptions, { on: "vps" });
  assert.equal(ui.field.options.readonly, true);
  assert.equal(ui.text(), "Read-only, because this file is on vps.");
  app.reads = 0;
  await advance(30_000);
  assert.equal(app.reads, 2, "a poll sends the whole file, so there are few");
  app.disk.set(PATH, "changed there");
  await advance(15_000);
  assert.equal(ui.field.value(), "changed there");
  app.write = () => assert.fail("a remote file must not be written here");
  await ui.key();
  await ui.close();
  assert.equal(app.notices.length, 0);
});

test("a check and missing props draw without side effects", async () => {
  for (const checking of [true, false]) {
    app.checking = checking;
    app.props = null;
    const view = new FileEditor();
    view.init(null, app.cx);
    assert.ok(view.render(app.cx).kids.length);
  }
  assert.deepEqual([app.reads, app.shares.length, waiting()], [0, 0, 0]);
});

test("a file opens at a line and column, also when it is already open", async () => {
  app.disk.set(PATH, "one\r\ntwo\r\n😀x");
  await show({ path: PATH, line: 2, column: 3 });
  const ui = await start({ tab: false });
  ui.draw();
  await settle();
  assert.deepEqual([ui.field.selected_range(), app.shared[GOTO], app.keyboard], [{ start: 7, end: 7 }, null, ui.field]);
  for (const [line, column, at] of [[1, undefined, 0], [1, 99, 3], [3, 2, 10], [3, 3, 12], [99, 1, 10], [2, 1, 5]]) {
    app.keyboard = null;
    await show({ path: PATH, line, column });
    assert.deepEqual([ui.field.selected_range().start, app.keyboard], [at, ui.field], `${line}:${column}`);
  }
  app.shared[GOTO] = { key: "other", line: 1, column: 1, id: "1" };
  ui.draw();
  await settle();
  assert.equal(app.shared[GOTO].key, "other", "another file's place stays");
});

test("a line that a file never went to does not move it later", async () => {
  app.lost = true;
  openFile({ path: PATH, space: "s1", line: 2 }, app.cx);
  await advance(6000);
  assert.equal(app.shared[GOTO].line, 2);
  app.lost = false;
  await show({ path: PATH });
  assert.equal(app.shared[GOTO], null);
});

test("a link in a terminal opens local text at its line, and passes on the rest", async () => {
  const source = { space: "s2" }, link = (file) => handleLink({ link: { kind: "file", raw: "", ...file }, source });
  app.disk.set("/big", Error("`herdr.readTextFile`: Text file exceeds 1 MiB")).set("/bin", "a\0b").set("/a.PNG", "x").set("/a.svg", "<svg/>");
  for (const path of [null, "/missing", "/home/me", "/big", "/bin", "/a.PNG", "/a.svg"]) assert.equal(await link({ path }), "pass", path);
  assert.equal(await handleLink({ link: { kind: "url", raw: "", url: "https://a.b" }, source }), "pass");
  assert.deepEqual([app.commands, app.notices], [[], []]);
  assert.equal(await link({ path: PATH, line: 2, column: 1 }), "handled");
  const [[command], ...more] = app.commands;
  assert.deepEqual([command.slice(0, 20), JSON.parse(command.slice(20)), more], ["workbench-tabs.open:", { path: PATH, space: "s2", line: 2, column: 1 }, []]);
  const { link_handlers: rules } = JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/editor/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(rules, [{ kind: "file", pattern: "." }]);
});

test("Ctrl+G goes to a line, and Escape or a click elsewhere cancels", async () => {
  const ui = await start(), open = () => ui.key({ control: true }, "g"), shown = () => Boolean(find(ui.draw(), "go-to-line"));
  for (const [text, at] of [["2", 4], [" 2:3 ", 6], ["1,2", 1]]) {
    await open();
    assert.equal(app.keyboard, app.jump);
    app.jump.type(text, app.cx);
    app.jump.emit("submit", app.cx);
    await turn();
    assert.deepEqual([ui.field.selected_range(), shown(), app.keyboard, app.jump.released], [{ start: at, end: at }, false, ui.field, true]);
  }
  await open();
  for (const text of ["", "x", "-1", "2:"]) {
    app.jump.type(text, app.cx);
    app.jump.emit("submit", app.cx);
    assert.match(words(ui.draw()), /Type a line/, text);
  }
  app.jump.type("3", app.cx);
  assert.doesNotMatch(words(ui.draw()), /Type a line/);
  app.keyboard = null;
  await ui.key({}, "escape");
  assert.deepEqual([shown(), app.keyboard, ui.field.selected_range().start], [false, ui.field, 1]);
  await open();
  app.jump.emit("blur", app.cx);
  assert.equal(shown(), false);
});

test("Markdown shows as it reads, with the unsaved text and without its HTML", async () => {
  const path = "/repo/README.MD";
  app.disk.set(path, "# One");
  const ui = await start({ path }), view = () => find(ui.draw(), "markdown");
  assert.equal(view(), undefined);
  ui.field.edit("# Two <b>");
  const { field } = ui;
  await ui.key({ platform: true, shift: true }, "v");
  assert.deepEqual([view().kids[0].$markdown, view().kids[0].$raw_html, ui.field, app.keyboard], ["# Two <b>", false, undefined, view().$track_focus]);
  const urls = [];
  for (const url of ["https://x.y/", "file:///Applications/A.app", "ssh://x", "mailto:a@b", "HTTP://z"]) view().kids[0].$on_link_click(url, { open_url: (to) => urls.push(to) });
  assert.deepEqual(urls, ["https://x.y/", "HTTP://z"]);
  assert.equal(find(ui.draw(), "rendered").$accessibility_label, "Edit. Show the text (⇧⌘V)");
  await ui.key();
  assert.equal(app.disk.get(path), "# Two <b>", "the keys still work");
  app.redraws = 0;
  app.disk.set(path, "# Three");
  await advance(2000);
  assert.deepEqual([view().kids[0].$markdown, app.redraws > 0], ["# Three", true]);
  await ui.click("rendered");
  assert.deepEqual([view(), ui.field, app.keyboard], [undefined, field, field]);
  await ui.click("rendered");
  app.shared[GOTO] = { key: fileKey(path), line: 1, column: 3, id: "1" };
  ui.draw();
  await settle();
  assert.deepEqual([ui.field, field.selected_range().start], [field, 2], "a line is a place in the text");
});

test("a Markdown preview takes the keyboard when its tab shows again", async () => {
  const ui = await start({ path: NOTE }), [file] = app.panes;
  await ui.click("rendered");
  addTab({ mod: "other" }, "x");
  await advance(1000);
  app.keyboard = null;
  for (const t of app.spaces[0].tabs) t.active = t.id === file.tab;
  ui.draw();
  await settle();
  assert.equal(app.keyboard, find(ui.draw(), "markdown").$track_focus);
});

test("a note without a bar has the Markdown button, and other files have none", async () => {
  app.disk.set(NOTE, "# Note");
  let ui = await start({ path: NOTE });
  assert.equal(find(ui.draw(), "editor-bar"), undefined);
  await ui.click("rendered");
  assert.equal(find(ui.draw(), "markdown").kids[0].$markdown, "# Note");
  ui.crash();
  ui = await start();
  assert.equal(find(ui.draw(), "rendered"), undefined);
  await ui.key({ platform: true, shift: true }, "v");
  assert.ok(ui.field);
});

test("the cursor comes back with the file, also after a save and in a shorter text", async () => {
  let ui = await start();
  ui.field.edit("one two");
  ui.field.set_selected_range({ start: 2, end: 6 });
  await ui.key();
  ui.field.emit("blur", app.cx);
  const shares = app.shares.length;
  ui.field.emit("blur", app.cx);
  assert.equal(app.shares.length, shares, "the same place is not shared again");
  await ui.close();
  assert.equal(storage.size, 0, "the draft's store stays empty");
  ui = await start();
  assert.deepEqual(ui.field.selected_range(), { start: 2, end: 6 });
  await ui.close();
  app.disk.set(PATH, "a😀");
  ui = await start();
  assert.deepEqual(ui.field.selected_range(), { start: 1, end: 3 });
  ui.field.set_selected_range({ start: 0, end: 0 });
  await ui.close();
  ui = await start();
  assert.deepEqual(ui.field.selected_range(), { start: 0, end: 0 });
  await ui.close();
  for (const broken of ["x", [[fileKey(PATH), "a", null]], [[fileKey(PATH)]]]) {
    app.shared["workbench-editor.cursors"] = broken;
    ui = await start();
    assert.deepEqual([ui.field.value(), ui.field.selected_range().start], ["a😀", 0]);
    ui.crash();
  }
  app.shared["workbench-editor.cursors"] = Array.from({ length: 200 }, (_, i) => [`k${i}`, 0, 1]);
  ui = await start();
  ui.field.set_selected_range({ start: 1, end: 1 });
  await ui.close();
  const kept = app.shared["workbench-editor.cursors"];
  assert.deepEqual([kept.length, kept[0][0], kept.at(-1)], [200, "k1", [fileKey(PATH), 1, 1]]);
});

test("a command of the palette goes to one editor of the tab: the focused one, else the first", async () => {
  app.disk.set("/repo/a.md", "a").set("/repo/b.md", "b").set("/repo/c.md", "c");
  const paths = ["/repo/a.md", "/repo/b.md"], uis = [await start({ path: paths[0] })];
  app.panes.push({ ...app.panes[0], pane: "right", focused: false, name: fileKey(paths[1]), props: { path: paths[1] } });
  uis.push(await start({ path: paths[1], tab: false }));
  for (const ui of uis) ui.field.edit("new");
  const send = async (command) => { for (const ui of uis) ui.view.command(command, app.cx); await settle(); };
  const saved = () => paths.map((path) => app.disk.get(path) === "new"), rendered = () => uis.map((ui) => Boolean(find(ui.draw(), "markdown")));
  for (const pane of app.panes) pane.focused = false;
  await send("save");
  assert.deepEqual(saved(), [true, false]);
  app.panes[1].focused = true;
  await send("save");
  assert.deepEqual(saved(), [true, true]);
  await send("preview-markdown");
  assert.deepEqual(rendered(), [false, true]);
  await send("go-to-line");
  assert.deepEqual(uis.map((ui) => Boolean(find(ui.draw(), "go-to-line"))), [false, true]);
  assert.equal(app.keyboard, app.jump);
  addTab({ mod: "other" }, "x");
  await send("preview-markdown");
  assert.deepEqual(rendered(), [false, true], "not in a hidden tab");
});
