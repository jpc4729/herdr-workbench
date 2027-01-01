#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { all, fakeHerdr, find, realExec, text, until, untilDraw } from "../../support/herdr.mjs";
import { scratch } from "../../support/scratch.mjs";

// Find files, tabs and text in a real repository, through a fake Herdr.

const app = {};
fakeHerdr(app, {
  props: () => ({ overlay: "o1", ...app.props }),
  run: (...args) => { app.log.push(args); }, closeOverlay: (id) => { app.log.push(["close", id]); },
});
const { listFiles, rootOf, savedList } = await import("../../../../herdr-app/mods/find/data/ripgrep.js");
const { default: Finder } = await import("../../../../herdr-app/mods/find/main.js");

// A real repository. rg is not on each computer: without it, only the text of the error is tested.
const repo = join(scratch, "me/repo"), rg = (() => { try { execFileSync("rg", ["--version"]); return true; } catch { return false; } })();
mkdirSync(join(repo, "src/deep"), { recursive: true });
execFileSync("git", ["init", "-q", repo]);
writeFileSync(join(repo, ".gitignore"), "skip.js\n");
writeFileSync(join(repo, "skip.js"), "needle\n");
writeFileSync(join(repo, ".hidden.js"), "");
writeFileSync(join(repo, "src/main.js"), "one\n  é the Needle $(x) 'q'\n");
writeFileSync(join(repo, "src/deep/tabs.js"), "needle\nneedle\n");
app.home = scratch;
const real = realExec(app);
app.exec = async (command, args, options) => {
  app.execs.push([command, ...args]);
  if (app.limit && args[1]?.includes("rg --files")) args = [...args.slice(0, -1), String(app.limit)];
  if (app.noRg && args[2] === "find") return { code: 127, stdout: "", stderr: "" };
  return real(command, args, options);
};

const cx = {
  notify() {}, stop_propagation() {}, spawn(fn) { app.work.push(Promise.resolve(fn(cx)).catch((e) => { app.crash = e; })); },
  timer: { after(_ms, fn) { app.work.push(new Promise(setImmediate).then(() => fn(cx))); } },
};
async function settle() {
  while (app.work.length) await app.work.shift();
  if (app.crash) throw app.crash;
}
const none = { control: false, platform: false, alt: false, shift: false };

async function open(query = "", { cwd = join(repo, "src"), props = {}, wait = true, spaces, panes } = {}) {
  const claude = { key: "claude", name: "Claude Code", icon: "claude.svg", agent: true };
  Object.assign(app, {
    log: [], work: [], execs: [], props, crash: null,
    spaces: spaces ?? [
      { id: "s1", name: "repo", active: true, machine: null, tabs: [{ id: "a", name: "Claude Code", active: true, named: false, status: "working" }] },
      { id: "s2", name: "docs", active: false, machine: null, tabs: [{ id: "b", name: "Notes main", active: false, named: true, status: null }] },
    ],
    panes: panes ?? [
      { pane: "p1", tab: "a", terminal: "t1", focused: true, cwd, program: claude, title: "✳ Fix the login page" },
      { pane: "p2", tab: "b", terminal: "t2", cwd, program: { key: "zsh", name: "zsh", icon: "zsh.svg" }, title: "" },
    ],
  });
  const finder = new Finder();
  finder.init(null, cx);
  if (query) finder.input.type(query, cx);
  if (wait) await settle();
  const view = () => {
    const root = finder.render(), els = all(root);
    const note = els.find((el) => ["status", "alert"].includes(el.$role));
    return { root, rows: els.filter((el) => el.$role === "list_box_option"), note: note && (note.$accessibility_label ?? text(note)), list: els.find((el) => el.$on_item_click) };
  };
  return { finder, view, said: () => view().rows.map((row) => row.$accessibility_label), key: (key, modifiers = {}) => view().root.$on_key_down({ key, modifiers: { ...none, ...modifiers } }, cx) };
}
const opened = () => { const [close, [command]] = app.log.splice(0); assert.deepEqual(close, ["close", "o1"]); return JSON.parse(command.replace("workbench-tabs.open:", "")); };

const shell = (id, index, cwd, more = {}) => ({ tab: { id, index, name: "zsh", active: false, named: false, status: null, ...more }, pane: { pane: `p-${id}`, tab: id, terminal: `t-${id}`, cwd, program: { key: "zsh", name: "zsh", icon: "zsh.svg" }, title: "" } });
const editor = (id, index, path, more = {}) => ({ tab: { id, index, name: path.split("/").at(-1), active: false, named: true, status: null, ...more }, pane: { pane: `p-${id}`, tab: id, mod: "workbench-editor", name: `${path.split("/").at(-1)} · ${path}` } });
/** One space with these tabs. */
const inSpace = (...list) => ({ spaces: [{ id: "s", name: "shop", active: true, machine: null, tabs: list.map(({ tab }) => tab) }], panes: list.map(({ pane }) => pane) });

