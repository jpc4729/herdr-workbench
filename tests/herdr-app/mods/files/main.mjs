#!/usr/bin/env node
// The trees of the Explorer: their rows, the colors from Git, and when it reads them again.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { keepChanging, onClock, panel, pauses } from "../../support/clock.mjs";
import { ADDED, app, cx, DELETED, focus, focusFile, git, MODIFIED, open, repository, reset, settle, start, startOnClock, TEXT, write, forget } from "./support/host.mjs";
import { counted, until, untilDraw } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const { gitLetter } = await import("../../../../herdr-app/shared/git/checkout/letters.js");
const { compareEntries, sortKey } = await import("../../../../herdr-app/mods/files/model/folder.js");
const { treeState } = await import("../../../../herdr-app/mods/files/model/status.js");
const { activeTerminal, location } = await import("../../../../herdr-app/shared/window/last-terminal.js");
beforeEach(forget);

test("status letters", () => {
  const letters = { "!": ["DD", "AU", "UD", "UA", "DU", "AA", "UU"], U: ["??"], A: ["A ", " A"], D: ["D ", " D", "MD", "AD"], M: ["M ", " M", "MM", " T", "AM", "AT"] };
  for (const [letter, codes] of Object.entries(letters)) for (const xy of codes) assert.equal(gitLetter(xy), letter, xy);
});

test("sort order", () => {
  const sort = (...names) => names.map((name) => ({ name: name.replace("/", ""), dir: name.endsWith("/"), key: sortKey(name.replace("/", "")) })).sort(compareEntries).map((e) => e.name);
  assert.deepEqual(sort("b", "a10", "a2", "B1", "A1", "z/", ".x", "Y2/", "y10/"), ["Y2", "y10", "z", ".x", "A1", "a2", "a10", "b", "B1"]);
  assert.deepEqual(sort("a1b", "a01a", "a001"), ["a001", "a01a", "a1b"]);
});

test("a folder takes the highest state below it, in any order", () => {
  const letter = (...entries) => treeState([{ root: "/r", status: entries.map((e) => `${e}\0`).join("") }], "/r").letters.get("/r/d");
  assert.equal(letter(" D d/a", "?? d/b"), "U");
  assert.equal(letter("A  d/a", " D d/b"), "A");
  assert.equal(letter("A  d/a", " M d/x/b", "?? d/c"), "M");
  assert.equal(letter("UU d/x/y/a", " M d/b"), "!");
  assert.equal(letter(" D d/a"), undefined, "as in VS Code, a deleted file does not color its folder");
  // A long folder's list is cut, so the state alone must know that "a" is still there.
  const { gone } = treeState([{ root: "/r", status: "D  d/a\0D  d/b\0?? d/a\0" }], "/r");
  assert.deepEqual([...gone.get("/r/d").keys()], ["b"]);
});

test("the panel can take the keyboard", async () => {
  assert.equal(JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/files/mod.json", import.meta.url), "utf8")).focusable, true);
  const root = repository("d/a", "d/e/b", "z"), ui = await start(root);
  const ringed = () => ui.items().filter((row) => row.$border_color === "accent").map((row) => row.$id.replace("file-", ""));
  const press = async (keystroke) => {
    ui.tree().$on_key_down({ keystroke }, cx);
    await settle();
    assert.deepEqual(ui.items().filter((row) => row.$aria_active_descendant).map((row) => row.$id.replace("file-", "")), ringed());
    assert.equal(app.revealed, ui.items().findIndex((row) => row.$border_color === "accent"), "the row is in view");
    return ringed()[0];
  };
  assert.equal(ui.tree().$tab_index, 0);
  assert.equal(ui.list().$track_scroll, ui.view.files.scroll);
  assert.deepEqual(ringed(), []);
  await ui.send("focus");
  assert.deepEqual(ringed(), ["project"], "the project of the terminal");
  assert.equal(await press("left"), "project");
  assert.deepEqual(ui.names(), [], "← folds the project");
  await press("right");
  assert.deepEqual(ui.names(), ["d", "z"]);
  assert.equal(await press("right"), "d");
  assert.equal(await press("right"), "d");
  assert.deepEqual(ui.names(), ["d", "d/e", "d/a", "z"], "→ unfolds");
  assert.equal(await press("right"), "d/e", "then goes in");
  assert.equal(await press("left"), "d", "← goes to the folder above");
  assert.equal(await press("left"), "d");
  assert.deepEqual(ui.names(), ["d", "z"], "then folds it");
  assert.equal(await press("left"), "project", "then goes to the project");
  await press("down");
  assert.equal(await press("enter"), "d");
  await press("down");
  await press("right");
  const moves = [];
  for (const key of ["down", "down", "right", "up", "end", "down", "home", "up", "pagedown", "pagedown", "pagedown", "pageup", "down", "pagedown", "home", "down", "pageup"]) moves.push(await press(key));
  assert.deepEqual(moves, ["d/e/b", "d/a", "d/a", "d/e/b", "z", "z", "project", "project", "d/e", "d/a", "z", "d/e/b", "d/a", "z", "project", "d", "project"]);
  app.stopped = 0;
  await press("end");
  assert.equal(app.stopped, 1, "the list does not scroll too");
  await press("cmd-t");
  assert.equal(app.stopped, 1, "Herdr gets the other keys");
  ui.tree().$on_key_down({ keystroke: "enter", is_held: true }, cx);
  await settle();
  assert.deepEqual(app.runs, []);
  await press("enter");
  await until(() => app.runs.length);
  assert.equal(app.runs[0][1].props.path, `${root}/z`);
  // The ring goes when the keyboard leaves, and at a click, which gives the keyboard back.
  app.keys = null;
  await untilDraw(ui.view);
  assert.deepEqual(ringed(), []);
  const tree = ui.tree();
  ui.view.focus.focus();
  tree.$on_key_up({ keystroke: "tab" }, cx);
  assert.deepEqual(ringed(), ["z"], "Tab returns to the row");
  app.runs = [];
  for (const button of ["left", "right"]) {
    app.runs = [];
    await ui.send("focus");
    ui.tree().$on_mouse_down[button]({}, cx);
    assert.deepEqual(ringed(), []);
    await until(() => app.runs.length, "the terminal regained focus");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "p1" }]], button);
  }
  // A folder that closes takes the keyboard from the rows in it.
  await ui.click("d/e/b");
  await ui.click("d");
  await ui.send("focus");
  assert.deepEqual(ringed(), ["d"]);
  await ui.click("d");
  focusFile(`${root}/d/a`);
  ui.draw();
  await ui.send("focus");
  assert.deepEqual(ringed(), ["d/a"], "the row of the shown file");
});

