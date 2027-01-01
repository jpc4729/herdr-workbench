#!/usr/bin/env node
// The Explorer with the projects of Spaces: which ones open, which checkout shows, and what it reads for each one.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { onClock, panel } from "../../../support/clock.mjs";
import { app, cx, focus, focusFile, forget, MODIFIED, open, Files, repository, repositoryAt, reset, settle, TEXT } from "../support/host.mjs";
import { all, find } from "../../../support/herdr.mjs";
import { checkouts } from "../../../support/projects.mjs";

const { menuItems } = await import("../../../../../herdr-app/mods/files/view/menu.js");
const { idOf } = await import("../../../../../herdr-app/shared/ui/layout/menu.js");
import { scratch } from "../../../support/scratch.mjs";

beforeEach(forget);
const place = (path, branch = "main", on = null) => ({ path, on, branch, label: "checkout" });
const project = (name, ...places) => ({ key: `key ${name}`, name, places });
/** The Explorer with these projects and a terminal in `cwd`. */
async function startWith(projects, cwd, machine = null) {
  reset(cwd, machine);
  app.shared["workbench-spaces.projects"] = projects;
  const ui = open();
  await settle();
  return ui;
}
/** The person goes to a terminal in this folder. */
async function go(ui, cwd) {
  app.panes[0].cwd = cwd;
  focus(app.panes[0]);
  ui.draw();
  await settle();
}
const press = (ui, key) => ui.tree().$on_key_down({ key, keystroke: key }, cx);
const row = (ui, name) => ui.items().find((item) => item.$id === "project" && item.$accessibility_label.startsWith(name));
const point = (ui, y) => ui.tree().$on_window_mouse_move({ position: { x: 9, y: y + 100 }, local_position: { x: 9, y }, bounds: { width: 300, height: 400 } }, cx);
/** The popup that is open now: its labels, its icons and what a choice runs. */
function popup() {
  app.props = { ...app.overlays.pop().props, overlay: "o1" };
  const view = new Files();
  view.init({}, cx);
  const items = all(view.render(cx)).filter((node) => node.$role === "menu_item"), given = app.props;
  app.props = {};
  return { labels: items.map((item) => item.$accessibility_label), icons: items.map((item) => item.kids[0].$id.split("/").pop()), choose(label) {
    app.props = given;
    items.find((item) => item.$accessibility_label === label).$on_click({}, cx);
    app.props = {};
    return app.runs.pop()[0];
  } };
}

/** What the open popup draws. */
function menuShown() {
  app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
  const view = new Files();
  view.init({}, cx);
  const drawn = view.render(cx);
  app.props = {};
  return drawn;
}

test("finding a file does not build every unvisited worktree", () => {
  const places = Array.from({ length: 1000 }, (_, i) => place("/checkout-" + i));
  reset(places[0].path);
  app.shared["workbench-spaces.projects"] = [project("one", ...places)];
  const { projects } = open().view;
  projects.sync();
  assert.equal(projects.find("/checkout-999/file", null).place.path, "/checkout-999");
  assert.equal(projects.trees.size, 2);
});

test("a recently revisited checkout keeps its tree as new checkouts arrive", async () => {
  const places = Array.from({ length: 10 }, (_, i) => place("/checkout-" + i));
  reset(places[0].path);
  app.shared["workbench-spaces.projects"] = [project("one", ...places)];
  const ui = open(), projects = ui.view.projects;
  const visit = (i) => {
    app.panes[0].cwd = places[i].path;
    focus(app.panes[0]);
    projects.sync();
    return projects.here();
  };
  const first = visit(0);
  for (let i = 1; i <= 8; i++) visit(i);
  assert.equal(visit(0), first);
  visit(9);
  assert.equal(projects.trees.size, 9);
  assert.ok(visit(0) === first, "the least recently used checkout should go first");
});

test("500 folders one after the other leave the trees of the last few, also after all folders close", () => {
  reset("/folder-0");
  const { projects } = open().view;
  for (let i = 0; i < 500; i++) {
    app.panes[0].cwd = `/folder-${i}`;
    focus(app.panes[0]);
    projects.sync();
  }
  assert.deepEqual([projects.list.length, projects.trees.size], [1, 9], "the one that shows and eight for a return");
  projects.foldAll();
  assert.equal(projects.trees.size, 9);
});

