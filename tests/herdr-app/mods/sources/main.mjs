#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { fakeHerdr, fakeStorage, find, text } from "../../support/herdr.mjs";

const app = {};
fakeHerdr(app, {
  spaces: () => [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }], focused: () => ({ pane: "p" }),
  layout: () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "sources", children: [{ id: "sources" }] }] }] }),
});
fakeStorage();
const { KIND, banner, count, isLoaded, kindOf, ordered, switchArgs } = await import("../../../../herdr-app/mods/sources/model.js");
const { default: SourcesPanel } = await import("../../../../herdr-app/mods/sources/main.js");

const item = (kind, name, more = {}) => ({ kind, name, source: `/x/${name}`, note: "", about: "", ...more });
const group = (id, ...items) => ({ id, name: id, folder: `/${id}`, shown: `~/${id}`, items });
const answer = (state, ...groups) => ({ tool: "claude", account: "claude-default", state, stale: false, groups });
const workbench = group("workbench", item("skill", "demo", { on: true, switch: true }), item("role", "worker", { on: true }), item("skill", "off", { on: false, switch: true }), item("rules", "r", { missing: true }));

test("the banner says what to do about an answer", () => {
  assert.equal(banner(answer("new")), null);
  assert.equal(banner(answer("loaded")), null);
  assert.equal(banner(answer("none")).build, "Build setup");
  assert.equal(banner({ ...answer("not"), stale: true }).build, "Build again");
  for (const state of ["not", "old", "worker"]) assert.ok(banner(answer(state)).text && !banner(answer(state)).build, state);
});

test("what is on comes first, and only a loaded group counts it", () => {
  assert.deepEqual(ordered(workbench).map(({ name }) => name), ["r", "worker", "demo", "off"]);
  assert.equal(ordered({ ...workbench, items: Object.keys(KIND).map((kind) => ({ ...workbench.items[0], kind })) }).length, Object.keys(KIND).length, "the list shows each kind");
  assert.equal(count(answer("new"), workbench), "2 of 4");
  assert.equal(count(answer("not"), workbench), "Not loaded");
  assert.equal(count(answer("not"), group("tool", item("skill", "a"))), "1");
  assert.ok(isLoaded(answer("old"), workbench) && !isLoaded(answer("none"), group("profile")) && isLoaded(answer("none"), group("folder")));
  assert.deepEqual([kindOf(item("options", "Options")), kindOf(item("options", "o"))], ["", "Options"], "a row does not say its name twice");
  assert.deepEqual(switchArgs(workbench.items[0]), ["--setup", "off", "skill", "demo"]);
  assert.deepEqual(switchArgs(workbench.items[2]), ["--setup", "on", "skill", "off"]);
  assert.deepEqual(switchArgs(item("rules", "rules.md", { on: true })), ["--setup", "off", "rules"]);
  assert.deepEqual(switchArgs(item("flow", "flow.md", { on: false })), ["--setup", "on", "flow"]);
});

// ---- The panel, with a fake helper ---------------------------------------------

