#!/usr/bin/env node
// The menu of a session or a sub-agent, and the question before one closes.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

const app = {};
fakeHerdr(app, { agents: () => app.panes.filter((p) => p.status).map((p) => ({ address: p.terminal, pinned: p.pinned })) });
const { busyWith } = await import("../../../../herdr-app/shared/sessions/close.js");
const { closeSpace, renameSpace, sessionMenu } = await import("../../../../herdr-app/shared/sessions/menu.js");

const claude = { name: "Claude Code", key: "claude", agent: true };
/** A session in its own space, and a sub-agent without a pane. */
beforeEach(() => {
  for (const key of Object.keys(app)) delete app[key];
  Object.assign(app, {
    terminals: [{ address: "lead", state: "live", program: claude, status: "idle" }, { address: "kid", name: "docs", state: "live", parent: "lead", program: claude, status: "working" }],
    panes: [{ pane: "p1", tab: "t1", terminal: "lead", program: claude, status: "idle", title: "Fix login" }],
    spaces: [{ id: "s1", name: "aspen", tabs: [{ id: "t1" }] }],
    runs: [], overlays: [],
  });
});
/** What the yes of a question runs. */
const ends = (command) => JSON.parse(command.name.replace("workbench-tabs.end-now:", ""));
const labels = (address, list) => sessionMenu(address, list).map((group) => group.map((item) => item.label));
/** What an item does: the commands and the overlays. */
function choose(label, address = "lead", list = {}) {
  Object.assign(app, { runs: [], overlays: [] });
  sessionMenu(address, list).flat().find((item) => item.label === label).run({});
  return [...app.runs, ...app.overlays.map(({ mod, props }) => ({ mod, ...props }))];
}

test("the items fit the row: a session, a sub-agent with and without a pane, one in a split, and one on another computer", () => {
  const choices = ["Fork session…", "New session from a summary…", "Copy session ID"], split = ["Split right", "Split down"];
  assert.deepEqual(labels("lead"), [["Show", "Rename…", "Pin"], split, choices, ["Close session…", "Close space…"]]);
  assert.deepEqual(labels("kid"), [["Peek", "Open in a tab"], choices, ["End agent…"]]);
  app.panes.push({ pane: "p2", tab: "t1", terminal: "kid", program: claude, status: "working", pinned: true });
  assert.deepEqual(labels("kid"), [["Show", "Rename…", "Unpin"], [...split, "Move to its own tab", "Send back to parent"], choices, ["End agent…"]]);
  assert.deepEqual(labels("nobody"), []);

  Object.assign(app, { terminals: [{ address: "studio/a", state: "live", program: claude }], panes: [{ pane: "studio/p", tab: "studio/t", terminal: "studio/a", program: claude }], spaces: [{ id: "studio/s", name: "deploy", machine: "studio", tabs: [{ id: "studio/t" }] }] });
  assert.deepEqual(labels("studio/a"), [["Show", "Rename…", "Rename space…"], split, ["Copy session ID"], ["Close session…", "Close space…"]]);
});

test("a row that shows its sub-agents can hide them, and its list does it", () => {
  let toggled = 0;
  for (const [shown, label] of [[true, "Hide sub-agents"], [false, "Show sub-agents"]]) {
    const list = { kids: { shown, toggle: () => { toggled++; } } };
    assert.equal(labels("lead", list)[0].at(-1), label);
    assert.deepEqual(choose(label, "lead", list), []);
  }
  assert.equal(toggled, 2);
});

test("each item runs its command on the pane or the terminal of the row", () => {
  assert.deepEqual(choose("Show"), [["pane.focus", { pane: "p1" }]]);
  assert.deepEqual(choose("Pin"), [["terminal.pin", { terminal: "lead", pinned: true }]]);
  assert.deepEqual(choose("Split down"), [["pane.split", { direction: "down", pane: "p1" }]]);
  assert.deepEqual(choose("Peek", "kid"), [["terminal.peek", { terminal: "kid" }]]);
  assert.deepEqual(choose("Open in a tab", "kid"), [["terminal.keep", { terminal: "kid", place: "tab" }]]);
  app.panes.push({ pane: "p2", tab: "t1", terminal: "kid", program: claude, pinned: true, status: "idle" });
  assert.deepEqual(choose("Unpin", "kid"), [["terminal.pin", { terminal: "kid", pinned: false }]]);
  assert.deepEqual(choose("Move to its own tab", "kid"), [["workbench-tabs.own-tab:p2", {}]]);
  assert.deepEqual(choose("Send back to parent", "kid"), [["terminal.park", { terminal: "kid" }]]);
});

test("Rename asks with the name in the row, and changes the name that the row shows", () => {
  const [{ mod, title, value, command }] = choose("Rename…");
  assert.deepEqual([mod, title, value, command], ["prompt", "Rename “Fix login”", "Fix login", { name: "tab.rename", args: { id: "t1" } }]);
  app.panes = [{ pane: "p1", tab: "t0", terminal: "lead", program: claude, status: "idle" }, { pane: "p2", tab: "t1", terminal: "kid", name: "Docs", program: claude, status: "idle" }];
  assert.deepEqual(choose("Rename…", "kid")[0].command, { name: "pane.rename", args: { pane: "p2" } }, "a sub-agent never shows the name of its tab");
  app.overlays = [];
  renameSpace("s1");
  assert.deepEqual([app.overlays[0].props.title, app.overlays[0].props.command], ["Rename the space “aspen”", { name: "space.rename", args: { id: "s1" } }]);
});