test("the end of the list shows by itself", async () => {
  const { finder, view } = await open("nowhere", { wait: false });
  assert.match(view().note, /Loading files…/);
  await untilDraw(finder); // the last list of this folder comes first
  view();
  await settle();
  assert.doesNotMatch(view().note, /Loading files…/);
});

test("with no words it lists the open tabs of all spaces, the last used first and the shown one last", async () => {
  const { said } = await open();
  assert.deepEqual(said(), ["Tab Notes main, docs · zsh · ~/me/repo/src", "Tab Fix the login page, repo · Claude Code · ~/me/repo/src"]);
  const tabs = inSpace(shell("a", 1, "/a"), shell("b", 2, "/b"), shell("c", 3, "/c", { active: true }), shell("d", 4, "/d"));
  const { view } = await open("", { ...tabs, props: { recent: ["c", "d", "b"] } });
  assert.deepEqual(view().rows.map((row) => row.$id), ["tab-d", "tab-b", "tab-a", "tab-c"]);
  assert.equal(view().rows[0].$aria_selected, true);
});

test("terminals with one name show their folder, and those in one folder their tab", async () => {
  const { said } = await open("", { ...inSpace(shell("a", 1, join(repo, "src")), shell("b", 2, repo), shell("c", 3, repo)) });
  assert.deepEqual(said(), ["Tab zsh, shop · ~/me/repo/src", "Tab zsh, shop · ~/me/repo · tab 2", "Tab zsh, shop · ~/me/repo · tab 3"]);
});

test("an agent is found by its live title, and Enter goes to its tab", async () => {
  const { said, finder } = await open("login");
  assert.equal(said()[0], "Tab Fix the login page, repo · Claude Code · ~/me/repo/src");
  finder.input.emit("submit", cx);
  assert.deepEqual(app.log, [["close", "o1"], ["tab.select", { id: "a" }]]);
});

test("a file of all spaces in another space comes to this one", async () => {
  const far = editor("z", 1, "/else/plan.md"), here = inSpace(shell("c", 1, repo, { active: true }));
  app.shared = { ...app.shared, "workbench-editor.global": { [far.pane.name]: "plan.md" } };
  const { finder } = await open("plan", { spaces: [...here.spaces, { id: "s2", name: "api", active: false, machine: null, tabs: [far.tab] }], panes: [...here.panes, far.pane] });
  finder.input.emit("submit", cx);
  assert.deepEqual(app.log, [["close", "o1"], [`workbench-tabs.bring:all-spaces:${far.pane.name}`]]);
  delete app.shared["workbench-editor.global"];
});

