#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, find, text } from "../../support/herdr.mjs";

// Draw the + menu, and use its rows and keys.
const app = {};
fakeHerdr(app, {
  props: () => ({ overlay: "o1" }), window: () => ({ platform: "macos" }), appHome: () => "/private/root/herdr-app",
  spaces: () => [{ id: "s1", active: true, machine: app.machine, tabs: app.tabs }], panes: () => app.panes,
  knownAgents: () => app.agents, keys: () => [{ section: "global", action: "tab.new", keys: "cmd-t" }],
  exec: async (...args) => {
    app.listed.push(args);
    return args[1][1] === "accounts" ? { code: 0, stdout: app.accounts, stderr: "" } : { code: 0, stdout: "", stderr: "", ...await app.project };
  },
  run: (...args) => { app.log.push(args); }, closeOverlay: (id) => { app.log.push(["close", id]); }, openOverlay: (spec) => { app.log.push(["overlay", spec.props.action]); },
});
const { default: NewMenu } = await import("../../../../herdr-app/mods/menu/main.js");

const agent = (n, installed = true) => ({ key: `agent${n}`, name: `Agent ${n}`, icon: "icons/agent.svg", tint: true, run: [`agent${n}`], installed });
const rows = (menu) => all(menu).filter((el) => el.$on_click);
const none = { control: false, platform: false, alt: false };
async function start(agents, shared = {}, machine = null, accounts = "", project = {}, panes = [{ focused: true, cwd: "/repo" }]) {
  Object.assign(app, { log: [], listed: [], shared, machine, agents, accounts, project, panes });
  const view = new NewMenu(), cx = { focus_handle: () => ({ focus() {} }), notify() {}, stop_propagation() {}, spawn: (fn) => fn(cx) };
  view.init(null, cx);
  const first = view.render();
  await new Promise((resolve) => setImmediate(resolve));
  const menu = view.render();
  return { first, menu, press: (key, more = {}) => menu.$on_key_down({ key, modifiers: none, ...more }, cx) };
}
/** What a click or a key did, after it closed the menu. */
function did() {
  const [close, ...rest] = app.log.splice(0);
  if (close) assert.deepEqual(close, ["close", "o1"], "the menu closes first: its own tasks stop then");
  return rest;
}

test("the menu has the shipped rows, with Open file after Terminal", async () => {
  const { menu } = await start([agent(1), agent(2), agent(3, false)]);
  assert.deepEqual(rows(menu).map(text), ["Terminal ⌘T", "Open file…", "Agent 1 1", "Agent 2 2", "Agent 3 not installed", "+ New space", "New worktree…", "Open worktree…"]);
  const does = rows(menu).filter((row) => !text(row).startsWith("Agent")).map((row) => { row.$on_click(); return did(); });
  assert.deepEqual(does, [[["tab.new", { space: "s1" }]], [["workbench-tabs.open-file"]], [["space.new"]], [["overlay", "new"]], [["overlay", "open"]]]);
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
  assert.equal(app.revealed, 1);
  press("enter", { is_held: true });
  assert.deepEqual(app.log, [], "a held Enter runs nothing");
  press("enter");
  assert.deepEqual(did(), [["space.new"]], "the agent that is not installed has no stop");
  press("up");
  press("enter");
  assert.deepEqual(did(), [["tab.new", { space: "s1", argv: ["agent2"] }]]);
  press("home");
  press("up");
  press("enter");
  assert.deepEqual(did(), [["overlay", "open"]]);
});

test("the height has room for each agent, up to a limit", async () => {
  const height = async (count) => (await start(Array.from({ length: count }, (_, i) => agent(i + 1)))).menu.$h;
  const empty = await height(0);
  assert.equal(await height(3), empty + 2 * 24, "a line about no agents takes the place of the first one");
  assert.equal(await height(20), await height(12));
});

test("the saved list shows at once, and the new one replaces it for this machine", async () => {
  const saved = await start([agent(2)], { "new-menu.agents": { "": [agent(1)], vps: [agent(9)] } });
  assert.ok(find(saved.first, "agent1") && find(saved.menu, "agent2"));
  assert.deepEqual(app.shared["new-menu.agents"], { "": [agent(2)], vps: [agent(9)] });
  const failed = await start(Promise.reject(Error("offline")));
  assert.match(text(failed.menu), /Could not check installed agents/);
});

test("Codex starts through Workbench, with a row for each other account", async () => {
  for (const machine of [null, "vps"]) {
    const launcher = machine ? "workbench" : "/private/root/bin/workbench", codex = { ...agent(1), key: "codex", run: ["codex"] };
    const { first, menu } = await start([codex], { "new-menu.agents": { [machine ?? ""]: [codex] } }, machine, "codex\tcodex-home\ncodex\tcodex-work\n");
    const at = { on: machine, cwd: "/repo" };
    assert.deepEqual(app.listed, [[launcher, ["--list", "accounts"], at], [launcher, ["--list", "project-accounts"], at]]);
    first.$on_key_down({ key: "1", modifiers: none });
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here"], folder: "/repo" }]]);
    find(menu, "codex-work").$on_click();
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here", "--start", "codex-work"], folder: "/repo" }]]);
  }
});

const claude = { ...agent(1), name: "Claude", key: "claude", run: ["claude"] }, codex = { ...agent(2), name: "Codex", key: "codex", run: ["codex"] };
const list = "claude\tclaude-1\nclaude\tclaude-team\ncodex\tcodex-default\n";
const agents = (menu) => rows(menu).map(text).filter((row) => /Claude|Codex/.test(row));
const started = (id) => [["tab.new", { space: "s1", argv: ["/private/root/bin/workbench", "--here", ...(id ? ["--start", id] : [])], folder: "/repo" }]];

test("the account of the project comes first, and an older launcher has none", async () => {
  const { menu, press } = await start([claude, codex], {}, null, list, { stdout: "claude\tclaude-team\tready\n" });
  assert.deepEqual(agents(menu), ["Claude · team This project · 1", "Claude · 1 2", "Codex · default 3"]);
  press("1");
  assert.deepEqual(did(), started("claude-team"));
  press("2");
  assert.deepEqual(did(), started("claude-1"), "another account is one key away");
  const old = await start([claude], {}, null, list, { code: 1, stderr: "workbench: cannot use --list project-accounts. See workbench --help\n" });
  assert.deepEqual(agents(old.menu), ["Claude · 1 1", "Claude · team 2"]);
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