describe("the panel", () => {
  let panel, reply;
  const id = "switch-workbench-2-demo";
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const cx = { notify() {}, focus_handle: () => ({ focus() {}, release() {}, is_focused: () => true }), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => { app.tick = fn; }, after() {} }, stop_propagation() {} };
  const session = (tool, pid = 7, cwd = "/home/me/repo") => {
    app.panes = [{ pane: "p", tab: "t", focused: true, terminal: "t1", cwd, title: "Fix it", program: tool ? { key: tool, shell: false } : { key: "zsh", shell: true } }];
    app.terminals = [{ address: "t1", foreground: { pid } }];
  };
  const tick = async () => { app.tick(cx); await settle(); }, draw = () => panel.render(cx), get = (id) => find(draw(), id);
  const press = async (id) => { get(id).$on_click({}, cx); await settle(); }, turn = (id) => get(id).$on_change(true, cx);
  /** What the helper read last. */
  const asked = () => { const [helper, args] = [app.calls.at(-1).slice(0, 3), app.calls.at(-1).slice(3)]; assert.deepEqual(helper, ["python3", "-I", "/root dir/bin/workbench-sources.py"]); return args; };
  beforeEach(async () => {
    reply = answer("loaded", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md")));
    Object.assign(app, { calls: [], visible: true, panel: true, reply: null, exec: async (command, args) => {
      if (command === "env") return { code: 128, stdout: "", stderr: "fatal: not a git repository" }; // recipe.mjs has the recipe
      app.calls.push([command, ...args]); return app.reply?.(args) ?? { code: 0, stdout: JSON.stringify(reply), stderr: "" };
    } });
    session("claude");
    panel = new SourcesPanel();
    panel.init(undefined, cx);
    assert.match(text(draw()), /Loading rules and skills…/);
    await tick();
  });

  test("the panel shows the sources of the session", async () => {
    assert.deepEqual(asked(), ["claude", "/home/me/repo", "7"]);
    assert.match(text(get("sources-session")), /Fix it · claude-default · ~\/repo/);
    assert.ok(text(draw()).includes("demo") && text(get("group-workbench")).includes("2 of 4"));
  });

  test("the same answer is good for some seconds, and a hidden panel or window reads nothing", async () => {
    const calls = app.calls.length;
    await tick();
    session("codex", 8);
    app.panel = false;
    await tick();
    Object.assign(app, { panel: true, visible: false });
    await tick();
    assert.equal(app.calls.length, calls);
    app.visible = true;
    assert.match(text(draw()), /Loading rules and skills…/, "the list of another session never shows");
    await tick();
    assert.deepEqual(asked(), ["codex", "/home/me/repo", "8"]);
  });

  test("the user can look at a new session of another tool, until the shown session changes", async () => {
    await press("sources-tools-3");
    assert.deepEqual(asked(), ["grok", "/home/me/repo"]);
    assert.match(text(get("sources-session")), /New session/);
    session("agy", 9);
    await tick();
    assert.deepEqual(asked(), ["agy", "/home/me/repo", "9"]);
    session("");
    await tick();
    assert.deepEqual(asked(), ["claude", "/home/me/repo"], "a shell shows a new Claude session");
  });

  test("a switch changes the setup once, and reads the list again", async () => {
    assert.equal(get(id).$checked, true);
    turn(id);
    turn(id);
    assert.equal(get(id).$disabled, true);
    await settle();
    assert.deepEqual(app.calls.slice(-2).map((call) => call.slice(0, 5)), [["/root dir/bin/workbench", "--setup", "off", "skill", "demo"], ["python3", "-I", "/root dir/bin/workbench-sources.py", "claude", "/home/me/repo"]]);
    app.reply = (args) => args[0] === "--setup" ? { code: 1, stdout: "", stderr: "workbench: no skill has the name demo\n" } : undefined;
    turn(id);
    await settle();
    assert.match(text(draw()), /Cannot turn demo off no skill has the name demo/);
    assert.ok(get(id) && !get("try-again"), "an error leaves the list, with the switch to try it again");
  });

  test("a group folds, and what a session does not have starts folded", async () => {
    await press("group-workbench");
    assert.ok(!get(id));
    await press("group-workbench");
    assert.ok(get(id));
    panel.folds.clear();
    reply = answer("not", workbench);
    session("claude", 10);
    await tick();
    assert.ok(!text(draw()).includes("demo") && text(draw()).includes("did not start this"));
  });

  test("plugins and missing files do not open", async () => {
    reply = answer("new", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md")));
    session("claude", 11);
    await tick();
    assert.ok(!get("item-tool-1-p").$on_click && !get("item-workbench-0-r").$on_click && get("item-tool-0-CLAUDE.md").$on_click);
  });

  test("a helper that fails and a session on another computer show why", async () => {
    app.reply = () => ({ code: 1, stdout: "", stderr: "Traceback\nbroken\n" });
    session("claude", 12);
    await tick();
    assert.match(text(draw()), /Cannot read the rules and skills broken/);
    const calls = app.calls.length;
    app.reply = null;
    await press("try-again");
    assert.ok(app.calls.length > calls && get("group-workbench"));
    session("claude", 13);
    app.panes[0].terminal = "box/t1";
    const before = app.calls.length;
    await tick();
    assert.equal(app.calls.length, before);
    assert.match(text(draw()), /runs on box .* only the folders of this computer/);
  });

  test("the filter finds each word in any order, also in a folded group, and Escape clears and closes it", async () => {
    reply = answer("not", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md", { about: "For all projects" })));
    session("claude", 14);
    await tick();
    panel.folds.set("tool", true);
    assert.ok(!get("filter") && !get("item-tool-0-CLAUDE.md"));
    panel.keyPressed({ key: "space", key_char: " " }, cx);
    assert.ok(!get("filter"), "Space presses the chosen line");
    panel.keyPressed({ key: "c", key_char: "c" }, cx);
    assert.ok(get("filter") && panel.filter.query() === "c");
    panel.filter.input.type("projects rules", cx);
    assert.ok(get("item-tool-0-CLAUDE.md") && !get("item-tool-1-p") && !get("group-workbench") && text(get("group-tool")).includes("1 found"));
    panel.filter.input.type("demo", cx);
    assert.ok(get("item-workbench-2-demo"), "also in a group that is not loaded");
    panel.filter.input.type("nowhere", cx);
    assert.ok(text(draw()).includes("Nothing here has “nowhere”."));
    let stopped = 0;
    panel.keyPressed({ key: "home" }, { ...cx, stop_propagation() { stopped += 1; } });
    assert.equal(stopped, 0, "the field keeps its own keys");
    panel.keyPressed({ key: "escape" }, cx);
    assert.ok(!get("filter") && get("group-workbench") && !panel.filter.query());
  });
});
