#!/usr/bin/env node
// Which tab a file opens in: its key, its place, and the one preview of a space.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addTab, advance, app, fileKey, isKey, isPreview, keepOpen, keptForMove, keyPath, keyPlace, makeCx, names, opened, openFile, replaceTab, replacedTabs, select, setGlobal, show, showFile, tabs, DIRTY, EDITOR, PATH, PREVIEW, TROUBLE } from "../../../support/hosts/editor.mjs";

test("a key names the real path and the machine", () => {
  assert.equal(keyPath(fileKey("/a:b/c · d", "vps")), "/a:b/c · d");
  assert.equal(keyPath(fileKey("/a:b/c")), "/a:b/c");
  assert.deepEqual([fileKey("/a/b · c", "vps"), fileKey("/a"), "notes", "a/b", "", null].map(isKey), [true, true, false, false, false, false]);
});

test("names with outer spaces, and what a person reads", () => {
  // Herdr trims a pane's name.
  for (const path of ["/a/ b ", "/a/b\n", "/a/b"]) assert.deepEqual([fileKey(path).trim(), isKey(fileKey(path)), keyPath(fileKey(path, "vps"))], [fileKey(path), true, path]);
  const place = (...file) => keyPlace(fileKey(...file), "/home/me");
  assert.deepEqual([place("/home/me/a/b"), place("/home/mel/b"), place("/a/ b"), place("/home/me/b", "vps")], ["~/a/b", "/home/mel/b", "/a/ b", "vps:/home/me/b"]);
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

/** A file of all spaces in the space s1, beside another tab, while the person is in s2. Its editor answers a move after `ms`. */
async function global({ ms = 60, others = ["/a"] } = {}) {
  for (const path of others) await show({ path });
  await show({ path: PATH });
  setGlobal(fileKey(PATH), "my name");
  addTab({ mod: "terminal", space: "s2" }, "x");
  const { run } = app;
  app.run = (command, args) => {
    run(command, args);
    if (command === "tab.close" || command === "pane.close") app.cx.timer.after(ms, () => keptForMove(fileKey(PATH)));
    if (command === "pane.close") app.panes = app.panes.filter((p) => p.pane !== args.pane);
  };
  app.commands = [];
}
const ran = (name) => app.commands.filter(([command]) => command === name).map(([, args]) => args);

test("a file of all spaces comes to the space where the person opens it, and is there once", async () => {
  await global();
  const { tab, pane } = app.panes.find((p) => p.name === fileKey(PATH));
  openFile({ path: PATH }, app.cx);
  await advance(40);
  assert.equal(opened(), 0, "it waits until the old editor kept its edits");
  await advance(500);
  assert.deepEqual([tabs(0), tabs(1).at(-1)], [["/a"], PATH]);
  assert.deepEqual(ran("tab.new"), [{ mod: EDITOR, props: { path: PATH }, name: "my name", space: "s2" }]);
  assert.deepEqual(ran("tab.select"), [], "the person stays in this space");
  assert.ok([tab, pane].every((id) => replacedTabs().includes(id)), "its close is no close to reopen");
  await show({ path: PATH, space: "s2" });
  assert.equal(opened(), 1);
});

test("a double click, and an editor that never answers, still leave one tab", async () => {
  await global({ ms: 1e6 });
  openFile({ path: PATH }, app.cx);
  openFile({ path: PATH }, makeCx());
  await advance(6000);
  assert.deepEqual([tabs(0), opened(), ran("tab.close").length, app.notices], [["/a"], 1, 1, []]);
});

test("the space of its only tab stays, with a terminal", async () => {
  await global({ others: [] });
  app.spaces[0].folder = "/repo";
  const { run } = app;
  app.run = (command, args) => {
    if (command !== "tab.new" || args.mod) return run(command, args);
    app.commands.push([command, args]);
    app.spaces[0].tabs.push({ id: "shell", active: false });
  };
  await show({ path: PATH, space: undefined });
  assert.deepEqual(ran("tab.new")[0], { space: "s1", focus: false, folder: "/repo" });
  assert.deepEqual([tabs(0), tabs(1).at(-1)], [["shell"], PATH]);
});

test("only its pane leaves a split", async () => {
  await global();
  app.panes.push({ pane: "x", mod: "terminal", tab: app.panes.find((p) => p.name === fileKey(PATH)).tab, name: null });
  await show({ path: PATH, space: undefined });
  assert.deepEqual([ran("tab.close"), ran("pane.close").length, app.spaces[0].tabs.length, tabs(1).at(-1)], [[], 1, 2, PATH]);
});

test("a file whose text is only in its editor shows where it is", async () => {
  await global();
  app.shared[TROUBLE] = { [fileKey(PATH)]: "deleted" };
  await show({ path: PATH, space: undefined });
  assert.deepEqual([ran("tab.close"), ran("tab.select").length, opened()], [[], 1, 0]);
});

test("edits that come during the wait for another tab stay in their editor until a draft has them", async () => {
  await global({ others: [] });
  const { run } = app;
  app.run = (command, args) => {
    if (command !== "tab.new" || args.mod) return run(command, args);
    app.commands.push([command, args]);
    app.spaces[0].tabs.push({ id: "shell", active: false });
    app.shared[TROUBLE] = { [fileKey(PATH)]: "pending" };
  };
  await show({ path: PATH, space: undefined });
  assert.deepEqual([ran("tab.close"), opened(), app.shared["workbench-editor.moving"]], [[], 1, {}]);
});

test("a file that was deleted while its tab was hidden keeps the only editor with its text", async () => {
  await global();
  app.disk.delete(PATH); // the editor does not know it
  openFile({ path: PATH }, app.cx);
  const { exec } = app, bring = () => showFile({ real: PATH, on: null, name: "x" }, app.cx);
  bring();
  await advance(500);
  assert.deepEqual([ran("tab.close"), ran("tab.select").length, opened()], [[], 1, 0]);
  app.exec = async () => { throw Error("vps is offline"); };
  bring();
  await advance(500);
  assert.deepEqual([ran("tab.close"), opened()], [[], 0], "nobody knows if the file is there");
  app.exec = exec;
  app.shared[DIRTY] = { [fileKey(PATH)]: true };
  bring();
  await advance(500);
  assert.deepEqual([ran("tab.close").length, tabs(1).at(-1)], [1, PATH], "its edits have a draft");
});

test("a file with two editors closes neither, and shows the one of this space", async () => {
  await global();
  const [here, there] = [addTab({ props: { path: PATH }, space: "s2" }, fileKey(PATH)), app.panes.find((p) => p.name === fileKey(PATH))];
  await show({ path: PATH, space: undefined });
  assert.deepEqual([ran("tab.close"), ran("tab.select")], [[], [{ id: here.tab }]]);
  app.panes = app.panes.filter((p) => p !== here);
  const twin = { ...there, pane: "twin", tab: app.spaces[0].tabs[0].id };
  app.panes.push(twin);
  await show({ path: PATH, space: undefined });
  assert.deepEqual(ran("tab.close"), []);
});

test("a double click opens one terminal for the space that would lose its only tab", async () => {
  await global({ others: [] });
  const { run } = app;
  app.run = (command, args) => {
    if (command !== "tab.new" || args.mod) return run(command, args);
    app.commands.push([command, args]);
    app.cx.timer.after(150, () => app.spaces[0].tabs.push({ id: "shell", active: false }));
  };
  openFile({ path: PATH }, app.cx);
  await advance(100);
  openFile({ path: PATH }, makeCx());
  await advance(2000);
  assert.deepEqual([ran("tab.new").filter(({ mod }) => !mod).length, tabs(0), opened(), ran("tab.select")], [1, ["shell"], 2, []]);
});

test("a space stays when its other tab goes during the look at the disk", async () => {
  for (const other of ["shell", "file"]) {
    Object.assign(app, { panes: [], commands: [], shared: {} });
    for (const s of app.spaces) s.tabs = [];
    await global();
    const { exec, run } = app;
    app.exec = async (...args) => { await app.cx.sleep(300); return exec(...args); };
    app.run = (command, args) => {
      if (command !== "tab.new" || args.mod) return run(command, args);
      app.commands.push([command, args]);
      app.spaces[0].tabs.push({ id: "shell", active: false });
    };
    setGlobal(fileKey("/a"), "a");
    showFile({ real: PATH, on: null, name: "x" }, app.cx);
    await advance(100);
    if (other === "file") showFile({ real: "/a", on: null, name: "a" }, makeCx());
    else run("tab.close", { id: app.panes.find((p) => p.name === fileKey("/a")).tab });
    await advance(4000);
    assert.deepEqual([tabs(0), tabs(1).includes(PATH)], [["shell"], true], other);
    Object.assign(app, { exec, run });
  }
});

test("a space stays after a move that Herdr did not do, and when two files leave its only split", async () => {
  await global({ others: [] });
  const { run } = app, { tab } = app.panes.find((p) => p.name === fileKey(PATH));
  app.run = (command, args) => {
    if (command === "pane.close") return void app.commands.push([command, args]); // slow
    if (command !== "tab.new" || args.mod) return run(command, args);
    app.commands.push([command, args]);
    app.spaces[0].tabs.push({ id: "shell", active: false });
  };
  replaceTab(tab);
  app.panes.push({ ...app.panes.find((p) => p.tab === tab), pane: "other", name: fileKey("/b") });
  replaceTab("other");
  await show({ path: PATH, space: undefined });
  assert.deepEqual([tabs(0), tabs(1).at(-1)], [["shell"], PATH]);
});

test("the look at the disk of a machine has a short limit", async () => {
  await global();
  showFile({ real: PATH, on: null, name: "x" }, app.cx);
  await advance(10);
  assert.ok(app.execOptions.timeout <= 5000);
  await advance(500);
});

test("two files that move at once do not wait for each other", async () => {
  await global();
  app.disk.set("/a", "text");
  setGlobal(fileKey("/a"), "a");
  addTab({ mod: "terminal", space: "s1" }, "y");
  app.spaces.forEach((s) => { s.active = s.id === "s2"; });
  const { run } = app;
  app.run = (command, args) => { run(command, args); if (command === "tab.close") app.cx.timer.after(60, () => keptForMove(fileKey("/a"))); };
  openFile({ path: PATH }, app.cx);
  openFile({ path: "/a" }, makeCx());
  await advance(600);
  assert.deepEqual(tabs(1).slice(1).sort(), ["/a", PATH]);
});

test("a file of all spaces is never a preview, and a quiet opening moves nothing", async () => {
  await show({ path: "/p", preview: true });
  setGlobal(fileKey("/p"), "p");
  assert.equal(isPreview(fileKey("/p")), false);
  await show({ path: "/p", preview: true });
  assert.equal(isPreview(fileKey("/p")), false);
  addTab({ mod: "terminal", space: "s2" }, "x");
  await show({ path: "/p", space: "s2", quiet: true });
  assert.deepEqual(ran("tab.close"), []);
});
