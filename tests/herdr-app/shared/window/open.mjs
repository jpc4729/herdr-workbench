#!/usr/bin/env node
// Which tab a file opens in: its key, its place, and the one preview of a space.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addTab, advance, app, errorMessage, fileKey, isKey, isPreview, keepOpen, keyPath, keyPlace, makeCx, names, opened, openFile, select, show, tabs, DIRTY, EDITOR, PATH, PREVIEW } from "../../support/editor.mjs";

test("a key names the real path and the machine", () => {
  assert.equal(keyPath(fileKey("/a:b/c · d", "vps")), "/a:b/c · d");
  assert.equal(keyPath(fileKey("/a:b/c")), "/a:b/c");
  assert.deepEqual([fileKey("/a/b · c", "vps"), fileKey("/a"), "notes", "a/b", "", null].map(isKey), [true, true, false, false, false, false]);
});

test("names with outer spaces, and what a person reads", () => {
  // Herdr trims a pane's name.
  for (const path of ["/a/ b ", "/a/b\n"]) assert.deepEqual([fileKey(path).trim(), isKey(fileKey(path))], [fileKey(path), true]);
  const place = (...file) => keyPlace(fileKey(...file));
  assert.deepEqual([place("/home/me/a/b"), place("/home/mel/b"), place("/a/ b"), place("/home/me/b", "vps")], ["~/a/b", "/home/mel/b", "/a/ b", "vps:/home/me/b"]);
});

test("errors say what to do, and others keep only their text", () => {
  const cases = [
    ["`herdr.readTextFile`: stream did not contain valid UTF-8", "This is not a UTF-8 text file. Open it in another app."],
    ["`herdr.readTextFile`: Text file exceeds 1 MiB", "Herdr edits text up to 1 MiB. Use another app for this file."],
    ["`herdr.writeTextFile`: Permission denied (os error 13)", "You do not have permission. Check the permissions of the file and its folder."],
    ["`localStorage.setItem`: over the 1048576-byte limit", "They are too large to keep. Save the file."],
    ["`herdr.writeTextFile`: No space left on device (os error 28)", "No space left on device"],
  ];
  for (const [text, message] of cases) assert.equal(errorMessage(Error(text)), message);
  assert.equal(errorMessage("vps is offline"), "vps is offline");
});

test("a new file opens a tab in the space, named after the link the person clicked", async () => {
  app.links["/repo/link.ts"] = PATH;
  openFile({ path: "/repo/link.ts", space: "s2" }, app.cx);
  await advance(300);
  assert.deepEqual(app.commands[0], ["tab.new", { mod: EDITOR, props: { path: PATH }, name: "link.ts", space: "s2" }]);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
  assert.equal(opened(), 1);
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(300);
  assert.equal(opened(), 1, "the target of the link is the same file");
  assert.deepEqual(app.commands.slice(-2), [["tab.select", { id: app.panes[0].tab }], ["pane.focus", { pane: app.panes[0].pane }]]);
});

test("a double click opens one tab", async () => {
  openFile({ path: PATH, space: "s1" }, app.cx);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(30);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(500);
  assert.equal(opened(), 1);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
  assert.ok(!app.commands.some(([name]) => name === "tab.select"), "the new tab already shows, and the person can have left it");
});

test("a tab that the person closes at once is no error", async () => {
  for (const ms of [65, 130]) {
    openFile({ path: PATH, space: "s1" }, app.cx);
    openFile({ path: PATH, space: "s1" }, makeCx());
    await advance(ms);
    assert.equal(app.panes.length, 1);
    app.panes = [];
    await advance(6000);
    assert.deepEqual(app.notices, []);
  }
  assert.equal(opened(), 2);
});

test("a caller that closes halfway leaves a named tab and blocks nothing", async () => {
  const life = { alive: true };
  openFile({ path: PATH, space: "s1" }, makeCx(life));
  await advance(10);
  life.alive = false;
  await advance(60_000);
  assert.deepEqual(names(), [[PATH, null]]);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(500);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]], "the next call names the pane it finds");
  assert.equal(opened(), 1);
});

test("a pane that lost its name keeps no other file's key", async () => {
  addTab({ props: { path: "/other" } });
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [["/other", null], [PATH, fileKey(PATH)]]);
});

test("a tab that never opens says so, and the next try works", async () => {
  app.lost = true;
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(6000);
  assert.equal(app.notices[0].title, "Cannot open main.ts");
  app.lost = false;
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
});

