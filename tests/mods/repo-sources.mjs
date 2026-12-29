#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { banner, count, isLoaded, ordered, switchArgs } from "../../herdr-app/mods/repo-sources/model.js";
import { FAKE_INPUT } from "./support/fake-input.mjs";

// ---- The words ---------------------------------------------------------------

const item = (kind, name, more = {}) => ({ kind, name, source: `/x/${name}`, note: "", about: "", ...more });
const group = (id, ...items) => ({ id, name: id, folder: `/${id}`, shown: `~/${id}`, items });
const answer = (state, ...groups) => ({ tool: "claude", account: "claude-default", state, stale: false, groups });

assert.equal(banner(answer("new")), null);
assert.equal(banner(answer("loaded")), null);
assert.equal(banner(answer("none")).build, "Build setup");
assert.equal(banner({ ...answer("not"), stale: true }).build, "Build again");
for (const state of ["not", "old", "worker"]) assert.ok(banner(answer(state)).text && !banner(answer(state)).build, state);

const workbench = group("workbench", item("skill", "demo", { on: true, switch: true }), item("role", "worker", { on: true }), item("skill", "off", { on: false, switch: true }), item("rules", "r", { missing: true }));
assert.deepEqual(ordered(workbench).map(({ name }) => name), ["r", "worker", "demo", "off"]);
assert.equal(count(answer("new"), workbench), "2 of 4");
assert.equal(count(answer("not"), workbench), "Not loaded");
assert.equal(count(answer("not"), group("tool", item("skill", "a"))), "1");
assert.ok(isLoaded(answer("old"), workbench) && !isLoaded(answer("none"), group("profile")) && isLoaded(answer("none"), group("folder")));
assert.deepEqual(switchArgs(workbench.items[0]), ["--setup", "off", "skill", "demo"]);
assert.deepEqual(switchArgs(workbench.items[2]), ["--setup", "on", "skill", "off"]);
assert.deepEqual(switchArgs(item("rules", "rules.md", { on: true })), ["--setup", "off", "rules"]);

// ---- The panel, with a fake helper ---------------------------------------------

globalThis.window = { viewport_size: () => ({ width: 1400, height: 900 }) };
const app = globalThis.sourcesApp = { shared: {}, calls: [], ticks: [], opened: [], visible: true, panel: true, checking: false };
const host = `
  const app = globalThis.sourcesApp;
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, { get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
      if (key === "child") node.kids.push(arg); else if (key === "children") node.kids.push(...arg);
      else if (key === "when") { if (arg) fn(self); } else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
      return self;
    } });
    return self;
  };
  export const div = () => element(), svg = div, h_flex = div, v_flex = div, Button = { new: (id) => element(id) };
  ${FAKE_INPUT}
  export const ScrollHandle = { new: () => ({ scroll_to_item() {}, viewport_size: () => ({ height: 500 }), offset: () => ({ y: 0 }), release() {} }) };
  export const theme = () => ({}), settings = () => ({}), checking = () => app.checking, home = () => "/home/me", appHome = () => "/root dir/herdr-app";
  export const window = () => ({ visible: app.visible }), layout = () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "sources", children: [{ id: "sources" }] }] }] });
  export const shared = (key) => app.shared[key], setShared = () => {}, notify = () => {}, run = (...args) => app.opened.push(args);
  export const nextCommand = () => new Promise(() => {}), exec = (...args) => app.exec(...args);
  export const spaces = () => [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }], focused = () => ({ pane: "p" }), panes = () => app.panes, terminals = () => app.terminals;
`;
registerHooks({ resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx) });
const { default: SourcesPanel } = await import("../../herdr-app/mods/repo-sources/main.js");

