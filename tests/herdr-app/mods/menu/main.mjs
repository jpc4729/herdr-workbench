#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, text } from "../../support/herdr.mjs";

// Draw the + menu, and use its rows and keys.
const app = {};
fakeHerdr(app, {
  props: () => ({ overlay: "o1" }), window: () => ({ platform: "macos" }), appHome: () => "/private/root/herdr-app",
  spaces: () => [{ id: "s1", active: true, machine: app.machine, tabs: app.tabs }], panes: () => app.panes,
  knownAgents: () => app.agents, keys: () => [{ section: "global", action: "tab.new", keys: "cmd-t" }],
  exec: async (...args) => {
    if (args[0] === "git") return { code: args[2].cwd === app.detached ? 0 : 128, stdout: "", stderr: "" };
    app.listed.push(args);
    return args[1][1] === "accounts" ? { code: 0, stdout: app.accounts, stderr: "" } : { code: 0, stdout: "", stderr: "", ...await app.project };
  },
  run: (...args) => { app.log.push(args.filter((arg) => arg !== undefined)); }, closeOverlay: (id) => { app.log.push(["close", id]); },
});
const { default: NewMenu } = await import("../../../../herdr-app/mods/menu/main.js");

const agent = (n, installed = true) => ({ key: `agent${n}`, name: `Agent ${n}`, icon: "icons/agent.svg", tint: true, run: [`agent${n}`], installed });
const rows = (menu) => all(menu).filter((el) => el.$on_click);
const settled = () => new Promise((resolve) => setImmediate(resolve));
const none = { control: false, platform: false, alt: false };
async function start(agents, shared = {}, machine = null, accounts = "", project = {}, panes = [{ focused: true, cwd: "/repo", branch: "main" }]) {
  Object.assign(app, { log: [], listed: [], shared, machine, agents, accounts, project, panes });
  const view = new NewMenu(), cx = { focus_handle: () => ({ focus() {} }), notify() {}, stop_propagation() {}, spawn: (fn) => fn(cx) };
  view.init(null, cx);
  const first = view.render();
  await settled();
  return { first, menu: view.render(), draw: () => view.render(), cx, press: (key, more = {}) => view.render().$on_key_down({ key, modifiers: none, ...more }, cx) };
}
/** What a click or a key did, after it closed the menu. */
function did() {
  const [close, ...rest] = app.log.splice(0);
  if (close) assert.deepEqual(close, ["close", "o1"], "the menu closes first: its own tasks stop then");
  return rest;
}

/** The text of each item, also of one that cannot run. */
const items = (menu) => all(menu).filter((el) => String(el.$id).startsWith("item-")).map(text);

test("the menu starts a terminal, a file, an agent, a space or a worktree", async () => {
  const { menu, cx } = await start([agent(1), agent(2), agent(3, false)]);
  assert.deepEqual(items(menu), ["New terminal ⌘T", "Open file…", "Agent 1 1", "Agent 2 2", "Agent 3 Not installed", "New space", "New worktree…", "Open worktree…"]);
  const does = rows(menu).filter((row) => !text(row).startsWith("Agent")).map((row) => { row.$on_click({}, cx); return did(); });
  assert.deepEqual(does, [[["tab.new", { space: "s1" }]], [["workbench-tabs.open-file"]], [["space.new"]], [["workbench-spaces.new-worktree"]], [["workbench-spaces.open-worktree"]]]);
  const outside = await start([agent(1)], {}, null, "", {}, [{ focused: true, cwd: "/tmp" }]);
  assert.deepEqual(rows(outside.menu).map(text), ["New terminal ⌘T", "Open file…", "Agent 1 1", "New space"], "a folder without a repository has no worktrees");
});

