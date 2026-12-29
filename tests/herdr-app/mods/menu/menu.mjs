#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, find, text } from "../../support/herdr.mjs";

// Draw the + menu, and use its rows and keys.
const app = {};
fakeHerdr(app, {
  props: () => ({ overlay: "o1" }), window: () => ({ platform: "macos" }), appHome: () => "/private/root/herdr-app",
  spaces: () => [{ id: "s1", active: true, machine: app.machine }], panes: () => [{ focused: true, cwd: "/repo" }],
  knownAgents: () => app.agents, keys: () => [{ section: "global", action: "tab.new", keys: "cmd-t" }],
  exec: async (...args) => { app.listed = args; return { code: 0, stdout: app.accounts }; },
  run: (...args) => { app.log.push(args); }, closeOverlay: (id) => { app.log.push(["close", id]); }, openOverlay: (spec) => { app.log.push(["overlay", spec.props.action]); },
});
const { default: NewMenu } = await import("../../../../herdr-app/mods/menu/main.js");

const agent = (n, installed = true) => ({ key: `agent${n}`, name: `Agent ${n}`, icon: "icons/agent.svg", tint: true, run: [`agent${n}`], installed });
const rows = (menu) => all(menu).filter((el) => el.$on_click);
const none = { control: false, platform: false, alt: false };
async function start(agents, shared = {}, machine = null, accounts = "") {
  Object.assign(app, { log: [], shared, machine, agents, accounts });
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
  assert.equal(await height(3), empty + 2 * 31, "a line about no agents takes the place of the first one");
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
    assert.deepEqual(app.listed, [launcher, ["--list", "accounts"], { on: machine }]);
    first.$on_key_down({ key: "1", modifiers: none });
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here"] }]]);
    find(menu, "codex-work").$on_click();
    assert.deepEqual(did(), [["tab.new", { space: "s1", argv: [launcher, "--here", "--start", "codex-work"] }]]);
  }
});
