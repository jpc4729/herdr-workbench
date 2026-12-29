#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { FAKE_INPUT } from "./support/fake-input.mjs";
import { scratch } from "./support/scratch.mjs";

// Find files, tabs and text in a real repository, through a fake Herdr.

const app = globalThis.findApp = {};
const host = `
  const app = globalThis.findApp;
  export class View {}
  const element = (tag, src) => {
    const node = { tag, src, kids: [] }, self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element("div"), svg = (src) => element("svg", src), image = (src) => element("image", src), h_flex = div, v_flex = div;
  export const Scrollbar = { vertical: div }, v_virtual_list = (id, count, height, key, render) => {
    const rows = render({ start: 0, end: count }), keys = Array.from({ length: count }, (_, i) => key(i));
    const all = (node) => [node, ...(node.kids ?? []).filter((kid) => kid?.kids).flatMap(all)];
    if (new Set(keys).size !== count || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
    return div().id(id).children(rows);
  };
  export const VirtualListScrollHandle = { new: () => ({ viewport_size: () => ({ width: 600, height: 120 }), scroll_to_item(at) { app.revealed = at; } }) };
  ${FAKE_INPUT}
  export const theme = () => ({ accent: "#hit", selected: "#sel" }), settings = () => ({ dark: true }), checking = () => false, home = () => app.home, window = () => ({ platform: app.platform ?? "macos" });
  export const props = () => ({ overlay: "o1", ...app.props });
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => null;
  export const run = (...args) => { app.log.push(args); }, closeOverlay = (id) => { app.log.push(["close", id]); };
  export const exec = (...args) => app.exec(...args);
  export const setShared = () => {}, shared = () => null, notify = () => {}, nextCommand = () => new Promise(() => {}), pickFiles = async () => null;
`;
globalThis.window = { viewport_size: () => ({ width: 1000, height: 800 }) };
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { best, fit, foundLines, parse, placeIn } = await import("../../herdr-app/mods/repo-find/model.js");
const { rootOf } = await import("../../herdr-app/mods/repo-find/ripgrep.js");
const { default: Finder } = await import("../../herdr-app/mods/repo-find/main.js");