test("only the rows on screen are built", async () => {
  const root = repository(...Array.from({ length: 300 }, (_, i) => `d/f${i}`)), ui = await start(root);
  await ui.click("d");
  const { row } = ui.view;
  let built = 0;
  ui.view.row = function (...args) { built++; return row.apply(this, args); };
  app.screen = { "files-rows": { start: 100, end: 120 } };
  const [first] = ui.rows();
  assert.deepEqual([built, first.$id], [20, "file-d/f98"]);
});

test("a screen reader hears a tree with each row's path, state and level", async () => {
  const root = repository("d/a", "z");
  writeFileSync(join(root, "d/a"), "changed");
  const ui = await start(root);
  await ui.click("d");
  const about = (path) => { const row = ui.row(path); return [row.$role, row.$aria_level, row.$accessibility_label, row.$tooltip]; };
  assert.deepEqual(["d", "d/a", "z"].map(about), [
    ["tree_item", 2, "d · Contains modified files, open", "d · Contains modified files"], ["tree_item", 3, "d/a · Modified", "d/a · Modified"], ["tree_item", 2, "z", "z"],
  ]);
  await ui.click("d");
  assert.match(ui.row("d").$accessibility_label, /, closed$/);
});

test("ignored names are gray, also in a nested repository and beside links and submodules", async () => {
  const root = repository("d/a", "keep"), IGNORED = "#8C8C8C";
  writeFileSync(join(root, ".gitignore"), "*.log\nout\nnested\n");
  write(root, "x.log", "out/a", "d/y.log", "nested/a", "nested/b.log");
  git(join(root, "nested"), "init", "-q");
  writeFileSync(join(root, "nested/.gitignore"), "a\n");
  symlinkSync("d", join(root, "link"));
  const module = repository("m", "n.log");
  git(root, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", module, "sub");
  const ui = await start(root);
  assert.equal(ui.here().error, null);
  for (const path of ["d", "link", "nested", "out", "sub"]) await ui.click(path);
  const gray = () => ui.names().filter((name) => ui.look(name) === IGNORED);
  assert.deepEqual(gray(), ["d/y.log", "link/y.log", "nested", "out", "out/a", "x.log"]);
  assert.equal(ui.row("x.log").$tooltip, "x.log · Ignored by Git");
  writeFileSync(join(root, ".gitignore"), "");
  await ui.refresh();
  assert.deepEqual(gray(), []);
});

test("Git's letters reach names whose accents are stored in two parts", async () => {
  const folder = "re\u0301sume\u0301s", root = repository(`${folder}/e\u0301.md`, `${folder}/u\u0301.md`);
  writeFileSync(join(root, folder, "e\u0301.md"), "changed\n");
  rmSync(join(root, folder, "u\u0301.md"));
  const looks = (ui) => Object.fromEntries(ui.names().map((name) => [name.normalize("NFC"), ui.look(name)]));
  const above = await start(root);
  await above.click(folder);
  assert.deepEqual(looks(above), { "résumés": `${MODIFIED} M`, "résumés/é.md": `${MODIFIED} M`, "résumés/ú.md": `${DELETED} D gone` });
  assert.deepEqual(looks(await start(join(root, folder))), { "é.md": `${MODIFIED} M`, "ú.md": `${DELETED} D gone` });

  // Git refuses a full path whose root it spells in another way.
  const cafe = join(root, "cafe\u0301");
  write(cafe, "secre\u0301t.txt", ":p.log", "shown");
  git(cafe, "init", "-q");
  // Linux Git does not precompose names on disk. Match both spellings.
  writeFileSync(join(cafe, ".gitignore"), "secr\u00e9t.txt\nsecre\u0301t.txt\n*.log\n");
  const inside = looks(await start(cafe));
  assert.deepEqual([inside["secrét.txt"], inside[":p.log"], inside.shown], ["#8C8C8C", "#8C8C8C", `${ADDED} U`]);
});

test("the listing does not look inside the folders that macOS protects", async () => {
  const home = realpathSync(mkdtempSync(join(temp, "home-")));
  for (const name of ["Desktop", "Documents", "Downloads", "Projects"]) {
    write(home, `${name}/a`);
    git(join(home, name), "init", "-q");
  }
  const before = process.env.HOME;
  process.env.HOME = home;
  try {
    const ui = await start(home);
    assert.deepEqual(ui.here().entries.get("").filter((entry) => entry.repo).map((entry) => entry.name), ["Projects"]);
    assert.deepEqual(ui.names(), ["Desktop", "Documents", "Downloads", "Projects"]);
  } finally {
    process.env.HOME = before;
  }
});

test("the scan and its cache match the shipped changes mod", async () => {
  const root = repository("a");
  await start(root);
  const calls = app.calls.filter(([command]) => command === "git");
  assert.deepEqual(calls, [
    ["git", ["rev-parse", "--show-toplevel"], { cwd: root, on: null }],
    ["git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on: null }],
  ]);
  const cache = globalThis[Symbol.for("herdr.repoStatus.v2")];
  const scan = cache.get(`[null,${JSON.stringify(root)}]`);
  // The other panel's fresh scan needs no second one.
  scan.started = Date.now() + 1000;
  scan.status = { code: 0, stdout: " M a\0", stderr: "" };
  const second = open();
  await settle();
  assert.equal(app.calls.filter(([, args]) => args.includes("status")).length, 1);
  assert.equal(second.look("a"), `${MODIFIED} M`);
});

test("each git state colors its file and folders, closed or open", async () => {
  const root = repository("mod/x/a", "del/a", "del/keep", "gone/deep/a", "gone/b", "index/a", "both/a", "both/b", "clean/a", "conflict");
  write(root, "new/a", "add/a", "add/then-gone", "add/changed");
  git(root, "add", "add");
  writeFileSync(join(root, "add/changed"), "more");
  rmSync(join(root, "add/then-gone"));
  writeFileSync(join(root, "mod/x/a"), "changed");
  rmSync(join(root, "del/a"));
  rmSync(join(root, "gone"), { recursive: true });
  git(root, "rm", "-q", "--cached", "index/a");
  writeFileSync(join(root, "both/a"), "changed");
  git(root, "add", "both/a");
  rmSync(join(root, "both/a"));
  const ui = await start(root);
  assert.deepEqual(ui.names(), ["add", "both", "clean", "del", "gone", "index", "mod", "new", "conflict"]);
  assert.deepEqual(ui.names().map(ui.look), [`${MODIFIED} M`, TEXT, TEXT, TEXT, `${DELETED} D gone`, `${ADDED} U`, `${MODIFIED} M`, `${ADDED} U`, TEXT]);
  for (const path of ["add", "both", "del", "gone", "index", "mod", "new"]) await ui.click(path);
  assert.deepEqual(ui.names(), [
    "add", "add/a", "add/changed", "add/then-gone", "both", "both/a", "both/b", "clean", "del", "del/a", "del/keep",
    "gone", "gone/deep", "gone/b", "index", "index/a", "mod/x", "mod/x/a", "new", "new/a", "conflict",
  ]);
  const expected = {
    "add/a": `${ADDED} A`, "add/changed": `${MODIFIED} M`, "add/then-gone": `${DELETED} D gone`, "both/a": `${DELETED} D gone`, "both/b": TEXT,
    "del/a": `${DELETED} D gone`, "del/keep": TEXT, "gone/deep": `${DELETED} D gone`, "gone/b": `${DELETED} D gone`,
    "index/a": `${ADDED} U`, "mod/x": `${MODIFIED} M`, "mod/x/a": `${MODIFIED} M`, "new/a": `${ADDED} U`,
  };
  for (const [path, look] of Object.entries(expected)) assert.equal(ui.look(path), look, path);
  const deleted = ui.row("del/a");
  assert.deepEqual([deleted.$cursor_pointer, deleted.$tooltip], [undefined, "del/a · Deleted"]);
  assert.ok(ui.row("index/a").$cursor_pointer, "a file that left only the index still opens");
  await ui.click("del/a");
  await settle();
  assert.deepEqual([app.runs, app.notices], [[], []]);
  await ui.click("gone/deep");
  assert.equal(ui.look("gone/deep/a"), `${DELETED} D gone`);
});

test("a click opens the file with its machine and space", async () => {
  const root = repository("d/a.ts"), ui = await start(root);
  await ui.click("d");
  await ui.click("d/a.ts");
  await until(() => app.runs.length);
  assert.deepEqual(app.runs[0], ["tab.new", { mod: "workbench-editor", props: { path: `${root}/d/a.ts` }, name: "a.ts", space: "s1" }]);
  await ui.click("d");
  assert.deepEqual(ui.names(), ["d"]);
});

test("another machine gets every command, and its files open there", async () => {
  const root = repository("a"), ui = await start(root, "vps");
  assert.ok(app.calls.length > 2);
  await ui.click("a");
  await until(() => app.runs.length);
  assert.ok(app.calls.every(([, , options]) => options.on === "vps"));
  assert.deepEqual(app.runs[0][1].props, { path: `${root}/a`, on: "vps" });
  focusFile(`${root}/a`, "vps");
  assert.equal(ui.row("a").$bg, "selected");
  focusFile(`${root}/a`);
  assert.equal(ui.row("a").$bg, undefined, "the same path here is another file");
});

test("a focused file tab keeps the folder and its open folders", async () => {
  const root = repository("d/a", "sub/b"), ui = await start(root);
  await ui.click("d");
  focusFile(`${root}/d/a`);
  assert.deepEqual(ui.names(), ["d", "d/a", "sub"]);
  assert.equal(ui.here().path, root);
  assert.ok(!app.loads(), "the tree did not load again");
  // Commit and push in Git acts on the terminal that the panels follow.
  const [terminal] = app.panes, other = { pane: "p0", terminal: "a0", tab: "t1", cwd: "/other" };
  const same = () => { const { cwd } = location(); assert.equal(activeTerminal(app.spaces[0]).cwd, cwd); return cwd; };
  app.panes.unshift(other);
  assert.equal(same(), root, "not the first terminal");
  terminal.cwd = join(root, "sub");
  assert.equal(same(), join(root, "sub"), "a slow cd still counts");
  app.panes = app.panes.filter((p) => p !== terminal);
  assert.equal(same(), "/other", "a closed terminal does not");
  app.panes.unshift(terminal);
  // The Insights tab has no folder either.
  terminal.cwd = root;
  const [file] = app.panes.filter((p) => p.pane === "e1");
  focus(terminal);
  ui.draw();
  focus(Object.assign(file, { mod: "workbench-prompt-insights", name: null }));
  assert.equal(same(), root);
  assert.deepEqual(ui.names(), ["d", "d/a", "sub"]);
  terminal.cwd = join(root, "sub");
  focus(terminal);
  ui.draw();
  await settle();
  assert.deepEqual(ui.names(), ["b"], "the focused pane's folder comes first");
  terminal.cwd = root;
  ui.draw();
  await settle();
  assert.deepEqual(ui.names(), ["d", "d/a", "sub"], "its open folders return");
  // The Artifacts pane stands beside its own terminal, also when another tab had the last one.
  const page = { pane: "v1", tab: "t2", mod: "workbench-artifacts", name: "Webhooks", terminal: null, cwd: null };
  const [first, second] = ["p8", "p9"].map((pane) => ({ pane, terminal: `a${pane}`, tab: "t2", cwd: `/${pane}` }));
  app.panes.push(first, second, page);
  const { tabs } = app.spaces[0];
  for (const tab of tabs) tab.active = false;
  tabs.push({ id: "t2", name: "2", active: true });
  focus(page);
  assert.equal(same(), "/p8");
  focus(second);
  same();
  focus(page);
  assert.equal(same(), "/p9", "the last one of this tab");
});

test("without a remembered folder: the first terminal's, then the space's", async () => {
  const root = repository("a");
  reset(root);
  app.panes.unshift({ pane: "p0", terminal: "a0", tab: "t1", cwd: null }, { pane: "p2", terminal: "a2", tab: "t2", cwd: "/later-tab" });
  focusFile("/elsewhere/x");
  open();
  await settle();
  assert.equal(location().cwd, root);
  // After a restart Herdr no longer knows the last one: the nearest to the file.
  focusFile("/later-tab/x");
  assert.equal(location().cwd, "/later-tab");
  focusFile("/elsewhere/x");
  app.spaces[0] = { ...app.spaces[0], machine: "vps" };
  assert.deepEqual(location(), { cwd: root, on: "vps", space: "s1" });
  app.panes = app.panes.filter((p) => !p.terminal);
  assert.deepEqual(location(), { cwd: "/space-folder", on: "vps", space: "s1" });
  app.focused = { space: "s1", tab: "t1", pane: null, terminal: "mini/a9", cwd: "/there" };
  assert.deepEqual(location(), { cwd: "/there", on: "mini", space: "s1" });
});

test("the shown file is marked, also below links, and keeps its git color", async () => {
  const root = repository("real/a", "real/b", "z");
  symlinkSync("real", join(root, "linked"));
  symlinkSync("real/a", join(root, "to-a"));
  writeFileSync(join(root, "real/a"), "changed");
  const link = `${root}-link`;
  symlinkSync(root, link);
  const ui = await start(link);
  for (const path of ["linked", "real"]) await ui.click(path);
  const marked = () => ui.rows().filter((row) => row.$bg).map((row) => row.$id.slice(5));
  assert.deepEqual(marked(), []);
  const before = app.calls.length;
  focusFile(`${root}/real/a`);
  assert.deepEqual(marked(), ["linked/a", "real/a", "to-a"]);
  assert.deepEqual([ui.row("real/a").$bg, ui.look("real/a")], ["selected", `${MODIFIED} M`]);
  assert.equal(ui.look("linked/a"), `${MODIFIED} M`);
  focusFile(`${root}/z`);
  assert.deepEqual([marked(), ui.look("z")], [["z"], TEXT]);
  assert.equal(app.calls.length, before, "a mark needs no process");
  focus(app.panes[0]);
  assert.deepEqual(marked(), [], "a file whose tab is not shown");
  focusFile(null);
  assert.deepEqual(marked(), [], "a tab whose pane has no name yet");
  focus(app.panes[0]);
  assert.deepEqual(marked(), []);
});

test("a root above its repositories", async () => {
  const work = join(temp, "work");
  mkdirSync(join(work, "group"), { recursive: true });
  for (const name of ["one", "group/two"]) {
    const root = repository("a", "b");
    writeFileSync(join(root, "a"), "changed");
    rmSync(join(root, "b"));
    renameSync(root, join(work, name));
  }
  write(work, "plain");
  const ui = await start(work);
  assert.deepEqual(ui.names().map((n) => `${n} ${ui.look(n)}`), [`group ${TEXT}`, `one ${MODIFIED} M`, `plain ${TEXT}`]);
  await ui.click("one");
  assert.deepEqual([ui.look("one/a"), ui.look("one/b")], [`${MODIFIED} M`, `${DELETED} D gone`]);
  await ui.click("group");
  assert.equal(ui.look("group/two"), TEXT);
  ui.view.projects.tick(cx);
  await settle();
  assert.deepEqual([ui.look("group"), ui.look("group/two")], [`${MODIFIED} M`, `${MODIFIED} M`]);
  const statuses = () => app.calls.filter(([, args]) => args.includes("status")).length, before = statuses();
  await ui.refresh();
  assert.equal(statuses(), before, "a change above the repositories does not scan them again");
  writeFileSync(join(work, "group/two/b"), "b\n");
  git(join(work, "group/two"), "checkout", "-q", "a", "b");
  // The window is in the background while many files change.
  app.active = false;
  for (let i = 0; i < 3; i++) {
    const { change } = app;
    change(Array.from({ length: 1000 }, (_, n) => join(work, `group/two/a${n}`)));
    await until(() => app.change !== change, "the next folder watch started");
  }
  assert.deepEqual([...ui.here().context.changed], [join(work, "group/two")]);
  assert.equal(statuses(), before);
  app.active = true;
  ui.view.projects.tick(cx);
  await settle();
  assert.equal(statuses(), before + 1, "a change in one scans only that one");
  assert.deepEqual([ui.look("group"), ui.look("one")], [TEXT, `${MODIFIED} M`]);
});

test("a repository whose status fails says so, and the others keep their letters", async () => {
  const work = join(temp, "partly");
  mkdirSync(work);
  for (const name of ["api", "web", "zed"]) {
    const root = repository("a");
    writeFileSync(join(root, "a"), "changed");
    renameSync(root, join(work, name));
  }
  reset(work);
  const { exec } = app, broken = new Set([join(work, "api")]);
  app.exec = (command, args, options) => args.includes("status") && broken.has(options.cwd) ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad" }) : exec(command, args, options);
  const ui = open();
  await settle();
  const failure = () => ui.items().find((row) => row.$id.startsWith("failed-")).kids[0].kids[0];
  assert.deepEqual(["api", "web", "zed"].map(ui.look), [TEXT, `${MODIFIED} M`, `${MODIFIED} M`]);
  assert.match(ui.text(), /Git status failed in api\. Its changes do not show\./);
  assert.equal(failure(), "Git status failed in api", "short enough for the row");
  broken.add(join(work, "zed"));
  app.change([join(work, "zed/a")]);
  await ui.refresh();
  assert.match(ui.text(), /Git status failed in api and 1 more\. Their changes do not show\./);
  broken.clear();
  await ui.refresh();
  assert.doesNotMatch(ui.text(), /Git status failed/);
  broken.add(join(work, "api"));
  app.panes[0].cwd = app.focused.cwd = join(work, "api");
  ui.draw();
  await settle();
  assert.match(ui.text(), /Git status failed\. Changes do not show here\./);
});

test("many repositories: names first, then colors, a few scans at a time", async () => {
  const work = join(temp, "many");
  mkdirSync(join(work, "group"), { recursive: true });
  for (const name of ["r0", "r1", "r2", "r3", "r4", "r5", "group/late"]) {
    const root = repository("a");
    writeFileSync(join(root, "a"), "changed");
    renameSync(root, join(work, name));
  }
  reset(work);
  const gate = Promise.withResolvers(), { exec } = app;
  let running = 0, peak = 0;
  app.exec = async (command, args, options) => {
    if (!args.includes("status")) return exec(command, args, options);
    peak = Math.max(peak, ++running);
    await gate.promise;
    try { return await exec(command, args, options); } finally { running--; }
  };
  const ui = open();
  await until(() => running >= 4);
  assert.ok(app.redraws > 0);
  assert.deepEqual(ui.names().map(ui.look), Array(7).fill(TEXT), "the names do not wait for Git");
  ui.list().$on_item_click(ui.key("group"), cx); // opens while the first scans run
  await until(() => !ui.here().pending.size);
  app.change([join(work, "r0/a")]);
  gate.resolve();
  await settle();
  assert.equal(peak, 4);
  assert.deepEqual([ui.look("r0"), ui.look("r5"), ui.look("group/late")], [`${MODIFIED} M`, `${MODIFIED} M`, TEXT]);
  ui.view.projects.tick(cx);
  await settle();
  assert.equal(ui.look("group/late"), `${MODIFIED} M`, "the next tick colors it");
  const scanned = (name) => app.calls.filter(([, args, { cwd }]) => args.includes("status") && cwd === join(work, name)).length;
  assert.deepEqual([scanned("r0"), scanned("r1")], [2, 1], "a file changed there during the first scans");
  const before = app.calls.length;
  ui.view.projects.tick(cx);
  assert.equal(app.calls.length, before);
});

test("a long listing that is cut shows nothing there as deleted, until the folder itself is gone", async () => {
  const root = repository(...Array.from({ length: 505 }, (_, i) => `big/f${i}`), "big/sub/x", "big/zz/keep", "big/zz/lost", "big/zz.env");
  rmSync(join(root, "big/zz/lost"));
  write(root, ".gitignore");
  writeFileSync(join(root, ".gitignore"), "zz.env\n");
  git(root, "rm", "-q", "--cached", "big/zz.env");
  const ui = await start(root);
  await ui.click("big");
  assert.deepEqual(ui.names().filter((name) => name.startsWith("big/zz")), []);
  rmSync(join(root, "big"), { recursive: true });
  await ui.refresh();
  assert.equal(ui.look("big/sub"), `${DELETED} D gone`);
  assert.equal(ui.look("big/zz.env"), `${DELETED} D gone`);
});

test("odd names", async () => {
  const odd = ["two words", "it's \"quoted\"", "line\nbreak", "-n", "$(x) `y`", ".hidden", "..dots", "*", "é"];
  const root = repository(...odd.map((name) => `${name} d/${name}`));
  for (const name of odd) writeFileSync(join(root, `${name} d/${name}`), "changed");
  write(root, "-new\nfile");
  const ui = await start(root);
  assert.equal(ui.names().length, odd.length + 1);
  for (const name of odd) {
    assert.equal(ui.look(`${name} d`), `${MODIFIED} M`, name);
    await ui.click(`${name} d`);
    assert.equal(ui.look(`${name} d/${name}`), `${MODIFIED} M`, name);
  }
  assert.equal(ui.look("-new\nfile"), `${ADDED} U`);
  assert.equal(ui.row("-new\nfile").kids[1].kids[0], "-new file");
  rmSync(join(root, "line\nbreak d"), { recursive: true });
  await ui.refresh();
  assert.equal(ui.look("line\nbreak d/line\nbreak"), `${DELETED} D gone`);
});

test("messages and limits", async () => {
  const empty = join(temp, "empty"), big = join(temp, "big");
  mkdirSync(empty);
  write(big, ...Array.from({ length: 502 }, (_, i) => `f${i}`));
  reset(empty);
  let ui = open();
  assert.match(ui.text(), /Loading files…/);
  assert.doesNotMatch(ui.text(), /New file…/);
  await settle();
  assert.match(ui.text(), /New file…/);
  ui.view.filter.show(cx, "x");
  assert.match(ui.text(), /Nothing here has “x”/);
  assert.doesNotMatch(ui.text(), /New file…/);
  ui = await start(empty, "vps");
  assert.match(ui.text(), /No files/);
  assert.doesNotMatch(ui.text(), /New file…/);
  ui = await start(big);
  assert.equal(ui.names().length, 500);
  assert.match(ui.text(), /limited to 500 entries per folder/);
  ui = await start(join(temp, "nowhere"));
  assert.match(ui.text(), /Cannot list this folder/);
  const labels = () => ui.menu("", "lost").labels;
  assert.deepEqual(ui.menu("", "nowhere").labels, ["Copy path"], "New file would make the folder again");
  const lost = join(temp, "lost");
  mkdirSync(lost);
  ui = await start(lost);
  assert.ok(labels().includes("New file…"));
  rmSync(lost, { recursive: true });
  await ui.refresh();
  assert.deepEqual(labels(), ["Copy path"], "also after it had a list");
  reset(null);
  app.spaces = [];
  app.focused = null;
  ui = open();
  assert.match(ui.text(), /No projects yet/);
  assert.equal(readdirSync(empty).length, 0);
});

test("a folder that always changes refreshes 2 s after the last refresh ended", async () => {
  for (const nested of [false, true]) await onClock(app, cx, async (pass) => {
    const { runs } = await startOnClock(pass, nested);
    const looks = counted("layout");
    const from = Date.now();
    await keepChanging(app, "/w/one/a", 20000, pass);
    assert.equal(runs[0].start, from, "a lone edit does not wait");
    assert.ok(runs.length > 7);
    assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), `${nested}: ${pauses(runs)}`);
    assert.equal(looks(), runs.length, "one look at the layout for each refresh");
  });
});

