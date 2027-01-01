#!/usr/bin/env node
// What the Explorer does with a file: open, rename, make, drag, find and move to the Trash.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { app, cx, FILE_TAB, fileKey, focusFile, git, open, Files, repository, settle, start, write, forget } from "../support/host.mjs";
import { all, Copy, trashRefuses, until, untilDraw } from "../../../support/herdr.mjs";
import { scratch as temp } from "../../../support/scratch.mjs";

const { openFile } = await import("../../../../../herdr-app/shared/window/files/open.js");

beforeEach(forget);
const BESIDE = "Open beside, ⌘↵";

/** The menu that is open now, as its labels and as the command of each one. */
function popup() {
  app.props = { ...app.overlays.pop().props, overlay: "o1" };
  const view = new Files();
  view.init({}, cx);
  const items = all(view.render(cx)).filter((node) => node.$role === "menu_item");
  app.props = {};
  app.keys = null; // the popup had it
  return { labels: items.map((item) => item.$accessibility_label), choose(label) {
    app.props = { overlay: "o1" };
    items.find((item) => item.$accessibility_label === label).$on_click({}, cx);
    app.props = {};
    return app.runs.pop()[0];
  } };
}
const shownRing = (ui) => ui.rows().filter((row) => row.$border_color === "accent").map((row) => row.$id.slice(5));

test("a folder is not opened as a file, such as a submodule or a link to one", async () => {
  const root = repository("sub/a.txt");
  symlinkSync(join(root, "sub"), join(root, "link"));
  await start(root);
  for (const path of ["sub", "link", "gone"]) await openFile({ path: join(root, path) }, cx);
  assert.deepEqual(app.notices.map((n) => n.body), ["This is a folder, not a file.", "This is a folder, not a file.", "This file no longer exists."]);
  assert.deepEqual(app.runs, []);
});

test("a click opens a preview, a double-click keeps the file and Option opens it beside the terminal", async () => {
  const root = repository("a"), ui = await start(root);
  const PREVIEW = "workbench-editor.preview";
  const press = async (event) => {
    ui.tree().$on_mouse_down.left(event, cx);
    await ui.click("a");
    await until(() => app.runs.some(([name]) => /^tab.new|^pane.split/.test(name)));
    const made = app.runs.find(([name]) => /^tab.new|^pane.split/.test(name))?.[0], preview = Boolean(app.shared[PREVIEW]?.s1);
    Object.assign(app, { runs: [], shared: {} });
    return [made, preview];
  };
  assert.deepEqual(await press({ click_count: 1 }), ["tab.new", true]);
  assert.deepEqual(await press({ click_count: 2 }), ["tab.new", false]);
  assert.deepEqual(await press({ click_count: 1, modifiers: { alt: true } }), ["pane.split", false]);
  const key = async (keystroke) => {
    ui.tree().$on_key_down({ key: keystroke, keystroke }, cx);
    await until(() => app.runs.length);
    const made = app.runs[0]?.[0], preview = Boolean(app.shared[PREVIEW]?.s1);
    Object.assign(app, { runs: [], shared: {} });
    return [made, preview];
  };
  assert.deepEqual([await key("enter"), await key("space"), await key("cmd-enter")], [["tab.new", false], ["tab.new", true], ["pane.split", false]]);
});

test("the row menu has what the row allows", async () => {
  const root = repository("d/a", "d/lost", "z");
  rmSync(join(root, "d/lost"));
  const ui = await start(root);
  await ui.click("d");
  const work = ["New terminal here", "New file…", "New folder…", "Rename…", "Copy path", "Copy relative path", "Reveal in Finder", "Move to Trash…"];
  assert.deepEqual(ui.menu("d/a").labels, ["Open", BESIDE, ...work]);
  assert.deepEqual(ui.menu("d").labels, work);
  assert.deepEqual(ui.menu("d/lost").labels, ["Copy path", "Copy relative path"]);
  const [name] = ui.menu("d/a").choose(BESIDE);
  assert.ok(name.startsWith("workbench-tabs.open:"));
  assert.deepEqual(JSON.parse(name.slice(20)), { path: `${root}/d/a`, on: null, space: "s1", beside: true });
  assert.deepEqual(app.closed, ["o1"]);
  assert.deepEqual(ui.menu("d/a").choose("New terminal here"), ["tab.new", { space: "s1", folder: `${root}/d` }]);
  // Nothing changes a file on another machine.
  const far = await start(root, "vps");
  assert.deepEqual(far.menu("z").labels, ["Open", BESIDE, "New terminal here", "Copy path", "Copy relative path"]);
});