test("keys 1 to 9 start the installed agents", async () => {
  const { press } = await start([agent(1), agent(2), agent(3, false)]);
  press("3");
  press("1", { modifiers: { ...none, platform: true } });
  assert.deepEqual(app.log, []);
  const many = await start(Array.from({ length: 12 }, (_, i) => agent(i + 1)));
  for (let n = 1; n <= 9; n++) {
    many.press(String(n));
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [`agent${n}`] }]]);
  }
});

test("the arrows go through the rows that can run, and Enter runs the marked one", async () => {
  const { press } = await start([agent(1), agent(2), agent(3, false)]);
  press("enter");
  assert.deepEqual(did(), [["tab.new", { space: "s1" }]]);
  for (let i = 0; i < 4; i++) press("down");
  press("enter");
  assert.deepEqual(app.log, [], "an agent that is not installed stays in the menu");
  press("down");
  press("enter", { is_held: true });
  assert.deepEqual(app.log, [], "a held Enter runs nothing");
  press("enter");
  assert.deepEqual(did(), [["space.new"]]);
  press("up");
  press("up");
  press("enter");
  assert.deepEqual(did(), [["tab.new", { space: "s1", argv: ["agent2"] }]]);
  press("home");
  press("up");
  press("enter");
  assert.deepEqual(did(), [["workbench-spaces.open-worktree"]]);
});

test("the saved list shows at once, and the new one replaces it for this machine", async () => {
  const saved = await start([agent(2)], { "new-menu.agents": { "": [agent(1)], vps: [agent(9)] } });
  assert.deepEqual([saved.first, saved.menu].map((menu) => items(menu)[2]), ["Agent 1 1", "Agent 2 1"]);
  assert.deepEqual(app.shared["new-menu.agents"], { "": [agent(2)], vps: [agent(9)] });
  const failed = await start(Promise.reject(Error("offline")));
  assert.match(text(failed.menu), /Cannot check which agents are installed Try again/);
  app.agents = [agent(4)];
  rows(failed.menu).find((row) => text(row) === "Try again").$on_click({}, failed.cx);
  assert.deepEqual(app.log, [], "the menu stays open");
  await settled();
  assert.deepEqual(items(failed.draw()).filter((row) => /Agent|again/.test(row)), ["Agent 4 1"]);
});

test("Codex starts through Workbench, with a row for each other account", async () => {
  for (const machine of [null, "vps"]) {
    const launcher = machine ? "workbench" : "/private/root/bin/workbench", codex = { ...agent(1), key: "codex", run: ["codex"] };
    const { first, draw, cx } = await start([codex], { "new-menu.agents": { [machine ?? ""]: [codex] } }, machine, "codex\tcodex-home\ncodex\tcodex-work\n");
    const at = { on: machine, cwd: "/repo" };
    assert.deepEqual(app.listed, [[launcher, ["--list", "accounts"], at], [launcher, ["--list", "project-accounts"], at]]);
    first.$on_key_down({ key: "1", modifiers: none }, cx);
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here"], folder: "/repo" }]]);
    rows(draw()).find((row) => /work/.test(text(row)) && /Codex/.test(text(row))).$on_click({}, cx);
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here", "--start", "codex-work"], folder: "/repo" }]]);
  }
});

const claude = { ...agent(1), name: "Claude", key: "claude", run: ["claude"] }, codex = { ...agent(2), name: "Codex", key: "codex", run: ["codex"] };
const list = "claude\tclaude-1\nclaude\tclaude-team\ncodex\tcodex-default\n";
const agents = (menu) => rows(menu).map(text).filter((row) => /Claude|Codex/.test(row));
const started = (id) => [["tab.new", { space: "s1", argv: ["/private/root/bin/workbench", "--here", ...(id ? ["--start", id] : [])], folder: "/repo" }]];