test("a refresh redraws only for what it changes in the panel", async () => {
  for (const nested of [false, true]) await onClock(app, cx, async (pass) => {
    const { ui, runs } = await startOnClock(pass, nested);
    ui.draw();
    app.redraws = 0;
    await pass(60000);
    assert.equal(runs.length, 0, "a healthy watch needs no polls");
    assert.equal(app.redraws, 0, "idle polls");
  });
  const root = repository("a", "b", "d/a", "d/b", ".gitignore"), ui = await start(root);
  symlinkSync("a", join(root, "to"));
  await ui.click("d");
  const redraws = async (change) => {
    ui.draw();
    app.redraws = 0;
    change();
    await ui.refresh();
    return app.redraws;
  };
  await redraws(() => {});
  const steps = {
    "a letter": () => writeFileSync(join(root, "d/a"), "changed"),
    "an ignored name": () => writeFileSync(join(root, ".git/info/exclude"), "new\nto*\na\n?c\n"),
    "a name": () => write(root, "new"),
    "the target of a link": () => { rmSync(join(root, "to")); symlinkSync("b", join(root, "to")); },
    "the name of a link": () => renameSync(join(root, "to"), join(root, "to2")),
    "a file that left the index": () => git(root, "rm", "-q", "--cached", "a"),
    "and then the disk": () => rmSync(join(root, "a")),
    "an ignored file": () => write(root, "!c"),
    "a folder in its place": () => { rmSync(join(root, "!c")); mkdirSync(join(root, "!c")); },
    "another place": () => renameSync(join(root, "new"), join(root, "0new")),
    "a deleted file": () => rmSync(join(root, "b")),
    "a deleted folder": () => rmSync(join(root, "d"), { recursive: true }),
  };
  for (const [name, change] of Object.entries(steps)) {
    assert.equal(await redraws(change), 1, name);
    assert.equal(await redraws(() => {}), 0, `idle after ${name}`);
  }
  // The rows of an open folder that is gone come from Git.
  assert.deepEqual([ui.look("d/a"), ui.look("d")], [`${DELETED} D gone`, `${DELETED} D gone`]);
  const moved = `${root}-moved`;
  assert.equal(await redraws(() => renameSync(root, moved)), 1, "an error");
  assert.match(ui.text(), /Cannot list this folder/);
  assert.equal(await redraws(() => {}), 0, "the same error");
  assert.equal(await redraws(() => renameSync(moved, root)), 1, "its end");
  assert.doesNotMatch(ui.text(), /Cannot list this folder/);
});