test("a missing file opens nothing, unless it has unsaved edits", async () => {
  openFile({ path: "/gone", space: "s1" }, app.cx);
  await advance(100);
  assert.equal(app.notices.length, 1);
  assert.equal(opened(), 0);
  app.shared[DIRTY] = { [fileKey("/gone")]: true };
  openFile({ path: "/gone", space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [["/gone", fileKey("/gone")]]);
});

test("a remote file and an unreachable machine", async () => {
  openFile({ path: PATH, on: "vps", space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(app.execOptions, { on: "vps" });
  assert.deepEqual(names(), [[PATH, fileKey(PATH, "vps")]]);
  app.exec = async () => { throw Error("vps is offline"); };
  openFile({ path: "/x", on: "vps" }, app.cx);
  await advance(100);
  assert.equal(app.notices[0].body, "vps is offline");
});

test("a renamed pane that nobody corrects does not block another file", async () => {
  addTab({ props: { path: "/other" } }, "notes");
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(1500);
  assert.deepEqual(names(), [["/other", "notes"], [PATH, fileKey(PATH)]]);
});

test("a new tab goes right after the selected one", async () => {
  for (const path of ["/a", "/b", "/c"]) await show({ path });
  select("/a");
  await show({ path: "/d" });
  assert.deepEqual(tabs(), ["/a", "/d", "/b", "/c"]);
  await show({ path: "/e" });
  assert.deepEqual(tabs(), ["/a", "/d", "/e", "/b", "/c"]);
});

test("a preview takes the place of the last one, and each space has its own", async () => {
  for (const path of ["/a", "/b"]) await show({ path });
  select("/a");
  await show({ path: "/p1", preview: true });
  assert.deepEqual([tabs(), app.shared[PREVIEW]], [["/a", "/p1", "/b"], { s1: fileKey("/p1") }]);
  select("/b");
  await show({ path: "/p2", preview: true });
  assert.deepEqual([tabs(), isPreview(fileKey("/p2")), isPreview(fileKey("/p1"))], [["/a", "/p2", "/b"], true, false]);
  await show({ path: "/p3", preview: true, space: "s2" });
  assert.deepEqual([tabs(), tabs(1)], [["/a", "/p2", "/b"], ["/p3"]]);
  assert.deepEqual(app.shared[PREVIEW], { s1: fileKey("/p2"), s2: fileKey("/p3") });
  await show({ path: "/a", preview: true });
  assert.equal(isPreview(fileKey("/a")), false, "a file that is open stays as it is");
  assert.deepEqual(tabs(), ["/a", "/p2", "/b"]);
});

test("previews opened fast leave only the last one", async () => {
  for (const path of ["/p1", "/p2", "/p3"]) {
    app.disk.set(path, "text");
    openFile({ path, space: "s1", preview: true }, makeCx());
  }
  await advance(3000);
  assert.equal(tabs().length, 1);
  assert.equal(isPreview(fileKey(tabs()[0])), true);
  assert.deepEqual(app.notices, []);
});

test("a preview stays open once it is opened again, kept, edited, or shares its tab", async () => {
  await show({ path: "/p1", preview: true });
  await show({ path: "/p1", preview: true });
  assert.equal(isPreview(fileKey("/p1")), true);
  await show({ path: "/p1" });
  assert.equal(isPreview(fileKey("/p1")), false);
  await show({ path: "/p2", preview: true });
  keepOpen(fileKey("/p2"));
  await show({ path: "/p3", preview: true });
  app.shared[DIRTY] = { [fileKey("/p3")]: true };
  await show({ path: "/p4", preview: true });
  app.panes.push({ pane: "x", mod: "other", tab: app.panes.find((p) => p.props.path === "/p4").tab, name: null });
  await show({ path: "/p5", preview: true });
  assert.deepEqual(tabs(), ["/p1", "/p2", "/p3", "/p4", "/p5"]);
  assert.ok(!app.commands.some(([name]) => name === "tab.close"));
});

test("a double click keeps the file open", async () => {
  openFile({ path: PATH, space: "s1", preview: true }, app.cx);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(500);
  assert.deepEqual([opened(), isPreview(fileKey(PATH))], [1, false]);
});

test("a preview that did not open leaves the old one, and no mark on the next tab", async () => {
  await show({ path: "/p1", preview: true });
  app.lost = true;
  app.disk.set("/p2", "text");
  openFile({ path: "/p2", space: "s1", preview: true }, app.cx);
  await advance(6000);
  assert.deepEqual(tabs(), ["/p1"]);
  app.lost = false;
  await show({ path: "/p2" });
  assert.deepEqual([tabs(), isPreview(fileKey("/p2"))], [["/p1", "/p2"], false]);
});

test("a quiet file opens without a change of the shown tab, also when it is open", async () => {
  await show({ path: "/q", quiet: true });
  assert.deepEqual(app.commands[0], ["tab.new", { mod: EDITOR, props: { path: "/q" }, name: "q", space: "s1", focus: false }]);
  app.commands = [];
  await show({ path: "/q", quiet: true });
  assert.ok(!app.commands.some(([name]) => /select|focus/.test(name)));
});

test("a file opens beside the focused pane and stays open", async () => {
  const pane = addTab({ mod: "terminal" }, "x");
  await show({ path: PATH, beside: true, preview: true });
  assert.deepEqual(app.commands[0], ["pane.split", { direction: "right", pane: pane.pane, mod: EDITOR, props: { path: PATH } }]);
  assert.deepEqual([app.panes.length, app.panes[1].name, app.panes[1].tab, isPreview(fileKey(PATH))], [2, fileKey(PATH), pane.tab, false]);
  await show({ path: PATH, beside: true });
  assert.equal(app.panes.length, 2, "a file that is open only shows");
  await show({ path: "/in/s2", space: "s2", beside: true });
  assert.deepEqual(tabs(1), ["/in/s2"], "without a pane it gets a tab");
});