test("the row under the pointer has a button for its menu, also in a list that scrolled", async () => {
  const root = repository("d/a", "z"), ui = await start(root), get = (id) => all(ui.draw()).find((node) => node.$id === id);
  const move = (y, x = 9) => get("files-tree").$on_window_mouse_move({ position: { x, y: y + 100 }, local_position: { x, y }, bounds: { width: 300, height: 200 } }, cx);
  const scroll = (to) => { const tree = get("files-tree"); app.scrolled = to; tree.$on_scroll_wheel({}, cx); };
  const button = () => get("files-row-menu");
  assert.equal(button(), undefined);
  move(25);
  assert.deepEqual([button().$accessibility_label, button().$top], ["Actions for d", 23]);
  move(47);
  assert.deepEqual([button().$tooltip, button().$top], ["Actions for z", 45]);
  // A click opens the menu of a right-click. It does not open the row or take the keyboard.
  let stopped = 0;
  const own = { ...cx, stop_propagation() { stopped++; } };
  button().$on_mouse_down.left({}, own);
  assert.equal(stopped, 1);
  button().$on_click({}, own);
  assert.deepEqual([stopped, popup().labels, ui.view.files.cursor.path, ui.view.overlayKeys], [2, ui.menu("z").labels, "z", false]);
  scroll(22);
  move(25);
  assert.deepEqual([button().$tooltip, button().$top], ["Actions for z", 23]);
  get("files-tree").$on_scroll_wheel({}, cx);
  assert.equal(button(), undefined, "the rows move away from the pointer");
  move(3);
  ui.view.moveTo(1, cx);
  assert.equal(button(), undefined, "the keyboard can scroll the row away");
  scroll(0);
  for (const [y, x] of [[3, -1], [3, 301], [199, 9]]) {
    move(3);
    assert.ok(button());
    move(y, x);
    assert.equal(button(), undefined);
  }
});

test("the menu of a project, also when the folder is empty", async () => {
  const folder = ["New terminal here", "New file…", "New folder…", "Copy path", "Reveal in Finder"], get = (ui, id) => all(ui.draw()).find((node) => node.$id === id);
  const root = repository("d/a"), ui = await start(root);
  const { name } = ui.view.projects.list[0];
  assert.deepEqual(ui.menu("", name).labels, folder);
  await ui.send(ui.menu("", name).choose("Copy path")[0]);
  assert.deepEqual(app.copied, [root]);
  // An empty folder has a row that makes its first file.
  const none = join(temp, "none");
  mkdirSync(none);
  const empty = await start(none), said = "workbench-files.new-file:";
  assert.equal(empty.names().length, 0);
  await empty.send("focus");
  assert.equal(app.keys, empty.view.focus);
  empty.tree().$on_key_down({ key: "f10", keystroke: "shift-f10" }, cx);
  assert.deepEqual(popup().labels, folder);
  await empty.send("focus");
  assert.equal(app.keys, empty.view.focus);
  empty.tree().$on_mouse_down.right({}, cx);
  empty.list().$on_item_secondary_click(empty.key("", "none"), {}, cx);
  assert.ok(popup().choose("New file…").startsWith(said));
  await empty.send("focus");
  assert.equal(app.keys, null, "a right-click leaves the keyboard in the terminal");
  // A click on a button gives the keyboard back only if it came from the keyboard, also after a press that ended elsewhere.
  const back = async (...events) => {
    app.keys = null;
    empty.tree().$on_window_mouse_move({ position: { x: 9, y: 103 }, local_position: { x: 9, y: 3 }, bounds: { width: 300, height: 200 } }, cx);
    for (const [id, event] of events) event === "up" ? all(empty.draw()).find((node) => node.$id === id).$on_key_up({ keystroke: "tab" }, cx)
      : event === "down" ? get(empty, id).$on_mouse_down.left({}, cx) : get(empty, id).$on_click({}, cx);
    await empty.send("focus");
    return app.keys === empty.view.focus;
  };
  assert.deepEqual([
    await back(["files-row-menu", "down"], ["files-row-menu", "click"]), await back(["files-row-menu", "click"]),
    await back(["files-row-menu", "down"], ["files", "up"], ["files-row-menu", "click"]),
  ], [false, true, true]);
  app.overlays = [];
  empty.list().$on_item_click(empty.view.files.rows.find((row) => row.kind === "new").key, cx);
  const dialog = await nameDialog(empty, null, null, "first.txt");
  assert.equal(dialog.said, "");
  assert.deepEqual([empty.names(), readdirSync(none)], [["first.txt"], ["first.txt"]]);
  // Nothing changes a folder on another machine.
  rmSync(join(none, "first.txt"));
  const far = await start(none, "vps");
  assert.doesNotMatch(far.text(), /New file…/);
  assert.deepEqual(far.menu("", "none").labels, ["New terminal here", "Copy path"]);
});