test("a folder that takes the place of a file with its name redraws", async () => {
  const root = join(temp, "kind");
  mkdirSync(root);
  write(root, "x");
  const ui = await start(root);
  ui.draw();
  app.redraws = 0;
  rmSync(join(root, "x"));
  mkdirSync(join(root, "x"));
  await ui.refresh();
  assert.equal(app.redraws, 1);
});

test("the end of a load that was drawn midway redraws", () => onClock(app, cx, async (pass) => {
  const { ui } = await startOnClock(pass, false);
  const { exec } = app, LIMIT = /limited to 500 entries/;
  const drawnMidway = async (during, after) => {
    ui.draw();
    app.redraws = 0;
    app.change(["/w/a"]);
    await pass(25);
    assert.equal(app.redraws, 0);
    cx.notify(); // a draw for another reason
    assert.match(ui.text(), during);
    await pass(5000);
    assert.equal(app.redraws, 2);
    assert.match(ui.text(), after);
  };
  let names = [];
  app.exec = async (command, args, options) => {
    const result = await exec(command, args, options);
    return args[3] === "/w" ? { ...result, stdout: `/w\n\0${names.map((name) => `f\0${name}\0`).join("")}` } : result;
  };
  app.change(["/w"]);
  await pass(15000);
  assert.match(ui.text(), /New file…/);
  names = Array.from({ length: 501 }, (_, i) => `f${i}`);
  app.change(["/w"]);
  await pass(15000);
  assert.match(ui.text(), LIMIT);
  await drawnMidway(/^(?!.*limited to 500)/, LIMIT);
}));

