#!/usr/bin/env node
// The menu choices of a session, and the lookup of the one that a terminal has now.
import assert from "node:assert/strict";
import test from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

const herdr = fakeHerdr();
const { chooseSession, sessionChoices } = await import("../../../../herdr-app/shared/sessions/fork.js");
const id = "00000000-0012-0034-0056-000000000001";

/** What one choice in the menu of the terminal `address` does. */
async function choose(action, { address = "t1", live = [{ id, profile: "codex-default" }], key = "codex", pane = true, layout = "ready", cwd = "/repo" } = {}) {
  const done = { opened: [], notes: [], calls: [], copied: [] };
  const program = { key };
  Object.assign(herdr, {
    machines: () => [{ name: null, layout }, { name: "studio", layout }], appHome: () => "/my home/herdr-app", agents: () => [], run() {},
    terminals: () => [{ address, program, cwd: cwd && "/start", foreground: { pid: 42 }, labels: { "workbench.session": `codex-default:${id}:43` } }],
    panes: () => (pane ? [{ terminal: address, program, cwd }] : []),
    notify: (note) => done.notes.push(note),
    exec: async (command, args, { on }) => { done.calls.push({ command, on, ...JSON.parse(args.at(-1)) }); return { code: 0, stdout: JSON.stringify({ live }) }; },
  });
  let task;
  const late = { write_to_clipboard: (text) => done.copied.push(text) };
  const cx = { spawn(body) { task = body(late); } };
  chooseSession(cx, address, "Fix login", action, (props) => done.opened.push(props));
  await task;
  return done;
}

test("only a session of the four tools has choices, and one on another machine only its ID", () => {
  const actions = (program, remote) => sessionChoices(program, remote).map(({ action }) => action);
  for (const key of ["claude", "codex", "antigravity", "agy", "grok"]) {
    assert.deepEqual(actions(key, false), ["fork", "summary", "copy-id"], key);
    assert.deepEqual(actions(key, true), ["copy-id"], key);
  }
  for (const key of ["zsh", "opencode", undefined]) assert.deepEqual(actions(key, false), [], key);
});

test("a fork and a summary open the start popup with the session of this moment", async () => {
  for (const step of ["fork", "summary"]) {
    const { opened, calls, notes } = await choose(step);
    assert.deepEqual(opened, [{ step, folder: "/repo", session: { id, profile: "codex-default", title: "Fix login" } }]);
    assert.deepEqual(calls, [{ command: "/usr/bin/python3", on: null, op: "identify", live: [{ terminal: "t1", tool: "codex", pid: 42, cwd: "/repo", label: `codex-default:${id}:43` }] }], "the label names the process that has the session, such as below the one that made a new worktree");
    assert.deepEqual(notes, []);
  }
  assert.equal((await choose("fork", { key: "antigravity", pane: false })).calls[0].live[0].tool, "agy", "a terminal with no pane, by the tool's name in Workbench");
});

test("the ID goes to the clipboard, also from another machine", async () => {
  for (const [address, on] of [["t1", null], ["studio/t1", "studio"]]) {
    const { copied, calls, notes, opened } = await choose("copy-id", { address });
    assert.deepEqual([copied, calls[0].on, notes, opened], [[id], on, [{ title: "Session ID copied", body: id, level: "success", timeout: 2500 }], []]);
  }
});

test("a session with no proven ID starts nothing, copies nothing and says why", async () => {
  for (const live of [[], [{ id: "", profile: "" }], [{ id, profile: "" }], [{ profile: "codex-default" }]]) {
    for (const [action, title] of [["fork", "Cannot start from this session"], ["copy-id", "Cannot copy the session ID"]]) {
      const { opened, copied, notes } = await choose(action, { live });
      assert.deepEqual([opened, copied, notes.length, notes[0].title, notes[0].level], [[], [], 1, title, "error"]);
      assert.match(notes[0].body, /cannot tell which session/);
    }
  }
  const lost = await choose("fork", { cwd: "" });
  assert.deepEqual([lost.opened, lost.notes[0].body], [[], "Workbench cannot tell the folder of this session."]);
  assert.deepEqual((await choose("copy-id", { cwd: "" })).copied, [id]);
  const { notes } = await choose("copy-id", { layout: "offline" });
  assert.equal(notes[0].body, "Machine offline.");
});