test("each project has one row with its branch and changes, and only that of the terminal is open", async () => {
  const [a, b] = [repository("d/x", "same"), repository("same", "z")];
  writeFileSync(join(b, "z"), "changed");
  writeFileSync(join(b, "new"), "");
  const ui = await startWith([project("beta", place(b, "feat/z")), project("alpha", place(a))], join(a, "d"));
  assert.deepEqual(ui.projects(), ["beta, feat/z, 2 changed files, Contains modified files, closed", "alpha, main, open"]);
  assert.deepEqual(ui.names(), ["d", "same"], "the tree starts at the checkout and not at the folder of the terminal");
  assert.deepEqual([row(ui, "beta"), row(ui, "alpha")].map((item) => [item.$aria_level, item.kids[1].kids[0].$text_color]), [[1, MODIFIED], [1, TEXT]]);
  // The same path in two projects: the fake list refuses rows with the same key.
  await ui.click("", "beta");
  assert.deepEqual(ui.names(), ["new", "same", "z", "d", "same"]);
  assert.deepEqual(new Set(ui.view.files.rows.map((one) => one.key)).size, ui.view.files.rows.length);
});

test("a project that opened by itself closes when the terminal leaves it, unless the person used it", async () => {
  const [a, b, c] = [repository("a/x"), repository("b/x"), repository("c")];
  const ui = await startWith([project("alpha", place(a)), project("beta", place(b)), project("gamma", place(c))], a);
  const opened = () => ui.projects().filter((said) => said.endsWith("open")).map((said) => said.split(",")[0]);
  app.revealed = null;
  await go(ui, b);
  assert.deepEqual([opened(), app.revealed], [["beta"], 1], "its row scrolls into view");
  await ui.click("b");
  await go(ui, a);
  assert.deepEqual(opened(), ["alpha", "beta"], "the person opened a folder in it");
  await ui.click("", "alpha");
  assert.deepEqual(opened(), ["beta"], "the person can close the current one");
  await go(ui, c);
  await go(ui, a);
  assert.deepEqual(opened(), ["alpha", "beta"]);
  // A folder outside all projects has a row at the end.
  const other = repository("other");
  await go(ui, other);
  assert.deepEqual([opened(), ui.names().at(-1)], [["beta", other.split("/").pop()], "other"]);
  await go(ui, a);
  assert.equal(ui.projects().length, 3);
  assert.deepEqual(ui.names().slice(0, 1), ["a"]);
});

test("the longest path and the machine say which project the terminal is in", async () => {
  const root = repository("inner/x", "y"), inner = join(root, "inner");
  const list = [project("outer", place(root)), project("inner", place(inner)), project("far", place(root, "main", "vps"))];
  const ui = await startWith(list, inner);
  assert.deepEqual(ui.projects().map((said) => said.split(", ").at(-1)), ["closed", "open", "closed"]);
  const far = await startWith(list, root, "vps");
  assert.deepEqual(far.projects().map((said) => said.split(", ").at(-1)), ["closed", "closed", "open"]);
});

test("the keys reach each checkout, also of two with one name", () => {
  const places = ["/one", "/two", "/three"].map((path, i) => ({ path, on: null, text: i < 2 ? "main" : "fix", shown: !i })), [[, ...items]] = menuItems({ checkouts: { project: "alpha", places } });
  assert.deepEqual([new Set(items.map(idOf)).size, items.map((item) => item.hint)], [3, ["/one", "/two", ""]]);
});