test("the menu opens from the keyboard, and only then the panel takes the keyboard back", async () => {
  const root = repository("a", "b"), ui = await start(root);
  await ui.send("focus");
  for (let i = 0; i < 2; i++) ui.tree().$on_key_down({ key: "down", keystroke: "down" }, cx);
  for (const keystroke of ["shift-f10", "menu"]) {
    app.overlays = [];
    ui.tree().$on_key_down({ key: "f10", keystroke }, cx);
    assert.equal(app.overlays[0].props.menu.path, `${root}/b`, keystroke);
  }
  app.keys = null; // the popup has it
  assert.deepEqual(shownRing(ui), ["b"], "the row stays marked while its menu is open");
  await ui.send("focus");
  assert.deepEqual(shownRing(ui), ["b"], "the same row, not the first");
  app.keys = null;
  await untilDraw(ui.view);
  app.stopped = 0;
  ui.list().$on_item_secondary_click(ui.key("a"), {}, cx);
  assert.equal(app.stopped, 0);
  await ui.send("focus");
  assert.equal(app.keys, null, "a right-click leaves the keyboard in the terminal");
});

test("a menu from the keyboard names its row and opens there, and one from the pointer at the pointer", async () => {
  const root = repository("a", "b"), ui = await start(root);
  await ui.send("focus");
  const opened = (event) => { event(); return app.overlays.pop(); }, key = () => ui.tree().$on_key_down({ key: "f10", keystroke: "shift-f10" }, cx);
  for (let i = 0; i < 2; i++) ui.tree().$on_key_down({ key: "down", keystroke: "down" }, cx);
  const first = opened(key);
  assert.deepEqual([first.props.caption, first.at], ["b", undefined], "nobody knows where the panel is before the pointer moves");
  // The third row ends at 66 px. The list starts at (50, 100) in the window.
  ui.tree().$on_window_mouse_move({ position: { x: 900, y: 500 }, local_position: { x: 850, y: 400 }, bounds: { width: 300, height: 400 } }, cx);
  assert.deepEqual(opened(key).at, { x: 58, y: 166 });
  app.zoom = 2;
  assert.deepEqual(opened(key).at, { x: 66, y: 232 });
  app.zoom = 1;
  app.viewport = { width: 1000, height: 300 };
  const above = opened(key);
  assert.equal(above.at.y, Math.max(0, 144 - above.height), "above the row, which has no room below");
  app.viewport = undefined;
  const pointed = opened(() => ui.list().$on_item_secondary_click(ui.key("b"), {}, cx));
  assert.deepEqual([pointed.props.caption, pointed.at], [undefined, undefined]);
});