describe("with rg", { skip: !rg && "rg is not installed" }, () => {
  test("files of the whole repository, without what Git ignores", async () => {
    const { said } = await open("js");
    assert.deepEqual(said().toSorted(), ["File .hidden.js", "File src/deep/tabs.js", "File src/main.js"]);
  });

  test("Enter opens a preview at the line, and ⌘Enter opens it beside", async () => {
    const { finder } = await open("src/main:2:3");
    finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path: join(repo, "src/main.js"), on: null, line: 2, column: 3, preview: true });
    const again = await open("src/main");
    again.key("enter", { platform: true });
    again.finder.input.emit("submit", cx);
    assert.equal(app.log.length, 2, "one key opens it once");
    assert.deepEqual(opened(), { path: join(repo, "src/main.js"), on: null, beside: true });
    const click = await open("tabs.js");
    click.view().list.$on_item_click("file-src/deep/tabs.js", cx);
    assert.equal(opened().path, join(repo, "src/deep/tabs.js"));
  });

  test("a file that is open is one row, with the folder as a file has it", async () => {
    const path = join(repo, "src/deep/tabs.js"), tabs = inSpace(editor("a", 1, path), editor("b", 2, "/elsewhere/tabs.js"), shell("c", 3, repo, { active: true }));
    const { said, finder, view } = await open("tabs.js", tabs);
    assert.deepEqual(said(), ["Tab tabs.js, shop · src/deep", "Tab tabs.js, shop · /elsewhere"]);
    assert.match(text(view().rows[0]), /open$/);
    finder.input.emit("submit", cx);
    assert.deepEqual(app.log, [["close", "o1"], ["tab.select", { id: "a" }]]);
    const line = await open("tabs.js:2", tabs);
    line.finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path, on: null, line: 2, preview: true }, "a line of an open file");
    const word = await open("needle", tabs);
    assert.deepEqual(word.said(), [], "only the names count");
  });

  test("Enter on the first row is never for the tab in front, but a line of its file is", async () => {
    const tabs = inSpace(editor("a", 1, join(repo, "src/main.js"), { active: true }), shell("b", 2, repo));
    writeFileSync(join(repo, "src/domain.js"), "");
    assert.deepEqual((await open("main.js", tabs)).said(), ["File src/domain.js", "Tab main.js, shop · src"]);
    assert.deepEqual((await open("main.js:2", tabs)).said(), ["Tab main.js, shop · src", "File src/domain.js"]);
    rmSync(join(repo, "src/domain.js"));
  });

  test("the next start shows the last list at once", async () => {
    const { said } = await open("tabs.js", { wait: false });
    await until(() => said().length);
    assert.deepEqual(said(), ["File src/deep/tabs.js"]);
    await settle();
  });

  test("only the last four folders keep their list", async () => {
    await open();
    const places = ["", "src", "src/deep", ".git", ".git/refs"].map((folder) => ({ root: join(repo, folder), on: null }));
    for (const place of places) await listFiles(place);
    assert.deepEqual(places.map((place) => Boolean(savedList(place))), [false, true, true, true, true]);
    await listFiles(places[1]);
    await listFiles(places[0]);
    assert.deepEqual(places.map((place) => Boolean(savedList(place))), [true, true, false, true, true], "a new look at a folder keeps it longer");
  });

  test("% finds plain text, as typed, and opens the letter", async () => {
    const { finder, said, view } = await open("% $(x) 'q'");
    assert.deepEqual(said(), ["src/main.js, line 2: é the Needle $(x) 'q'"]);
    finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path: join(repo, "src/main.js"), on: null, line: 2, column: 16, preview: true });
    finder.input.type("%needle", cx);
    await settle();
    assert.equal(said().length, 3, "small letters find each case");
    const hit = all(view().rows[0]).filter((el) => el.$text_color === "accent").map((el) => el.kids[0]);
    assert.deepEqual(hit.map((s) => s.toLowerCase()), [], "the chosen row has no accent");
    const marks = (row) => all(row).filter((el) => el.$font_semibold || el.$underline).map((el) => el.kids[0].toLowerCase());
    assert.deepEqual(view().rows.map(marks), [["needle"], ["needle"], ["needle"]]);
    assert.deepEqual(all(view().rows[1]).filter((el) => el.$text_color === "accent").map((el) => el.kids[0].toLowerCase()), ["needle"]);
    assert.match(text(view().rows.find((row) => /tabs\.js, line 1/.test(row.$accessibility_label))), /^tabs\.js src\/deep 1/, "the first line of a file has its folder");
    finder.input.type("%Needle", cx);
    await settle();
    assert.equal(said().length, 1);
    finder.input.type("%-e nothing-here", cx);
    await settle();
    assert.equal(view().note, "Nothing here has “-e nothing-here”.");
  });

  test("an old search does not replace a newer one", async () => {
    const { finder } = await open();
    finder.input.type("%one", cx);
    finder.input.type("%needle", cx);
    await settle();
    assert.equal(finder.results.text.words, "needle");
    assert.equal(app.execs.filter((e) => e.at(-1) === "one").length, 0);
  });

  test("Enter before a new text search ends opens its first hit, not one of the old text", async () => {
    const { finder, said } = await open("%needle");
    finder.input.type("%one", cx);
    assert.equal(said().length, 3, "the old hits stay until the new ones come");
    finder.input.emit("submit", cx);
    assert.deepEqual(app.log, []);
    await settle();
    assert.deepEqual(opened(), { path: join(repo, "src/main.js"), on: null, line: 1, column: 1, preview: true });
    const picked = await open("%needle");
    picked.finder.input.type("%one", cx);
    picked.key("down");
    const [, row] = picked.view().rows;
    picked.finder.input.emit("submit", cx);
    assert.match(row.$accessibility_label, new RegExp(`line ${opened().line}:`), "a row that the user went to opens at once");
    await settle();
    const changed = await open("%needle");
    changed.finder.input.type("%one", cx);
    changed.finder.input.emit("submit", cx);
    changed.finder.input.type("%Needle", cx);
    await settle();
    assert.deepEqual(app.log, [], "more typing takes the Enter back");
  });

  test("a move during a text search keeps its row and takes the Enter back", async () => {
    const at = (view) => view().rows.findIndex((row) => row.$aria_selected);
    const { finder, view, key } = await open("%needle");
    finder.input.type("%needl", cx);
    key("down");
    key("down");
    await settle();
    assert.equal(at(view), 2);
    finder.input.type("%needle", cx);
    finder.input.emit("submit", cx);
    key("down");
    await settle();
    assert.deepEqual([app.log, at(view)], [[], 1]);
    finder.input.type("%Needle", cx);
    key("down");
    await settle();
    assert.deepEqual([view().rows.length, at(view)], [1, 0], "the row is gone");
  });

  test("it says that a file has more lines than show", async () => {
    writeFileSync(join(repo, "many.txt"), "plenty\n".repeat(150));
    const { finder, view } = await open("%plenty");
    assert.deepEqual([finder.results.text.found.length, finder.results.text.more], [100, true]);
    assert.match(view().note, /100 lines of a file/);
    rmSync(join(repo, "many.txt"));
  });

  test("a match after the end of a long line's text opens near its column", async () => {
    writeFileSync(join(repo, "long.txt"), `${"x".repeat(600)}zebra\n`);
    const { finder, said } = await open("%zebra");
    assert.equal(said().length, 1);
    finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path: join(repo, "long.txt"), on: null, line: 1, column: 601, preview: true });
    rmSync(join(repo, "long.txt"));
  });

  test("a list that was cut says so, also when a name is not in it", async () => {
    for (const limit of [30, "src/deep/tabs.js".length + 1]) {
      app.limit = limit;
      const { finder, view } = await open("zzz");
      assert.equal(view().note, `Nothing here has “zzz”. This folder has too many files. The list has only ${finder.results.files.length} of them. Start with % to look in the text of files.`);
    }
    app.limit = 0;
    assert.equal((await open("zzz")).view().note, "Nothing here has “zzz”. Start with % to look in the text of files.");
  });

  test("the arrows go round, and the row stays in view", async () => {
    const { key, view } = await open("%needle");
    const at = () => view().rows.findIndex((row) => row.$aria_selected);
    assert.equal(at(), 0);
    key("up");
    assert.deepEqual([at(), app.revealed], [2, 2]);
    key("down");
    assert.equal(at(), 0);
    key("pagedown");
    assert.equal(at(), 2);
    key("escape");
    assert.deepEqual(app.log, [["close", "o1"]]);
  });
});