test("the account of the project comes first, and an older launcher has none", async () => {
  const { menu, press } = await start([claude, codex], {}, null, list, { stdout: "claude\tclaude-team\tready\n" });
  assert.deepEqual(agents(menu), ["Claude Code · team This project · 1", "Claude Code · 1 2", "Codex · default 3"]);
  press("1");
  assert.deepEqual(did(), started("claude-team"));
  press("2");
  assert.deepEqual(did(), started("claude-1"), "another account is one key away");
  const old = await start([claude], {}, null, list, { code: 1, stderr: "workbench: cannot use --list project-accounts. See workbench --help\n" });
  assert.deepEqual(agents(old.menu), ["Claude Code · 1 1", "Claude Code · team 2"]);
});

test("only a ready account of the project starts at once while another one has a problem", async () => {
  const away = "claude\tclaude-team\tanother person or team is signed in to it\n";
  const blocked = await start([claude, codex], {}, null, list, { stdout: away });
  assert.deepEqual(agents(blocked.menu), ["Claude… 1", "Codex… 2"]);
  for (const key of ["1", "2"]) {
    blocked.press(key);
    assert.deepEqual(did(), started(null), "the picker asks");
  }
  blocked.press("down");
  blocked.press("down");
  blocked.press("enter");
  assert.deepEqual(did(), started(null));
  const partly = await start([claude, codex], {}, null, list, { stdout: `${away}codex\tcodex-default\tready\n` });
  assert.deepEqual(agents(partly.menu), ["Claude… 1", "Codex · default This project · 2", "Codex… 3"]);
  const offline = Promise.reject(Error("offline"));
  offline.catch(() => {});
  for (const project of [{ code: 3, stderr: "workbench: cannot read the account of this project: x is not valid\n" }, { code: 1, stderr: "" }, offline]) {
    assert.deepEqual(agents((await start([claude], {}, null, list, project)).menu), ["Claude… 1"]);
  }
  assert.deepEqual(agents((await start([claude], {}, null, list, new Promise(() => {}))).menu), ["Claude… 1"], "while it loads");
});

test("an account that is not logged in says so and opens the list of accounts", async () => {
  const { menu, press } = await start([codex], {}, null, "codex\tcodex-a\t\t/h\tout\ncodex\tcodex-b\t\t/h\tok\n");
  assert.deepEqual(agents(menu), ["Codex · a Not logged in · 1", "Codex · b 2"]);
  press("1");
  assert.deepEqual(did(), started(null));
  press("2");
  assert.deepEqual(did(), started("codex-b"));
});

test("the setting and the start use one folder: a pane of the tab if a mod has the keyboard, and the picker if there is none", async () => {
  app.tabs = [{ id: "t1" }, { id: "t2", active: true }];
  const beside = await start([claude], {}, null, list, {}, [{ focused: true, cwd: null, tab: "t2" }, { cwd: "/other", tab: "t1" }, { cwd: "/repo", tab: "t2" }]);
  assert.equal(app.listed[1][2].cwd, "/repo");
  beside.press("1");
  assert.deepEqual(did(), started("claude-1"));
  const none = await start([claude], {}, null, list, {}, []);
  none.press("1");
  assert.deepEqual(did(), [["tab.new", { space: "s1", argv: ["/private/root/bin/workbench", "--here"] }]]);
});

test("a file or a diff has no folder, so the last terminal says if there is a repository", async (t) => {
  t.after(() => { app.tabs = undefined; });
  app.tabs = [{ id: "t1" }, { id: "t2", active: true }];
  const file = { pane: "p2", focused: true, mod: "workbench-editor", tab: "t2" };
  const worktrees = async (cwd, branch) => {
    const { menu } = await start([agent(1)], {}, null, "", {}, [{ pane: "p1", terminal: "t1", cwd, branch, tab: "t1" }, file]);
    return rows(menu).map(text).filter((name) => name.includes("worktree"));
  };
  assert.deepEqual(await worktrees("/repo", "main"), ["New worktree…", "Open worktree…"]);
  assert.deepEqual(await worktrees("/tmp"), []);
  app.detached = "/detached";
  assert.deepEqual(await worktrees("/detached"), ["New worktree…", "Open worktree…"], "Herdr names no branch for a detached HEAD");
});