test("the menu copies paths: relative to the repository, also from a folder in it", async () => {
  const root = repository("sub/a", "sub/b"), ui = await start(join(root, "sub"));
  await ui.send(ui.menu("a").choose("Copy path")[0]);
  await ui.send(ui.menu("a").choose("Copy relative path")[0]);
  assert.deepEqual(app.copied, [`${root}/sub/a`, "sub/a"]);
  const plain = join(temp, "no-repository");
  write(plain, "x/a", "x/b");
  const other = await start(plain);
  await other.click("x");
  await other.send(other.menu("x/a").choose("Copy relative path")[0]);
  assert.deepEqual(app.copied, ["x/a"]);
});

/** Opens the dialog for a name through the menu, and types it. Without a path, the dialog is open. */
async function nameDialog(ui, path, label, name) {
  if (path) await ui.send(ui.menu(path).choose(label)[0]);
  const spec = app.overlays.pop();
  if (!spec) return null;
  app.props = { ...spec.props, overlay: "o2" };
  const dialog = new Files();
  dialog.init({}, cx);
  dialog.render(cx);
  const was = dialog.dialog.input.value(), error = () => all(dialog.render(cx)).find((node) => node.$id === "file-name-error").kids[0];
  const enter = async (name) => {
    app.props = { ...spec.props, overlay: "o2" };
    app.runs = [];
    dialog.dialog.input.type(name, cx);
    dialog.dialog.input.emit("submit", cx);
    await until(() => !dialog.dialog.busy || app.runs.length);
    const said = error();
    app.props = {};
    const [made] = app.runs.pop() ?? [];
    app.runs = [];
    if (made) await ui.send(made);
    return said;
  };
  return { was, enter, type(name) { dialog.dialog.input.type(name, cx); return error(); }, where: () => all(dialog.render(cx)).find((node) => node.$id === "file-name-where").kids[0], said: name && await enter(name) };
}

test("New file and New folder never replace a file, and their row shows", async () => {
  const root = repository("d/a", "d/b", "z"), ui = await start(root);
  const dialog = await nameDialog(ui, "d", "New file…", "a");
  assert.match(dialog.said, /“a” already exists here/);
  assert.equal(dialog.where(), `In ${ui.view.projects.list[0].name}/d`);
  assert.deepEqual([".", "x/", "x/.."].map(dialog.type), ["", "", ""], "the person still types it");
  assert.match(dialog.type("../x"), /Leave out.*as in api\/users\.ts/);
  assert.equal(readFileSync(join(root, "d/a"), "utf8"), "d/a\n");
  for (const bad of ["../x", "x//y", "/x", "x/", "a\tb"]) assert.ok(await dialog.enter(bad), bad);
  assert.equal(existsSync(join(root, "x")), false);
  assert.equal(await dialog.enter("deep/er/new.ts"), "");
  assert.equal(readFileSync(join(root, "d/deep/er/new.ts"), "utf8"), "");
  assert.ok(ui.row("d/deep/er/new.ts"), "the tree opens to it");
  await until(() => app.runs.length);
  assert.equal(app.runs[0][1].props.path, `${root}/d/deep/er/new.ts`);
  assert.match((await nameDialog(ui, "z", "New folder…", "z")).said, /“z” already exists here/, "also with the name of the file below the pointer");
  await nameDialog(ui, "z", "New folder…", "-n $(x)");
  assert.ok(ui.row("-n $(x)"), "beside a file, not in it");
  const late = await nameDialog(ui, "d", "New file…");
  rmSync(join(root, "d"), { recursive: true });
  assert.match(await late.enter("x"), /no longer there/);
  assert.equal(existsSync(join(root, "d")), false, "it makes no folder again that is gone");
});