test("a slow scan makes the pause longer, up to a minute", async () => {
  for (const [status, pause] of [[1000, 5000], [15000, 60000]]) await onClock(app, cx, async (pass) => {
    const { runs } = await startOnClock(pass, false);
    app.took.status = status;
    await keepChanging(app, "/w/a", 3 * (status + pause), pass);
    assert.ok(runs.length > 2);
    assert.ok(pauses(runs).every((ms) => ms >= pause - 100 && ms <= pause + 100), String(pauses(runs)));
  });
});

test("a visit and an opened folder with repositories do not wait", () => onClock(app, cx, async (pass) => {
  const { ui, runs } = await startOnClock(pass, true);
  const justRefreshed = async () => {
    await pass(5000);
    app.change(["/w/dir"]);
    await pass(500);
    assert.ok(Date.now() - runs.at(-1).end < 500);
    return runs.length;
  };
  let before = await justRefreshed();
  const { exec } = app;
  app.exec = async (command, args, options) => args[3] === "/w/dir" ? { code: 0, stdout: "/w/dir\n\0r\0three\0", stderr: "" } : exec(command, args, options);
  ui.list().$on_item_click(ui.key("dir"), cx);
  await pass(1000);
  assert.equal(runs.length, before + 1, "the opened folder");
  assert.ok(app.calls.some(([kind, cwd]) => kind === "status" && cwd === "/w/dir/three"));
  before = await justRefreshed();
  app.panes[0].cwd = app.focused.cwd = "/other";
  ui.draw();
  assert.deepEqual([ui.here().path, ui.here().loading, runs.length], ["/other", true, before], "the visit");
}));