test("a project with several checkouts shows that of the terminal, or the one that the person chose", async () => {
  const [one, two, other] = [repository("one"), repository("two"), repository("other")];
  const ui = await startWith([project("alpha", place(one, "main"), place(two, null)), project("beta", place(other))], other);
  assert.match(ui.projects()[0], /^alpha, main,/);
  // The branch under the pointer is a button.
  point(ui, 3);
  const button = find(ui.draw(), "files-branch");
  assert.match(button.$accessibility_label, /Choose the checkout of alpha/);
  button.$on_mouse_down.left({}, cx);
  button.$on_click({}, cx);
  assert.match(JSON.stringify(menuShown()), /Show checkout/, "it changes no branch in Git");
  const menu = popup();
  assert.deepEqual([menu.labels, menu.icons], [["main, chosen", "checkout"], ["git-branch.svg", "git-branch.svg"]]);
  await ui.send(menu.choose("checkout"));
  assert.match(ui.projects()[0], /^alpha, checkout,.*closed$/);
  point(ui, 25);
  assert.equal(find(ui.draw(), "files-branch"), undefined, "one checkout gives no choice");
  // The terminal comes first, and there the keyboard can choose another one too.
  await go(ui, one);
  assert.deepEqual(ui.names(), ["one"]);
  ui.view.focus.focus();
  press(ui, "home");
  ui.tree().$on_key_down({ key: "f10", keystroke: "shift-f10" }, cx);
  const row = popup();
  assert.deepEqual(row.labels, ["main, chosen", "checkout", "New terminal here", "New file…", "New folder…", "Copy path", "Reveal in Finder"]);
  await ui.send(row.choose("checkout"));
  assert.deepEqual(ui.names(), ["two"]);
  await go(ui, other);
  assert.deepEqual(ui.names(), ["two", "other"], "the choice stays, and the project too");
  await go(ui, one);
  assert.deepEqual(ui.names(), ["one"], "the terminal moved, so its checkout shows again");
});

/** Two or more projects whose Git takes 100 ms, on a clock. `/a` has the terminal. */
async function onTime(names, pass) {
  reset("/a");
  app.shared["workbench-spaces.projects"] = names.map((name) => project(name, place(`/${name}`, "main", name === "far" ? "vps" : null)));
  let busy = 0;
  app.peak = 0;
  app.exec = async (command, args, { cwd, on }) => {
    const kind = args.includes("status") ? "status" : args.includes("rev-parse") ? "root" : args[1].includes("check-ignore") ? "ignored" : "list";
    app.calls.push([kind, cwd ?? args[3], on ?? null]);
    if (kind === "status" && cwd !== "/a") app.peak = Math.max(app.peak, ++busy);
    await app.wait(100);
    if (kind === "status" && cwd !== "/a") busy--;
    const stdout = { status: " M f\0", ignored: "", root: `${cwd}\n${args.includes("--show-prefix") ? "\n" : ""}`, list: `${args[3]}\n\0f\0f\0` }[kind];
    return { code: 0, stdout, stderr: "" };
  };
  app.layout = panel(false, "files");
  const ui = open();
  await pass(3000);
  return { ui, of: (path) => app.calls.filter(([, cwd]) => cwd === path).map(([kind]) => kind) };
}

test("Git reads a closed project once and then every 60 s, two at a time, and no closed one on another machine", () => onClock(app, cx, async (pass) => {
  const { ui, of } = await onTime(["a", "b", "c", "d", "far"], pass);
  for (const path of ["/b", "/c", "/d"]) assert.deepEqual(of(path), ["root", "status"], "no list, no more");
  assert.deepEqual([app.peak, of("/far")], [2, []]);
  assert.equal(ui.projects().filter((said) => said.includes("1 changed file,")).length, 4);
  app.calls = [];
  app.redraws = 0;
  await pass(55000);
  assert.deepEqual(of("/b"), []);
  await pass(6000);
  assert.deepEqual(of("/b"), ["root", "status"]);
  assert.equal(app.redraws, 0, "nothing new to see");
}));

test("a hidden view and an inactive window read nothing", () => onClock(app, cx, async (pass) => {
  const { ui } = await onTime(["a", "b"], pass);
  for (const [away, back] of [
    [() => { app.layout = panel(false, "changes"); }, () => { app.layout = panel(false, "files"); }],
    [() => { app.active = false; }, () => { app.active = true; }],
  ]) {
    away();
    app.change(["/a/file"]);
    app.calls = [];
    await pass(130000);
    assert.deepEqual(app.calls, []);
    back();
    await pass(3000);
    assert.deepEqual(new Set(app.calls.map(([, cwd]) => cwd)), new Set(["/a", "/b"]), "both when it is back");
  }
  // Also a project that opens while nobody sees it.
  app.layout = panel(false, "changes");
  await pass(100);
  app.calls = [];
  app.panes[0].cwd = app.focused.cwd = "/b";
  ui.draw();
  await pass(5000);
  assert.deepEqual(app.calls, []);
}));