test("Rename keeps other files, changes only the case and waits for unsaved edits", async () => {
  const root = repository("d/a.ts", "d/b.ts", "z"), ui = await start(root);
  symlinkSync("a.ts", join(root, "d/link"));
  await ui.click("d");
  const dialog = await nameDialog(ui, "d/a.ts", "Rename…", "b.ts");
  assert.equal(dialog.was, "a.ts");
  assert.match(dialog.said, /already exists/);
  assert.ok(await dialog.enter("x/y"));
  assert.equal(await dialog.enter("A.ts"), "");
  assert.deepEqual(readdirSync(join(root, "d")).sort(), ["A.ts", "b.ts", "link"]);
  // -ef follows a link, and its target must not be lost.
  await ui.refresh();
  assert.match((await nameDialog(ui, "d/link", "Rename…", "b.ts")).said, /already exists/);
  assert.equal(readFileSync(join(root, "d/b.ts"), "utf8"), "d/b.ts\n");
  // The tab of the file follows.
  app.panes.push({ ...FILE_TAB, focused: false, name: fileKey(`${root}/d/b.ts`) });
  await nameDialog(ui, "d/b.ts", "Rename…", "c.ts");
  await until(() => app.runs.length);
  assert.equal(app.runs[0][1].props.path, `${root}/d/c.ts`);
  app.panes.push({ ...FILE_TAB, pane: "e2", tab: "t3", focused: false, name: fileKey(`${root}/d/c.ts`) });
  await until(() => app.runs.some(([name]) => name === "pane.close"));
  assert.deepEqual(app.runs.filter(([name]) => name === "pane.close"), [["pane.close", { pane: "e1" }]]);
  app.shared["workbench-editor.dirty"] = { [fileKey(`${root}/d/c.ts`)]: true };
  for (const path of ["d/c.ts", "d"]) {
    app.notices = [];
    assert.equal(await nameDialog(ui, path, "Rename…"), null);
    assert.match(app.notices[0].title, /has unsaved edits/);
  }
});

test("the panel hears of a rename whose dialog closed before the file had its name", async () => {
  const root = repository("a"), ui = await start(root), copy = new Copy(), own = copy.context(cx), dialog = new Files();
  await ui.send(ui.menu("a").choose("Rename…")[0]);
  app.props = { ...app.overlays.pop().props, overlay: "o2" };
  copy.run(() => {
    dialog.init({}, own);
    dialog.dialog.input.type("b", own);
    dialog.dialog.input.emit("submit", own);
  });
  copy.close();
  await until(() => app.runs.length);
  assert.equal(JSON.parse(app.runs[0][0].replace("workbench-files.made:", "")).to, `${root}/b`);
});