test("the same words do not search a large folder again", async () => {
  const { finder, view, key } = await open("mai");
  let looks = 0;
  const list = (...names) => ({ names: { length: names.length, *[Symbol.iterator]() { looks++; yield* names; } }, cut: false });
  finder.results.setFiles(list("a/main.js", "b/main.js"));
  for (const press of ["down", "up", "down"]) { view(); key(press); }
  assert.equal(looks, 1);
  app.spaces[1].tabs[0].name = "Other main";
  assert.ok(view().rows.some((row) => row.$accessibility_label.startsWith("Tab Other main")), "a tab with a new name shows");
  assert.equal(looks, 1);
  finder.input.type("main.", cx);
  view();
  assert.equal(looks, 2);
  for (const line of [":", ":1", ":12", ":12:5"]) finder.input.type(`main.${line}`, cx);
  assert.deepEqual([looks, finder.results.query.line, finder.results.query.column], [2, 12, 5], "nor does a line number");
  finder.results.setFiles(list("c/main.js"));
  finder.searched(cx);
  assert.ok(view().rows.some((row) => row.$accessibility_label === "File c/main.js"), "a new list shows");
});

test("an error of the text search does not stay with the names", async () => {
  const { exec } = app, { finder, view } = await open("%needle");
  app.exec = (command, args, options) => args.at(-1) === "broken" ? Promise.resolve({ code: 1, stdout: "", stderr: "no pipe" }) : exec(command, args, options);
  finder.input.type("%broken", cx);
  await settle();
  assert.equal(view().note, "Cannot search the files. no pipe.");
  app.exec = exec;
  finder.input.type("zzz", cx);
  await settle();
  assert.doesNotMatch(view().note, /pipe/);
});

test("the × empties the field and the keyboard stays there", async () => {
  const { view, finder } = await open("zzz");
  find(view().root, "find-field-clear").$on_click({}, cx);
  assert.deepEqual([finder.input.value(), finder.typing], ["", true]);
  assert.equal(view().rows.length, 2);
  assert.equal(find(view().root, "find-field-clear"), undefined);
});

test("a folder that is gone is not a missing rg", async () => {
  const gone = join(scratch, "me/gone"), { view, finder } = await open("zzz", { cwd: gone });
  assert.match(text((await open("", { cwd: gone })).view().root), /This folder does not open/, "also below the tabs, before the first letter");
  assert.match(view().note, /This folder does not open/);
  finder.input.type("%zzz", cx);
  await settle();
  assert.match(view().note, /This folder does not open/);
});

test("without rg it says what to install", async () => {
  app.noRg = true;
  const { view } = await open("zzz");
  assert.match(view().note, /ripgrep/);
  app.noRg = false;
});

test("the home folder and those above it are not searched", async () => {
  assert.equal(await rootOf(scratch, null), null);
  assert.equal(await rootOf("/", null), null);
  const { view } = await open("zzz", { cwd: scratch });
  assert.match(view().note, /project folder/);
  assert.equal(app.execs.some((e) => e.includes("find")), false);
});