test("a project that opens in an inactive window on screen shows its files, and then waits", () => onClock(app, cx, async (pass) => {
  const { ui, of } = await onTime(["a", "b"], pass);
  app.active = false;
  await pass(1000);
  app.calls = [];
  app.panes[0].cwd = app.focused.cwd = "/b";
  ui.draw();
  await pass(1000);
  assert.deepEqual(of("/b").slice(0, 1), ["list"]);
  assert.deepEqual(ui.names(), ["f"], "it does not stay at “Loading files…”");
  app.calls = [];
  await pass(30000);
  assert.deepEqual(app.calls, []);
}));

test("a folder without a repository shows its name once", async () => {
  const a = repository("x"), ui = await startWith([project("a", place(a)), project("work", { ...place(a, null), label: "work" })], a);
  assert.deepEqual(ui.projects(), ["a, main, open", "work, closed"]);
});

test("a project that closes ends its watch, and an open one on another machine is read", () => onClock(app, cx, async (pass) => {
  const { ui, of } = await onTime(["a", "far"], pass);
  const { watch } = ui.here().context;
  let ended = 0;
  watch.pending.cancel = () => { ended++; };
  ui.list().$on_item_click(ui.key("", "a"), cx);
  assert.deepEqual([ended, ui.names()], [1, []]);
  ui.list().$on_item_click(ui.key("", "far"), cx);
  await pass(1000);
  assert.deepEqual(of("/far").slice(0, 1), ["list"]);
  assert.ok(app.calls.every(([, cwd, on]) => cwd !== "/far" || on === "vps"));
}));

test("all other repos come after the projects of Spaces, and each repo once", async () => {
  const [a, b, c, d] = [["me/alpha", "a"], ["me/beta", "b"], ["me/tool", "c"], ["you/tool", "d"]].map(([key, file]) => repositoryAt(`projects/${key}/main`, file));
  const ui = await startWith([{ key: "me/beta", name: "beta", places: [place(b)] }], b);
  app.repos = async (folder) => { app.asked = folder; return checkouts("me/alpha/main", "me/beta/main", "me/tool/main", "you/tool/main"); };
  ui.view.projects.readRepos(cx);
  await settle();
  assert.equal(app.asked, `${scratch}/projects/`);
  const names = () => ui.projects().map((said) => said.split(",")[0]);
  assert.deepEqual(names(), ["beta", "alpha", "me/tool", "you/tool"], "two with the same name say their owner");
  await ui.click("", "alpha");
  assert.deepEqual(ui.names(), ["b", "a"]);
  // A session there puts it into Spaces. Its files stay open.
  app.shared["workbench-spaces.projects"].push({ key: "me/alpha", name: "alpha", places: [place(a)] });
  assert.deepEqual([names(), ui.names()], [["beta", "alpha", "me/tool", "you/tool"], ["b", "a"]]);
  // A terminal in a repo that Spaces does not have opens that one, and gets no row of its own.
  await go(ui, d);
  assert.deepEqual([names().length, ui.names()], [4, ["a", "d"]]);
});

test("the list of repos comes with the first draw, and then every minute while someone can see it", () => onClock(app, cx, async (pass) => {
  reset("/a");
  app.layout = panel(false, "files");
  app.active = false;
  let reads = 0, answer = checkouts("me/one/main");
  app.repos = async () => { reads++; return answer; };
  app.exec = async () => ({ code: 128, stdout: "", stderr: "" });
  const ui = open(), names = () => ui.projects().map((said) => said.split(",")[0]);
  ui.draw();
  await pass(1000);
  assert.deepEqual([reads, names()], [1, ["one", "a"]], "also in an inactive window");
  await pass(130000);
  assert.equal(reads, 1);
  app.active = true;
  answer = checkouts("me/one/main", "me/two/main");
  await pass(3000);
  assert.deepEqual([reads, names()], [2, ["one", "two", "a"]], "a new clone");
  answer = { code: 1, stdout: "", stderr: "broken" };
  await pass(61000);
  assert.deepEqual([reads, names()], [3, ["one", "two", "a"]], "a failure keeps the last list");
  app.layout = panel(false, "changes");
  await pass(130000);
  assert.equal(reads, 3, "a hidden view reads nothing");
}));