test("the question before a session closes says what stops", () => {
  const resume = " “Resume a session…” can open it again.", detail = () => choose("Close session…")[0].detail;
  const [question] = choose("Close session…");
  assert.deepEqual([question.mod, question.title, question.verb, question.destructive, ends(question.command)], ["workbench-confirm", "Close “Fix login”?", "Close session", true, { terminal: "lead", named: ["kid:Claude Code"], pane: "p1" }]);
  assert.equal(question.detail, `It is idle. Its 1 sub-agent is busy.${resume}`);
  app.panes[0].status = "working";
  assert.equal(detail(), `It is working. Its 1 sub-agent is busy too.${resume}`);
  app.terminals.push({ address: "k2", state: "live", parent: "kid", program: claude, status: "working" }, { address: "k3", state: "live", parent: "lead", program: claude, status: "idle" });
  app.panes[0].status = "blocked";
  assert.equal(detail(), `It waits for you. Its 2 sub-agents are busy. Its 1 idle sub-agent ends with it.${resume}`, "one that a sub-agent started ends too");
  app.panes[0] = { ...app.panes[0], status: null, program: { name: "OpenCode", key: "opencode", agent: true } };
  app.terminals.splice(1, 3, { address: "server", name: "vite", state: "live", parent: "lead", program: { name: "node" } });
  assert.deepEqual([detail(), choose("Close session…")[0].lines], ["It has not reported its state.", ["vite is running"]], "nothing promises that a tool without this can resume");
});

test("a program without an agent is named before it stops, and an idle shell closes at once", () => {
  Object.assign(app, { terminals: [{ address: "sh", state: "live" }], panes: [{ pane: "p1", tab: "t1", terminal: "sh", status: null, title: "npm run dev", program: { name: "npm" } }] });
  const [question] = choose("Close session…", "sh");
  assert.deepEqual([question.title, question.detail, question.lines], ["Close “npm run dev”?", "This stops what runs there.", ["npm, “npm run dev”, is running"]]);
  assert.deepEqual(ends(question.command), { terminal: "sh", named: ["sh:npm"], pane: "p1" });
  app.panes[0].program = { name: "zsh", shell: true };
  assert.deepEqual(choose("Close session…", "sh"), [["pane.close", { pane: "p1" }]]);
});

test("a yes for one turn of a sub-agent does not count for its next one", () => {
  app.terminals[1].turn = 0;
  const { named } = ends(choose("End agent…", "kid")[0].command);
  app.terminals[1].turn = 1;
  assert.deepEqual([named, busyWith("kid")], [["kid:Claude Code:0"], ["kid:Claude Code:1"]]);
});

test("the question before a sub-agent ends uses its own state and ends only its terminal", () => {
  const [question] = choose("End agent…", "kid");
  assert.deepEqual([question.title, question.detail, question.verb, ends(question.command)], ["End “docs”?", "It is working.", "End agent", { terminal: "kid", named: ["kid:Claude Code"] }]);
  app.terminals[1].status = "error";
  assert.equal(choose("End agent…", "kid")[0].detail, "It waits for you.");
});

test("the question before a space closes names its tabs and work, and an empty space closes at once", () => {
  app.panes[0].status = "working";
  const [question] = choose("Close space…");
  assert.equal(question.title, "Close the space of “Fix login”?");
  assert.match(question.detail, /^The space “aspen” closes with its only tab\. This stops what runs there\./);
  assert.deepEqual(question.lines, ["Claude Code, “Fix login”, is working", "1 sub-agent of Claude Code is busy"]);
  const [name, args] = [question.command.name.split(":", 1)[0], JSON.parse(question.command.name.slice(question.command.name.indexOf(":") + 1))];
  assert.deepEqual([name, args], ["workbench-tabs.close-now", { ids: ["t1"], named: ["lead:Claude Code", "kid:Claude Code"], space: "s1" }]);
  Object.assign(app, { overlays: [], runs: [], spaces: [{ id: "s2", name: "empty", tabs: [] }] });
  closeSpace("s2", "empty", false);
  closeSpace("gone", "gone");
  assert.deepEqual([app.runs, app.overlays], [[["space.close", { id: "s2" }]], []]);
});

test("the list hears of each overlay before it opens, or the keyboard would stay on the closed popup", async () => {
  const id = "00000000-0012-0034-0056-000000000001";
  app.exec = async () => ({ code: 0, stdout: JSON.stringify({ live: [{ id, profile: "claude-1" }] }) });
  Object.assign(app.terminals[0], { foreground: { pid: 42 } });
  app.panes[0].cwd = "/repo";
  const before = [], opening = () => before.push(app.overlays.length);
  for (const label of ["Rename…", "Close session…", "Close space…"]) choose(label, "lead", { opening });
  assert.deepEqual(before.splice(0), [0, 0, 0]);
  choose("Show", "lead", { opening });
  assert.deepEqual(before, []);
  let task;
  app.overlays = [];
  sessionMenu("lead", { opening }).flat().find((item) => item.label === "Fork session…").run({ spawn: (body) => { task = body({}); } });
  await task;
  const [{ mod, kind, props }] = app.overlays;
  assert.deepEqual([before, mod, kind, props], [[0], "workbench-start", "popup", { step: "fork", folder: "/repo", session: { id, profile: "claude-1", title: "Fix login" } }]);
});