test("the open files of a renamed folder follow it, and an old tab stays if its new one does not open", async () => {
  const root = repository("d/a.ts", "d/sub/b.ts", "d/c.ts", "d/gone.ts", "z.ts"), ui = await start(root), dirty = "workbench-editor.dirty", pinned = "workbench-tabs.pinned";
  const paths = ["d/a.ts", "d/sub/b.ts", "d/c.ts", "d/gone.ts", "z.ts"], tabs = app.spaces[0].tabs = [{ id: "t1", active: true }];
  paths.forEach((path, i) => {
    tabs.push({ id: `f${i}`, active: false });
    app.panes.push({ ...FILE_TAB, pane: `e${i}`, tab: `f${i}`, focused: false, name: fileKey(`${root}/${path}`) });
  });
  app.panes.push({ ...app.panes[0], pane: "p2", terminal: "a2", tab: "f1", focused: false }); // b.ts is in a split
  app.shared[pinned] = { f0: true };
  app.shared["workbench-editor.global"] = { [fileKey(`${root}/d/a.ts`)]: "a.ts", [fileKey(`${root}/d/shut.ts`)]: "My file", [fileKey(`${root}/z.ts`)]: "z.ts" };
  // As Herdr does it: a new tab at the end, whose pane gets its name later.
  const closed = [], shown = [], { exec } = app;
  let count = 0;
  const show = (id) => { shown.push(id); for (const tab of tabs) tab.active = tab.id === id; };
  const place = () => tabs.forEach((tab, i) => { tab.index = i + 1; });
  place();
  Object.defineProperty(app, "runs", { configurable: true, value: { push([name, args]) {
    if (name === "tab.new") {
      tabs.push({ id: `n${++count}`, active: false });
      if (args.focus !== false) show(`n${count}`);
      app.panes.push({ ...FILE_TAB, pane: `new-${count}`, tab: `n${count}`, focused: false, name: null });
    } else if (name === "pane.rename") {
      app.panes.find((p) => p.pane === args.pane).name = args.name;
      if (args.name.startsWith("c.ts")) app.shared[dirty] = { [fileKey(`${root}/d/c.ts`)]: true }; // the person types in the old tab
    } else if (name === "tab.move") {
      tabs.splice(args.index - 1, 0, ...tabs.splice(tabs.findIndex((t) => t.id === args.id), 1));
    } else if (name === "tab.select") show(args.id);
    else if (name === "pane.close") {
      const { tab, name } = app.panes.find((p) => p.pane === args.pane);
      closed.push(name.split(" ")[0]);
      if (closed.length === 1) for (const t of tabs) t.active = t.id === "f4"; // the person goes to another tab
      app.panes = app.panes.filter((p) => p.pane !== args.pane);
      if (!app.panes.some((p) => p.tab === tab)) tabs.splice(tabs.findIndex((t) => t.id === tab), 1);
    }
    place();
  } } });
  app.exec = (command, args, options) => command === "sh" && args.at(-1).endsWith("gone.ts") ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : exec(command, args, options);
  renameSync(join(root, "d"), join(root, "new"));
  const file = { path: `${root}/d`, place: `${root}/d`, relative: "d", dir: true, gone: false, on: null, space: "s1" };
  await ui.send(`made:${JSON.stringify({ kind: "rename", file, to: `${root}/new` })}`);
  const shows = (tab) => app.panes.filter((p) => p.tab === tab.id).map((p) => p.name ? p.name.slice(p.name.indexOf("/") + root.length + 1) : p.pane).join("+");
  await until(() => app.notices.length);
  await settle();
  assert.deepEqual(closed, ["a.ts", "b.ts"]);
  assert.match(app.notices[0].title, /Cannot open gone\.ts/);
  assert.equal(shows(tabs[1]), "new/a.ts", "it has the place of the old tab");
  assert.deepEqual(app.shared[pinned], { [tabs[1].id]: true }, "and its pin");
  assert.deepEqual(app.shared["workbench-editor.global"], { [fileKey(`${root}/z.ts`)]: "z.ts", [fileKey(`${root}/new/a.ts`)]: "a.ts", [fileKey(`${root}/new/shut.ts`)]: "My file" }, "a file of all spaces stays one, also without a tab");
  assert.deepEqual(tabs.map(shows).sort(), ["d/c.ts", "d/gone.ts", "new/a.ts", "new/c.ts", "new/sub/b.ts", "p1", "p2", "z.ts"]);
  assert.deepEqual([shown, tabs.filter((t) => t.active).map(shows)], [[], ["z.ts"]], "no new tab shows, and the person stays in the chosen one");
  // The shown file follows, and only once.
  for (const tab of tabs) tab.active = shows(tab) === "new/a.ts";
  const [from, to] = [`${root}/new/a.ts`, `${root}/new/A2.ts`];
  renameSync(from, to);
  await ui.send(`made:${JSON.stringify({ kind: "rename", file: { ...file, path: from, place: from, dir: false }, to })}`);
  await until(() => closed.length >= 3);
  await settle();
  assert.deepEqual([shown, tabs.filter((t) => t.active).map(shows), shows(tabs[1])], [[tabs[1].id], ["new/A2.ts"], "new/A2.ts"]);
  Object.defineProperty(app, "runs", { configurable: true, writable: true, enumerable: true, value: [] });
});

test("Move to Trash asks first and uses the Trash", async () => {
  const LONG = "customer-invoice-totals-of-the-last-year-by-country.md", root = repository("d/a", "z", LONG), ui = await start(root);
  app.shared["workbench-editor.dirty"] = { [fileKey(`${root}/d/a`)]: true };
  const { exec } = app, trashed = [];
  app.exec = (command, args, options) => command.endsWith("trash") ? (trashed.push([command, ...args]), Promise.resolve(args[0].endsWith("z") ? trashRefuses("You have no permission.") : { code: 0, stdout: "", stderr: "" })) : exec(command, args, options);
  await ui.send(ui.menu("d").choose("Move to Trash…")[0]);
  const { mod, props } = app.overlays.pop();
  assert.deepEqual([mod, props.verb, props.destructive, props.lines, trashed], ["workbench-confirm", "Move to Trash", true, ["A file in it has unsaved edits"], []]);
  app.shared["workbench-editor.global"] = { [fileKey(`${root}/d/shut`)]: "shut", [fileKey(`${root}/z`)]: "z" };
  await ui.send(props.command.name);
  assert.deepEqual(app.shared["workbench-editor.global"], { [fileKey(`${root}/z`)]: "z" });
  assert.deepEqual(trashed, [["/usr/bin/trash", `${root}/d`]]);
  assert.deepEqual(app.notices, []);
  await ui.send(ui.menu("z").choose("Move to Trash…")[0]);
  const plain = app.overlays.pop().props;
  assert.deepEqual([plain.destructive, plain.lines], [false, []], "the user can put it back");
  await ui.send(plain.command.name);
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Cannot move it to the Trash", "You have no permission."]);
  await ui.send(ui.menu(LONG).choose("Move to Trash…")[0]);
  assert.ok(app.overlays.pop().props.title.length < 60, "a long name does not fill the question");
});