test("a hidden panel waits, and the timer refreshes it when it shows", async () => {
  for (const hidden of [panel(true, "files"), panel(false, "changes")]) await onClock(app, cx, async (pass) => {
    const { runs } = await startOnClock(pass, false);
    const looks = counted("layout");
    app.layout = panel(false, "files");
    await pass(3000);
    assert.deepEqual([runs.length, looks()], [0, 0], "nothing is due");
    app.layout = hidden;
    await keepChanging(app, "/w/a", 30000, pass);
    app.active = false;
    await pass(500);
    app.active = true;
    await pass(1500);
    assert.equal(runs.length, 0);
    assert.ok(looks() > 10 && looks() <= 17, `${looks()} looks in 32 s`);
    app.layout = panel(false, "files");
    await pass(2500);
    assert.equal(runs.length, 1, "without a render or a change");
    // One change while hidden is enough, also before the next poll.
    app.layout = hidden;
    await pass(2500);
    app.change(["/w/a"]);
    await pass(100);
    app.layout = panel(false, "files");
    await pass(2500);
    assert.equal(runs.length, 2);
  });
});

test("a change counts while a hidden panel's terminal is in another folder", () => onClock(app, cx, async (pass) => {
  const { runs } = await startOnClock(pass, false);
  app.layout = panel(true, "files");
  app.panes[0].cwd = app.focused.cwd = "/other";
  app.change(["/w/a"]);
  await pass(500);
  app.panes[0].cwd = app.focused.cwd = "/w";
  assert.equal(runs.length, 0);
  app.layout = panel(false, "files");
  await pass(2100);
  assert.equal(runs.length, 1);
}));

test("a refresh that an inactive window stops keeps its changed repositories", () => onClock(app, cx, async (pass) => {
  const { ui, runs } = await startOnClock(pass, true);
  const scans = () => app.calls.filter(([kind]) => kind === "status").map(([, cwd]) => cwd);
  await pass(1000);
  app.calls = [];
  app.change(["/w/one/a"]);
  await pass(50);
  app.active = false;
  await pass(1000);
  assert.deepEqual([runs.length, ui.here().loading, scans()], [1, false, []], "stopped before the scan");
  app.active = true;
  await pass(1000);
  assert.deepEqual([runs.length, scans()], [2, ["/w/one"]]);
  await pass(1500);
  app.change(["/w/a"]);
  await pass(1000);
  assert.deepEqual([runs.length, scans()], [3, ["/w/one"]], "a finished refresh keeps none");
}));
