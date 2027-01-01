#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { choices, logsOut, removalText, removedText } from "../../../../../herdr-app/mods/accounts/model/removal.js";

const DIR = "~/.claude";
const facts = (more = {}) => ({ status: "ready", email: "", seen: "1 ", sessions: 2, size: "4 KB", answers: ["keep", "delete"], users: [], ...more });
/** The question, and the answers in their order. */
const step = (more, tool = "claude", name = "claude-a") => { const f = facts(more); return [removalText(tool, f, name, DIR), choices(tool, f, "").map((c) => c.act)]; };
const QUESTION = "Keep the session history, so that you can reconnect this account later?";

test("the step offers only the answers that Workbench allows, and the first one never starts a deletion", () => {
  assert.deepEqual(step(), [QUESTION, ["keep", "delete", "cancel"]]);
  assert.deepEqual(step({ answers: ["keep"] }), [`${QUESTION} Its history cannot be deleted here, because this system has no Trash.`, ["keep", "cancel"]]);
  assert.deepEqual(step({ status: "removed", answers: ["delete"] }), ["Delete the session history of claude-a?", ["cancel", "delete"]]);
  assert.deepEqual(step({ status: "removed", answers: [] }), ["Its history cannot be deleted here, because this system has no Trash.", ["cancel"]]);
  assert.deepEqual([choices("claude", null, ""), choices("claude", null, "No").map((c) => c.act)], [[], ["again", "cancel"]]);
});

test("a removal that stopped goes on only with its first answer", () => {
  for (const [answer, hint] of [["keep", "The history stays on this computer"], ["delete", "The history goes to the Trash"]]) {
    assert.deepEqual(step({ status: "removing", answers: [answer] }), ["This removal did not finish. Finish it now?", [answer, "cancel"]]);
    assert.deepEqual([choices("claude", facts({ status: "removing", answers: [answer] }), "")[0]].map((c) => [c.label, c.hint]), [["Finish removal", hint]]);
  }
});

test("a program that has the account open stands in the way, and the user can go to its session", () => {
  const claude = { name: "claude", pid: 7 }, codex = { name: "codex", pid: 9 };
  assert.deepEqual(step({ users: [claude] }), ["Claude Code (process 7) uses claude-a. Close it, then check again.", ["again", "cancel"]]);
  assert.equal(step({ users: [claude, codex, { name: "node", pid: 12 }] })[0],
    "3 programs use claude-a: Claude Code (process 7), Codex (process 9) and node (process 12). Close them, then check again.");
  const open = facts({ users: [{ ...claude, title: "Fix rounding", pane: "p1" }, codex] });
  assert.equal(removalText("claude", open, "claude-a", DIR), "2 programs use claude-a: Claude Code in “Fix rounding” and Codex (process 9). Close them, then check again.");
  assert.deepEqual(choices("claude", open, "").map(({ label, pane }) => [label, pane]), [["Check again", undefined], ["Show “Fix rounding”", "p1"], ["Cancel", undefined]]);
});

test("a folder of the user only goes out of Workbench, and the step says that it stays", () => {
  const mine = facts({ size: "", answers: ["unlink"] });
  assert.deepEqual(step({ answers: ["unlink"] }), ["Remove claude-a from Workbench? ~/.claude is your own folder. It stays where it is, and nothing in it changes.", ["unlink", "cancel"]]);
  assert.deepEqual([logsOut("claude", mine), logsOut("claude", facts()), logsOut("agy", facts())], [false, true, false]);
  assert.equal(removedText("claude", "unlink"), "Your folder stays, with its login and history.");
});

test("the note after a removal says what is still there", () => {
  assert.equal(removedText("claude", "delete", "could not delete the cache\nthe login of an old copy stays"), "Its history is in the Trash. Could not delete the cache. The login of an old copy stays.");
});

test("a setup of the other tools that did not finish has no history and no logout", () => {
  const setup = (more) => [step(more, "agy", "agy-default")[0], choices("agy", facts(more), "").map((c) => c.hint ? `${c.label}: ${c.hint}` : c.label)];
  assert.deepEqual(setup({ status: "pending", answers: ["delete"] }), ["Remove agy-default? Its setup did not finish. Workbench logs nothing out.", ["Cancel", "Delete folder: Moves to the Trash"]]);
  assert.deepEqual(setup({ status: "pending", answers: [] }), ["Its folder cannot be deleted here, because this system has no Trash.", ["Cancel"]]);
  assert.deepEqual(setup({ status: "removing", answers: ["delete"] }), ["This removal did not finish. Finish it now?", ["Finish removal: The folder goes to the Trash", "Cancel"]]);
});