test("a file or folder drags into a terminal with its machine", async () => {
  const root = repository("d/a", "d/lost", "z");
  rmSync(join(root, "d/lost"));
  write(root, "line\nbreak");
  for (const machine of [null, "vps"]) {
    const ui = await start(root, machine), dragged = [];
    ui.view.row = ((row) => function (...args) {
      const box = row.apply(this, args), own = box.kids[0];
      if (own.$id.startsWith("file-")) dragged.push([own.$id.slice(5), own.$drag_paths]);
      return box;
    })(ui.view.row);
    await ui.click("d");
    dragged.length = 0;
    ui.draw();
    assert.deepEqual(dragged, [["d", [`${root}/d`]], ["d/a", [`${root}/d/a`]], ["d/lost", undefined], ["line\nbreak", undefined], ["z", [`${root}/z`]]]);
    assert.deepEqual(ui.row("z").$drag_paths_with, { on: machine });
  }
});

test("reveal opens the folders above the shown file and leaves the keyboard", async () => {
  const root = repository("a/b/c/x", "a/b/y", "z"), ui = await start(root);
  await ui.send("reveal");
  assert.match(app.notices.pop().title, /No open file/);
  focusFile(`${root}/a/b/c/x`);
  app.keys = null;
  await ui.send("reveal");
  assert.deepEqual(ui.names(), ["a/b", "a/b/c", "a/b/c/x", "a/b/y", "z"]);
  assert.deepEqual([app.revealed, app.keys, app.notices], [3, null, []]);
  assert.equal(ui.row("a/b/c/x").$aria_active_descendant, true);
  focusFile("/elsewhere/x");
  await ui.send("reveal");
  assert.match(app.notices.pop().title, /No project has this file/);
  focusFile(`${root}/a/gone`);
  await ui.send("reveal");
  assert.match(app.notices.pop().title, /does not list/);
  // The filter hides rows, so it goes.
  focusFile(`${root}/z`);
  ui.view.filter.show(cx, "y");
  await ui.send("reveal");
  assert.deepEqual([ui.view.filter.open, app.revealed], [false, 5]);
  // A panel that just opened has no list yet.
  const fresh = open();
  app.revealed = null;
  app.send("reveal");
  await until(() => app.revealed !== null, "the newly opened Explorer revealed the file");
  await settle();
  assert.equal(app.revealed, fresh.names().indexOf("z") + 1);
});

test("a command closes all folders and all projects", async () => {
  const root = repository("a/x", "a/y/z", "b/x"), ui = await start(root);
  const openAll = async () => { for (const path of ["a", "a/y", "b"]) await ui.click(path); };
  await openAll();
  assert.equal(ui.names().length, 6);
  await ui.send("collapse-all");
  assert.deepEqual([ui.names(), ui.projects().length], [[], 1]);
  await ui.click("", ui.view.projects.list[0].name);
  assert.deepEqual(ui.names(), ["a", "b"]);
});