const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const cx = { notify() { app.redraws++; }, focus_handle: () => ({ focus() {}, release() {}, is_focused: () => true }), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => app.ticks.push(fn), after() {} }, stop_propagation() {} };
const session = (tool, pid = 7, cwd = "/home/me/repo") => {
  app.panes = [{ pane: "p", tab: "t", focused: true, terminal: "t1", cwd, title: "Fix it", program: tool ? { key: tool, shell: false } : { key: "zsh", shell: true } }];
  app.terminals = [{ address: "t1", foreground: { pid } }];
};
let reply = answer("loaded", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md")));
app.exec = async (command, args) => { app.calls.push([command, ...args]); return app.reply?.(args) ?? { code: 0, stdout: JSON.stringify(reply), stderr: "" }; };

session("claude");
const panel = new SourcesPanel();
panel.init(undefined, cx);
const tick = async () => { app.ticks[0](cx); await settle(); }, draw = () => panel.render(cx), find = (id) => all(draw()).find((node) => node.$id === id);
const press = async (id) => { find(id).$on_click({}, cx); await settle(); };
assert.match(text(draw()), /Reading/);
await tick();
assert.deepEqual(app.calls.at(-1), ["python3", "-I", "/root dir/bin/workbench-sources.py", "claude", "/home/me/repo", "7"]);
assert.match(text(find("sources-session")), /Fix it · claude-default · ~\/repo/);
assert.ok(text(draw()).includes("demo") && text(find("group-workbench")).includes("2 of 4"));

// The same answer is good for some seconds. A hidden panel or window reads nothing.
const calls = app.calls.length;
await tick();
session("codex", 8);
app.panel = false;
await tick();
Object.assign(app, { panel: true, visible: false });
await tick();
assert.equal(app.calls.length, calls);
app.visible = true;
assert.match(text(draw()), /Reading/, "the list of another session never shows");
await tick();
assert.deepEqual(app.calls.at(-1).slice(3), ["codex", "/home/me/repo", "8"]);

// The user can look at a new session of another tool, until the shown session changes.
await press("sources-grok");
assert.deepEqual(app.calls.at(-1).slice(3), ["grok", "/home/me/repo"]);
assert.match(text(find("sources-session")), /New session/);
session("agy", 9);
await tick();
assert.deepEqual(app.calls.at(-1).slice(3), ["agy", "/home/me/repo", "9"]);
session("");
await tick();
assert.deepEqual(app.calls.at(-1).slice(3), ["claude", "/home/me/repo"], "a shell shows a new Claude session");

// A switch changes the setup once, and reads the list again.
const id = "switch-workbench-2-demo";
find(id).$on_click({}, cx);
find(id).$on_click({}, cx);
assert.equal(find(id).$disabled, true);
await settle();
assert.deepEqual(app.calls.slice(-2).map((call) => call.slice(0, 5)), [["/root dir/bin/workbench", "--setup", "off", "skill", "demo"], ["python3", "-I", "/root dir/bin/workbench-sources.py", "claude", "/home/me/repo"]]);
app.reply = (args) => args[0] === "--setup" ? { code: 1, stdout: "", stderr: "workbench: no skill has the name demo\n" } : undefined;
await press(id);
assert.ok(text(draw()).includes("no skill has the name demo") && find(id), "an error leaves the list");
app.reply = undefined;

// A group folds. What a session does not have starts folded.
await press("group-workbench");
assert.ok(!find(id));
await press("group-workbench");
assert.ok(find(id));
reply = answer("not", workbench);
panel.folds.clear();
session("claude", 10);
await tick();
assert.ok(!text(draw()).includes("demo") && text(draw()).includes("did not start this"));

// Plugins and missing files do not open.
reply = answer("new", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md")));
session("claude", 11);
panel.folds.clear();
await tick();
assert.ok(!find("item-tool-1-p").$on_click && !find("item-workbench-0-r").$on_click && find("item-tool-0-CLAUDE.md").$on_click);

// A helper that fails, or a session on another computer.
app.reply = () => ({ code: 1, stdout: "", stderr: "Traceback\nbroken\n" });
session("claude", 12);
await tick();
assert.match(text(draw()), /broken/);
session("claude", 13);
app.panes[0].terminal = "box/t1";
const before = app.calls.length;
await tick();
assert.equal(app.calls.length, before);
assert.match(text(draw()), /only this computer/);

// The filter: each word in any order, also in a folded group. Escape clears and closes it.
app.reply = undefined;
reply = answer("not", workbench, group("tool", item("plugin", "p"), item("rules", "CLAUDE.md", { about: "For all projects" })));
session("claude", 14);
await tick();
panel.folds.set("tool", true);
assert.ok(!find("filter") && !find("item-tool-0-CLAUDE.md"));
panel.keyPressed({ key: "space", key_char: " " }, cx);
assert.ok(!find("filter"), "Space presses the chosen line");
panel.keyPressed({ key: "c", key_char: "c" }, cx);
assert.ok(find("filter") && panel.filter.query() === "c");
panel.filter.input.type("projects rules", cx);
assert.ok(find("item-tool-0-CLAUDE.md") && !find("item-tool-1-p") && !find("group-workbench") && text(find("group-tool")).includes("1 found"));
panel.filter.input.type("demo", cx);
assert.ok(find("item-workbench-2-demo"), "also in a group that is not loaded");
panel.filter.input.type("nowhere", cx);
assert.ok(text(draw()).includes("Nothing here has “nowhere”."));
let stopped = 0;
panel.keyPressed({ key: "home" }, { ...cx, stop_propagation() { stopped += 1; } });
assert.equal(stopped, 0, "the field keeps its own keys");
panel.keyPressed({ key: "escape" }, cx);
assert.ok(!find("filter") && find("group-workbench") && !panel.filter.query());
panel.close();
console.log("Sources: the words, the reads, the switches and the failures pass.");