let cases = 0;
async function test(name, fn) {
  try {
    await fn();
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
  cases++;
  if (process.env.VERBOSE) console.log(`  ${name}`);
}

const top = (words, ...paths) => best(paths, words, (path) => path, 10).map(({ item }) => item);

await test("the query has a name, a line and a column, or a text after %", () => {
  assert.deepEqual(parse("main.js"), { mode: "go", words: "main.js" });
  assert.deepEqual(parse("main.js:12"), { mode: "go", words: "main.js", line: 12 });
  assert.deepEqual(parse("main.js:12:5"), { mode: "go", words: "main.js", line: 12, column: 5 });
  assert.deepEqual(parse("main.js:"), { mode: "go", words: "main.js" }, "the person still types the line");
  assert.deepEqual(parse("% a:12"), { mode: "text", words: "a:12" });
});

await test("a match in the name goes before one in the folders", () => {
  assert.deepEqual(top("tabs", "tabs/deep/other.js", "src/tabs.js"), ["src/tabs.js", "tabs/deep/other.js"]);
  assert.deepEqual(top("main", "src/domain.js", "src/main.js"), ["src/main.js", "src/domain.js"]);
  assert.deepEqual(top("rtm", "src/other.js", "repo-tabs/main.js"), ["repo-tabs/main.js"]);
  assert.deepEqual(top("tabs main", "repo-find/main.js", "repo-tabs/main.js"), ["repo-tabs/main.js"], "each word must fit");
  assert.deepEqual(top("tabs/main", "repo-tabs/main.js", "main/tabs.js"), ["repo-tabs/main.js"]);
  assert.deepEqual(top("zzz", "a.js"), []);
  assert.deepEqual(fit("main", "src/main.js").hits, [4, 5, 6, 7]);
  assert.deepEqual(fit("fb", "src/FooBar.js").hits, [4, 7]);
});

await test("rg's lines keep a colon in the name and in the text", () => {
  assert.deepEqual(foundLines("./a:1.js\u00003:7:x: y\r\n./b.js\u00001:1:z\n./b.js\u000012"), [
    { path: "a:1.js", line: 3, column: 7, text: "x: y" }, { path: "b.js", line: 1, column: 1, text: "z" },
  ]);
  assert.deepEqual(foundLines("./a\nb.js\u00001:1:z\n"), [], "the end of a name is another file");
  assert.equal(placeIn("The needle", "Needle"), -1);
  assert.equal(placeIn("The Needle", "needle"), 4);
});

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
app.exec = (command, args, { cwd } = {}) => new Promise((resolve, reject) => {
  app.execs.push([command, ...args]);
  if (app.limit && args[1]?.includes("rg --files")) args = [...args.slice(0, -1), String(app.limit)];
  if (app.noRg && args[2] === "find") return resolve({ code: 127, stdout: "", stderr: "" });
  execFile(command, args, { cwd, maxBuffer: 8 << 20 }, (error, stdout, stderr) => {
    if (error && typeof error.code !== "number") reject(error);
    else resolve({ code: error?.code ?? 0, stdout, stderr });
  });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cx = {
  notify() {}, stop_propagation() {}, spawn(fn) { app.work.push(Promise.resolve(fn(cx)).catch((e) => { app.crash = e; })); },
  timer: { after(_ms, fn) { app.work.push(sleep(1).then(() => fn(cx))); } },
};
async function settle() {
  while (app.work.length) await app.work.shift();
  if (app.crash) throw app.crash;
}
const none = { control: false, platform: false, alt: false, shift: false };
const all = (el) => [el, ...(el.kids ?? []).filter((kid) => kid?.kids).flatMap(all)];
const words = (el) => typeof el === "string" ? el : (el.kids ?? []).map(words).join(el.kids?.every((kid) => typeof kid === "string" || kid.kids?.length === 1) ? "" : " ");

async function open(query = "", { cwd = join(repo, "src"), props = {}, wait = true } = {}) {
  const claude = { key: "claude", name: "Claude Code", icon: "claude.svg", agent: true };
  Object.assign(app, {
    log: [], work: [], execs: [], props, crash: null,
    spaces: [
      { id: "s1", name: "repo", active: true, machine: null, tabs: [{ id: "a", name: "Claude Code", active: true, named: false, status: "working" }] },
      { id: "s2", name: "docs", active: false, machine: null, tabs: [{ id: "b", name: "Notes main", active: false, named: true, status: null }] },
    ],
    panes: [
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
    return { root, rows: els.filter((el) => el.$role === "list_box_option"), note: els.find((el) => el.$role === "status").kids[0], list: els.find((el) => el.$on_item_click) };
  };
  return { finder, view, said: () => view().rows.map((row) => row.$accessibility_label), key: (key, modifiers = {}) => view().root.$on_key_down({ key, modifiers: { ...none, ...modifiers } }, cx) };
}
const opened = () => { const [close, [command]] = app.log.splice(0); assert.deepEqual(close, ["close", "o1"]); return JSON.parse(command.replace("workbench-tabs.open:", "")); };

await test("with no words it lists the open tabs of all spaces, the shown one first", async () => {
  const { said, finder } = await open();
  assert.deepEqual(said(), ["Tab Fix the login page, repo · Claude Code", "Tab Notes main, docs · zsh"]);
  finder.close();
  assert.equal(finder.input.released, true);
});

await test("an agent is found by its live title, and Enter goes to its tab", async () => {
  const { said, finder } = await open("login");
  assert.equal(said()[0], "Tab Fix the login page, repo · Claude Code");
  finder.input.emit("submit", cx);
  assert.deepEqual(app.log, [["close", "o1"], ["tab.select", { id: "a" }]]);
});

if (rg) {
  await test("files of the whole repository, without what Git ignores", async () => {
    const { said } = await open("js");
    assert.deepEqual(said().toSorted(), ["File .hidden.js", "File src/deep/tabs.js", "File src/main.js"]);
  });

  await test("Enter opens a preview at the line, and ⌘Enter opens it beside", async () => {
    const { finder, key, view } = await open("src/main:2:3");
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
    assert.ok(key && view);
  });

  await test("the next start shows the last list at once", async () => {
    const { said } = await open("tabs.js", { wait: false });
    for (let i = 0; i < 200 && !said().length; i++) await sleep(5);
    assert.deepEqual(said(), ["File src/deep/tabs.js"]);
    await settle();
  });

  await test("% finds plain text, as typed, and opens the letter", async () => {
    const { finder, said, view } = await open("% $(x) 'q'");
    assert.deepEqual(said(), ["src/main.js, line 2: é the Needle $(x) 'q'"]);
    finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path: join(repo, "src/main.js"), on: null, line: 2, column: 16, preview: true });
    finder.input.type("%needle", cx);
    await settle();
    assert.equal(said().length, 3, "small letters find each case");
    const hit = all(view().rows[0]).filter((el) => el.$text_color === "#hit").map((el) => el.kids[0]);
    assert.deepEqual(hit.map((s) => s.toLowerCase()), ["needle"]);
    finder.input.type("%Needle", cx);
    await settle();
    assert.equal(said().length, 1);
    finder.input.type("%-e nothing-here", cx);
    await settle();
    assert.equal(view().note, "No file has this text.");
  });

  await test("an old search does not replace a newer one", async () => {
    const { finder } = await open();
    finder.input.type("%one", cx);
    finder.input.type("%needle", cx);
    await settle();
    assert.equal(finder.text.words, "needle");
    assert.equal(app.execs.filter((e) => e.at(-1) === "one").length, 0);
  });

  await test("it says that a file has more lines than show", async () => {
    writeFileSync(join(repo, "many.txt"), "plenty\n".repeat(150));
    const { finder, view } = await open("%plenty");
    assert.deepEqual([finder.text.found.length, finder.text.more], [100, true]);
    assert.match(view().note, /100 lines of a file/);
    rmSync(join(repo, "many.txt"));
  });

  await test("a match after the end of a long line's text opens near its column", async () => {
    writeFileSync(join(repo, "long.txt"), `${"x".repeat(600)}zebra\n`);
    const { finder, said } = await open("%zebra");
    assert.equal(said().length, 1);
    finder.input.emit("submit", cx);
    assert.deepEqual(opened(), { path: join(repo, "long.txt"), on: null, line: 1, column: 601, preview: true });
    rmSync(join(repo, "long.txt"));
  });

  await test("a list that was cut says so, also when a name is not in it", async () => {
    for (const limit of [30, "src/deep/tabs.js".length + 1]) {
      app.limit = limit;
      const { finder, view } = await open("zzz");
      assert.equal(view().note, `This folder has too many files. The list has only ${finder.files.length} of them.`);
    }
    app.limit = 0;
    assert.equal((await open("zzz")).view().note, "Nothing has this name.");
  });

  await test("the arrows go round, and the row stays in view", async () => {
    const { finder, key, view } = await open("%needle");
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
    assert.ok(finder);
  });
}

await test("the same words do not search a large folder again", async () => {
  const { finder, view, key } = await open("mai");
  let looks = 0;
  const list = (...names) => ({ names: { length: names.length, *[Symbol.iterator]() { looks++; yield* names; } }, cut: false });
  finder.setFiles?.(list("a/main.js", "b/main.js")) ?? Object.assign(finder, { files: list("a/main.js", "b/main.js").names });
  for (const press of ["down", "up", "down"]) { view(); key(press); }
  assert.equal(looks, 1);
  app.spaces[1].tabs[0].name = "Other main";
  assert.ok(view().rows.some((row) => row.$accessibility_label.startsWith("Tab Other main")), "a tab with a new name shows");
  assert.equal(looks, 1);
  finder.input.type("main.", cx);
  view();
  assert.equal(looks, 2);
  finder.setFiles(list("c/main.js"));
  assert.ok(view().rows.some((row) => row.$accessibility_label === "File c/main.js"), "a new list shows");
});

await test("an error of the text search does not stay with the names", async () => {
  const { exec } = app, { finder, view } = await open("%needle");
  app.exec = (command, args, options) => args.at(-1) === "broken" ? Promise.resolve({ code: 1, stdout: "", stderr: "no pipe" }) : exec(command, args, options);
  finder.input.type("%broken", cx);
  await settle();
  assert.equal(view().note, "no pipe");
  app.exec = exec;
  finder.input.type("zzz", cx);
  await settle();
  assert.doesNotMatch(view().note, /pipe/);
});

await test("a folder that is gone is not a missing rg", async () => {
  const gone = join(scratch, "me/gone"), { view, finder } = await open("zzz", { cwd: gone });
  assert.match(view().note, /This folder does not open/);
  finder.input.type("%zzz", cx);
  await settle();
  assert.match(view().note, /This folder does not open/);
});

await test("the key to open beside is that of the platform", async () => {
  const { view } = await open(), hints = () => all(view().root).flatMap((el) => el.kids).filter((kid) => typeof kid === "string");
  assert.ok(hints().includes("⌘↵ open beside"));
  app.platform = "linux";
  assert.ok(hints().includes("Ctrl ↵ open beside"));
  app.platform = null;
});

await test("without rg it says what to install", async () => {
  app.noRg = true;
  const { view } = await open("zzz");
  assert.match(view().note, /ripgrep/);
  app.noRg = false;
});

await test("the home folder and those above it are not searched", async () => {
  assert.equal(await rootOf(scratch, null), null);
  assert.equal(await rootOf("/", null), null);
  const { view } = await open("zzz", { cwd: scratch });
  assert.match(view().note, /project folder/);
  assert.equal(app.execs.some((e) => e.includes("find")), false);
});

await test("the text command starts with %", async () => {
  const { finder, view } = await open("", { props: { start: "%" } });
  assert.equal(finder.input.value(), "%");
  assert.equal(view().note, "Type at least two letters.");
});

console.log(`herdr-app workbench-find: ${cases} cases passed${rg ? "" : " (rg is not installed, so its cases did not run)"}`);