test("typing finds rows in the open folders", async () => {
  const root = repository("src/apple.js", "src/pear.js", "src/deep/apple.md", "src/deep/fig", "zoo"), ui = await start(root);
  for (const path of ["src", "src/deep"]) await ui.click(path);
  await ui.send("focus");
  const type = (key, more = {}) => ui.tree().$on_key_down({ key, keystroke: key, key_char: key, ...more }, cx);
  type("a", { modifiers: { platform: true }, keystroke: "cmd-a" });
  assert.equal(ui.view.filter.open, false);
  type("p");
  assert.equal(ui.view.filter.query(), "p");
  const { input } = ui.view.filter;
  input.type("appl", cx);
  assert.deepEqual(ui.names(), ["src", "src/deep", "src/deep/apple.md", "src/apple.js"], "each match with the folders above it");
  assert.deepEqual(shownRing(ui), ["src/deep/apple.md"], "the first match, not its folder");
  const field = () => all(ui.draw()).find((node) => node.$id === "files-filter");
  field().$on_key_down({ key: "down", keystroke: "down" }, cx);
  assert.deepEqual(shownRing(ui), ["src/apple.js"]);
  field().$on_key_down({ key: "left", keystroke: "left" }, cx);
  assert.deepEqual(shownRing(ui), ["src/apple.js"], "the field moves its own cursor");
  input.emit("submit", cx);
  await until(() => app.runs.length);
  assert.equal(app.runs[0][1].props.path, `${root}/src/apple.js`);
  app.redraws = 0;
  await ui.refresh();
  assert.equal(app.redraws, 0, "a refresh that finds nothing new");
  input.type("nope", cx);
  assert.match(ui.text(), /Nothing here has “nope”\..*The filter looks only in open projects and folders\./);
  all(ui.draw()).find((node) => node.$id === "files-find").$on_click({}, cx);
  assert.deepEqual(app.runs.pop(), ["workbench-tabs.find:nope"], "Go to file has the same words");
  input.type("fig", cx);
  field().$on_key_down({ key: "escape", keystroke: "escape" }, cx);
  assert.deepEqual([ui.names().length, shownRing(ui)], [7, ["src/deep/fig"]], "Esc keeps the row and gives the panel the keyboard");
});

test("a folder with only a folder in it shares its row", async () => {
  const root = repository("a/b/c/x", "a/b/c/y/z", "lone/x", "m/n/o"), ui = await start(root);
  symlinkSync("..", join(root, "lone/up"));
  mkdirSync(join(root, "loop"));
  symlinkSync(".", join(root, "loop/self"));
  await ui.refresh();
  await ui.send("focus");
  ui.tree().$on_key_down({ key: "down", keystroke: "down" }, cx);
  ui.tree().$on_key_down({ key: "right", keystroke: "right" }, cx);
  await settle();
  assert.deepEqual(ui.names().slice(0, 3), ["a/b/c", "a/b/c/y", "a/b/c/x"]);
  const [row, child] = ui.rows();
  assert.deepEqual([row.kids[1].kids[0], row.$aria_level, child.$aria_level, shownRing(ui)], ["a/b/c", 2, 3, ["a/b/c"]]);
  // ← goes from the child to the shared row, then folds only its last folder.
  for (const key of ["right", "left"]) ui.tree().$on_key_down({ key, keystroke: key }, cx);
  assert.deepEqual(shownRing(ui), ["a/b/c"]);
  ui.tree().$on_key_down({ key: "left", keystroke: "left" }, cx);
  assert.equal(ui.names()[1], "lone");
  // A second entry splits the row, and the list below it moves in.
  await ui.click("a/b/c");
  write(root, "a/b/new");
  await ui.refresh();
  assert.deepEqual(ui.names().slice(0, 5), ["a/b", "a/b/c", "a/b/c/y", "a/b/c/x", "a/b/new"]);
  assert.deepEqual(ui.rows().slice(0, 4).map((row) => row.$aria_level), [2, 3, 4, 4]);
  assert.deepEqual(shownRing(ui), ["a/b/c"], "the keyboard stays on its folder");
  await ui.click("loop");
  assert.ok(ui.names().length < 20, "a link to its own folder ends");
  // A repository keeps its own row.
  git(join(root, "m/n"), "init", "-q");
  await ui.refresh();
  await ui.click("m");
  assert.deepEqual(ui.names().filter((name) => name.startsWith("m")), ["m", "m/n"]);
});