test("a machine that does not answer says so in its own tree", async () => {
  const root = repository("x");
  reset(root);
  const { exec } = app;
  app.exec = (command, args, options) => options.on ? Promise.reject(Error("vps is unreachable")) : exec(command, args, options);
  app.shared["workbench-spaces.projects"] = [project("far", place(root, "main", "vps")), project("near", place(root))];
  const ui = open();
  await settle();
  await ui.click("", "far");
  ui.draw();
  assert.deepEqual(ui.view.files.rows.map((one) => [one.kind ?? "file", one.label]), [["project", "far"], ["note", "Not connected"], ["project", "near"], ["file", "x"]]);
  assert.equal(ui.view.files.shownRow(), -1);
});

test("reveal opens the project of the shown file, also another checkout of it", async () => {
  const [a, b, c] = [repository("a"), repository("b/x", "b/y"), repository("c")];
  const ui = await startWith([project("alpha", place(a)), project("beta", place(c, "main"), place(b, "feat"))], a);
  focusFile(join(b, "b/x"));
  await ui.send("reveal");
  assert.deepEqual([ui.names(), app.notices], [["a", "b", "b/x", "b/y"], []]);
  assert.match(ui.projects()[1], /^beta, feat,/);
  assert.equal(ui.row("b/x").$aria_active_descendant, true);
  assert.equal(ui.row("b/x").$bg, "selected");
});

test("a new file goes to its own project, also a closed one", async () => {
  const [a, b] = [repository("a"), repository("b/x")], ui = await startWith([project("alpha", place(a)), project("beta", place(b))], a);
  writeFileSync(join(b, "b/new"), "");
  const file = { path: `${b}/b`, place: `${b}/b`, relative: "b", dir: true, gone: false, on: null, space: "s1" };
  await ui.send(`made:${JSON.stringify({ kind: "folder", file, to: `${b}/b/new` })}`);
  assert.deepEqual(ui.names(), ["a", "b", "b/new", "b/x"]);
});

test("the filter command opens and closes the filter, which finds projects by name too", async () => {
  const [a, b] = [repository("fig", "pear"), repository("x")], ui = await startWith([project("alpha", place(a)), project("beta", place(b))], a);
  // The title row of the sidebar shows it on its button.
  const shared = () => app.shared["workbench-files.filtering"];
  await ui.send("filter");
  assert.deepEqual([ui.view.filter.open, shared()], [true, true]);
  ui.view.filter.input.type("bet", cx);
  assert.deepEqual([ui.projects().length, ui.names()], [1, []]);
  ui.view.filter.input.type("fig", cx);
  assert.deepEqual([ui.projects().map((said) => said.split(",")[0]), ui.names()], [["alpha"], ["fig"]]);
  await ui.send("filter");
  assert.deepEqual([ui.view.filter.open, ui.projects().length, shared()], [false, 2, false]);
  ui.view.filter.show(cx, "x");
  ui.view.filter.typing = false;
  focusFile(join(a, "fig"));
  await ui.send("reveal");
  assert.deepEqual([ui.view.filter.open, shared()], [false, false], "a row that must show closes it");
  app.shared["workbench-files.filtering"] = true;
  open();
  assert.equal(shared(), false, "a new panel starts without it");
});

test("without a project the view has the button for one", async () => {
  reset(null);
  Object.assign(app, { spaces: [], focused: null });
  const ui = open();
  assert.match(ui.text(), /No projects yet.*The files of your projects show here\./);
  find(ui.draw(), "files-start").$on_click({}, cx);
  assert.deepEqual(app.runs, [["workbench-spaces.new"]]);
});

test("a project that nobody looked at yet has its whole menu", async () => {
  const [a, b] = [repository("a"), repository("b")];
  reset(a);
  app.shared["workbench-spaces.projects"] = [project("alpha", place(a)), project("beta", place(b))];
  app.layout = panel(false, "changes"); // the scan of a closed project waits
  const ui = open();
  assert.deepEqual(ui.menu("", "beta").labels, ["New terminal here", "New file…", "New folder…", "Copy path", "Reveal in Finder"]);
  await settle();
});

test("a checkout that is gone offers nothing that makes it again", async () => {
  const [a, b] = [repository("a"), repository("b")];
  rmSync(b, { recursive: true });
  const ui = await startWith([project("alpha", place(a)), project("beta", place(b))], a);
  assert.deepEqual(ui.menu("", "beta").labels, ["Copy path"]);
});
