#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { keyOf } from "../../../../herdr-app/mods/accounts/model/rows.js";
import { accountName } from "../../../../herdr-app/shared/tools.js";
import { find, texts } from "../../support/herdr.mjs";
import { broken, list as usual, other } from "./support/accounts.mjs";
import { CONNECTING, app, dialog, inTerminal, opened, plain, reply, settle, storage } from "./support/dialog.mjs";

const FACTS = "Keep history. Stays on this computer and uses 4 KB.";
const MINE = { source: "claude-mine", id: "claude-mine", folder: "/Users/me/.claude-mine", use: true };
const OLD = { source: "sideflow/codex-old", id: "codex-old", folder: "/old/codex-old/.codex", use: false };

test("a refresh and a late section keep the row that the user selected", async () => {
  const refresh = Promise.withResolvers(), tools = Promise.withResolvers();
  const d = await dialog({ ready: [plain("codex-default", 1)], on: { "list --refresh": () => refresh.promise }, agents: () => tools.promise });
  await d.key("down");
  refresh.resolve();
  await settle();
  assert.equal(d.spoken(), "Connect Codex account…");
  tools.resolve([{ key: "claude", installed: true }]);
  await settle();
  assert.equal(d.spoken(), "Connect Codex account…");
});

test("the age of the usage goes on while the dialog is open", async () => {
  const { now } = Date, d = await dialog({ ready: [plain("claude-default", now() / 1000 - 300)] });
  assert.match(d.text(), / 5m /);
  Date.now = () => now() + 60_000;
  try {
    d.run(() => app.every(d.cx));
    assert.match(d.text(), / 6m /);
  } finally { Date.now = now; }
});

test("the end of a removal leaves the cursor on the row that the user chose", async () => {
  const ends = Promise.withResolvers(), d = await dialog({ on: { remove: async (box) => { await ends.promise; box.others = { "claude-work": "removed" }; } } });
  await d.key("down", "delete", "enter", "escape");
  await d.goTo("Codex · default");
  ends.resolve();
  await settle();
  assert.match(d.text(), /claude-work@example\.com · 3 sessions/, "its history shows");
  assert.match(d.spoken(), /^Codex · default/);
  await d.key("delete");
  assert.equal(d.calls.at(-1), "removal codex-default");
});

test("the cursor stays on the account whose history was kept", async () => {
  const ends = Promise.withResolvers(), d = await dialog({ on: { remove: async (box) => { await ends.promise; box.others = { "claude-work": "removed" }; } } });
  await d.key("down", "delete", "enter", "escape");
  ends.resolve();
  await settle();
  assert.equal(d.spoken(), "Claude Code · work, claude-work@example.com, 3 sessions.");
});

test("if the chosen account goes away, Enter and Delete do nothing to another one", async () => {
  const ends = Promise.withResolvers(), d = await dialog({ others: { "claude-default": "pending" }, on: { remove: async (box) => { await ends.promise; box.ready = [plain("codex-default")]; } } });
  await d.goTo("Claude Code · work");
  await d.key("delete", "down", "enter", "escape");
  ends.resolve();
  await settle();
  assert.equal(d.spoken(), "Connect Claude Code account…");
  await d.key("delete", "enter");
  assert.deepEqual([d.calls, d.terminals(), app.open], [["removal claude-work", "remove claude-work delete 1 me@example.com"], [], true]);
});

test("the cursor does not go to another account by itself once the list shows", async () => {
  const refresh = Promise.withResolvers(), status = Promise.withResolvers();
  const d = await dialog({ ready: [plain("claude-default", 1), plain("claude-work", null, 2)], status: () => status.promise, on: { "list --refresh": () => refresh.promise } });
  assert.deepEqual([d.checked, d.spoken().split(",")[0]], [["claude-work"], "Claude Code · default"]);
  status.resolve(3);
  await settle();
  assert.match(d.text(), /Login expired\./);
  assert.match(d.spoken(), /^Claude Code · default/);
  d.others = { "claude-old": "pending" };
  refresh.resolve();
  await settle();
  assert.match(d.text(), /Setup not finished\./);
  assert.match(d.spoken(), /^Claude Code · default/);
});

test("the connect row of each tool starts a private login from the Workbench folder", async () => {
  for (const tool of ["claude", "codex", "agy", "grok"]) {
    const d = await dialog({ ready: [], agents: async () => [{ key: tool, installed: true }] }), named = tool === "claude" || tool === "codex";
    await d.key("enter");
    if (named) await d.type("work");
    assert.equal(app.commands[0][1].folder, "/Volumes/Test Disk/Private Workbench");
    assert.deepEqual(d.terminals(), [inTerminal("connect", tool, ...(named ? ["work"] : []))]);
  }
});

test("small account dialogs label usage periods on each row, including pools, and hide the introduction", async () => {
  const d = await dialog({ ready: usual }), at = (width, height) => { app.viewport = { width, height }; d.cx.notify(); return texts(d.view.render()); };
  const wide = at(620, 660), narrow = at(380, 240);
  app.viewport = undefined;
  assert.ok(wide.includes("5h") && wide.includes("week") && wide.includes("92%") && wide.some((text) => text.startsWith("Your accounts")));
  assert.ok(narrow.includes("week 92%") && narrow.includes("Gemini") && narrow.includes("week 0%"));
  assert.ok(!narrow.some((text) => text.startsWith("Your accounts")));
});

test("connect, retry, reconnect, finish and remove each work with the keyboard alone, and a screen reader gets a label", async () => {
  let d = await dialog();
  await d.key("down", "down");
  assert.equal(d.spoken(), "Connect Claude Code account…");
  await d.key("enter");
  assert.ok(d.elements().some((el) => el.$accessibility_label === "Name of the new Claude Code account"));
  const help = () => d.elements().find((el) => /ID for commands|lowercase/.test(el.$accessibility_label));
  assert.deepEqual([help().$role, help().$accessibility_label], ["status", "Shows as Claude Code · work. Its ID for commands is claude-work."]);
  await d.type("No");
  assert.equal(help().$role, "alert");
  await d.type("new");
  assert.deepEqual([d.terminals(), app.open], [[inTerminal("connect", "claude", "new")], false]);

  d = await dialog({ others: { "claude-work": "pending" } });
  assert.match(d.spoken(), /^Claude Code · work, .* Setup not finished\.$/);
  assert.equal(d.find("acc-login-claude-work").$accessibility_label, "Try again. Goes on with the setup of Claude Code · work (Enter)");
  await d.key("enter");
  assert.deepEqual(d.terminals(), [inTerminal("sign-in", "claude-work")]);
  assert.deepEqual([app.open, JSON.parse(storage.get(CONNECTING)).id], [false, "claude-work"], "the next dialog knows which login ran");

  const kept = { others: { "claude-old": "removed" } };
  d = await dialog(kept);
  await d.goTo("Claude Code, Kept history (1), closed");
  assert.ok(!d.text().includes("claude-old@example.com"));
  await d.key("enter", "down");
  assert.equal(d.spoken(), "Claude Code · old, claude-old@example.com, 3 sessions.");
  assert.equal(d.find("acc-login-claude-old").$accessibility_label, "Reconnect. Brings back Claude Code · old with its history (Enter)");
  assert.equal(d.find("acc-remove-claude-old").$accessibility_label, "Delete history. Asks before it deletes the history of Claude Code · old (Delete)");
  await d.key("enter");
  assert.deepEqual(d.terminals(), [inTerminal("sign-in", "claude-old")]);
  // The name step offers the same.
  d = await dialog(kept);
  await d.goTo("Connect Claude Code");
  await d.key("enter");
  app.keyboard.set_value("old");
  assert.match(d.text(), /Claude Code · old has kept history: claude-old@example\.com · 3 sessions/);
  assert.equal(d.find("acc-connect-login").$accessibility_label, "Reconnect. Brings back Claude Code · old with its history");
  await d.type("old");
  assert.deepEqual(d.terminals(), [inTerminal("sign-in", "claude-old")]);

  for (const key of ["delete", "backspace"]) {
    d = await dialog();
    await d.key("down");
    assert.equal(d.find("acc-remove-claude-work").$accessibility_label, "Remove. Asks before it removes Claude Code · work (Delete)");
    await d.key(key);
    assert.equal(d.spoken(), FACTS);
    await d.key("tab");
    assert.equal(d.spoken(), "Delete history. Moves to the Trash.");
    await d.key("up", "enter");
    assert.deepEqual(d.calls, ["removal claude-work", "remove claude-work keep 1 me@example.com"]);
  }

  d = await dialog({ others: { "claude-work": "removing" }, facts: { answers: ["keep"] } });
  await d.goTo("Claude Code · work");
  assert.match(d.spoken(), /Removal not finished\.$/);
  assert.equal(d.find("acc-login-claude-work").$accessibility_label, "Finish. Ends the removal of Claude Code · work (Enter)");
  await d.key("enter");
  assert.equal(d.spoken(), "Finish removal. The history stays on this computer.");
  await d.key("enter");
  assert.deepEqual(d.calls, ["wait claude-work", "removal claude-work", "remove claude-work keep 1 me@example.com"]);
});

test("a folder of the user becomes an account, with the keyboard alone", async () => {
  const using = Promise.withResolvers();
  const d = await dialog({ folders: [MINE, OLD], on: { use: async (box) => { await using.promise; box.ready.push(plain("claude-mine")); } } });
  await d.goTo("Use a folder that I have…");
  await d.key("enter");
  assert.equal(d.spoken(), "Claude Code · mine. ~/.claude-mine.");
  assert.match(d.text(), /changes nothing in it/);
  assert.ok(!d.text().includes("Codex · old"), "a folder that cannot stay where it is");
  await d.key("enter", "enter");
  assert.match(d.text(), /Adding Claude Code · mine…/);
  assert.deepEqual([d.spoken(), d.calls], ["", ["folders", "use claude-mine"]], "it starts once");
  using.resolve();
  await settle();
  assert.match(d.spoken(), /^Claude Code · mine, .* Connected\.$/);
  assert.deepEqual([d.keyboard(), app.toasts.map(({ title }) => title)], ["workbench-accounts", ["Claude Code · mine is added"]]);
});

test("Use says why the script refused, and reads the folders again on request", async () => {
  let fails = true;
  const d = await dialog({ folders: [MINE], on: {
    use: () => reply(undefined, 1, "workbench: /Users/me/.claude-mine has no login. Sign in with claude first"), folders: () => fails && reply(undefined, 1, "workbench: Unsafe folder"),
  } });
  await d.goTo("Use a folder");
  await d.key("enter");
  assert.match(d.text(), /Cannot look for folders Unsafe folder\./);
  fails = false;
  await d.key("enter", "enter");
  assert.match(d.text(), /Cannot use this folder \/Users\/me\/\.claude-mine has no login\. Sign in with claude first\./);
  assert.match(d.spoken(), /^Claude Code · mine/, "the user can try again");
  await d.key("escape");
  assert.deepEqual([d.spoken(), d.keyboard()], ["Use a folder that I have…", "workbench-accounts"]);
});

test("Import starts in a terminal, which can ask for the settings", async () => {
  const d = await dialog({ folders: [MINE, OLD] });
  await d.goTo("Import a history…");
  await d.key("enter", "down");
  assert.equal(d.spoken(), "Codex · old. /old/codex-old/.codex.");
  assert.match(d.text(), /Settings and logins stay behind/);
  await d.key("enter");
  assert.deepEqual([app.commands[0][1].name, d.terminals(), app.open], ["Import Codex · old", [inTerminal("import", "sideflow/codex-old")], false]);
  const none = await dialog();
  await none.goTo("Import a history…");
  await none.key("enter", "enter");
  assert.match(none.text(), /Workbench found no other folder/);
  assert.equal(app.open, true);
});

test("the folders are those of the last look, in whatever order the answers come", async () => {
  const looks = [], d = await dialog({ on: { folders: () => { const look = Promise.withResolvers(); looks.push(look); return look.promise; } } });
  for (const leave of ["escape", "down"]) {
    await d.goTo("Import a history");
    await d.key("enter", leave);
  }
  looks[1].resolve(reply([MINE, OLD]));
  await settle();
  await d.key("down");
  looks[0].resolve(reply([MINE]));
  await settle();
  assert.equal(d.view.folders.sources.length, 2);
  assert.match(d.spoken(), /^Codex · old/);
});

test("the name step follows each letter and the keyboard", async () => {
  const d = await dialog({ others: { "claude-old": "removed" } });
  await d.goTo("Connect Claude Code");
  await d.key("enter");
  const field = app.keyboard;
  assert.match(d.text(), /Shows as Claude Code · work/);
  field.type("old", d.cx);
  assert.match(d.text(), /Claude Code · old has kept history/);
  field.type("No", d.cx);
  await d.click("acc-connect-login");
  assert.match(d.text(), /lowercase/);
  field.type("new", d.cx);
  assert.match(d.text(), /Shows as Claude Code · new/);
  for (const move of ["blur", "focus"]) {
    field[move]();
    d.view.render();
  }
  await d.click("dialog-back");
  assert.equal(d.spoken(), "Connect Claude Code account…");
});

test("each click of a step shows at once, and so does each late answer", async () => {
  let wait;
  const late = () => (wait = Promise.withResolvers()).promise, answer = async (value) => { wait.resolve(value); await settle(); };
  let d = await dialog({ folders: [MINE], on: { folders: late, use: late } });
  await d.click("acc-/use");
  assert.match(d.text(), /Looking for folders…/);
  await answer(reply(undefined, 1, "workbench: Unsafe folder"));
  assert.match(d.text(), /Cannot look for folders/);
  await d.click("acc-choice-again");
  assert.match(d.text(), /Looking for folders…/);
  await answer();
  await d.click("acc-choice-claude-mine");
  assert.match(d.text(), /Adding Claude Code · mine…/);
  await answer(reply(undefined, 1, "workbench: It has no login"));
  assert.match(d.text(), /Cannot use this folder It has no login\./);

  d = await dialog({ on: { removal: late, remove: late } });
  d.view.hover("claude-work", true, d.cx);
  await d.click("acc-remove-claude-work");
  assert.match(d.text(), /Checking the account…/);
  await answer();
  assert.match(d.text(), /The history stays|Keep history/);
  await d.click("acc-choice-delete");
  assert.match(d.text(), /Removing Claude Code · work…/);
  await answer(reply(undefined, 1, "workbench: Its login is still there"));
  assert.match(d.text(), /Cannot remove Claude Code · work Its login is still there\./);

  // A removal that an earlier dialog started, a refresh, and the age of the usage.
  d = await dialog({ others: { "claude-work": "removing" }, ready: [plain("claude-default", 1), plain("claude-work")], on: { wait: late, "list --refresh": () => new Promise(() => {}) } });
  assert.match(d.text(), /Removing…/);
  d.others = {};
  await answer();
  assert.doesNotMatch(d.text(), /Removing…/);
  assert.ok(d.elements().some((el) => el.$accessibility_label === "Refreshing"));
});

test("the keyboard goes into a step and back to what opened it", async () => {
  const d = await dialog();
  await d.key("down");
  // The button itself, which Tab reaches.
  d.find("acc-remove-claude-work").$track_focus.focus();
  assert.equal(d.keyboard(), "acc-remove-claude-work");
  await d.click("acc-remove-claude-work");
  assert.deepEqual([d.keyboard(), d.spoken()], ["workbench-accounts", FACTS]);
  await d.key("escape");
  assert.deepEqual([d.keyboard(), /^Claude Code · work/.test(d.spoken())], ["acc-remove-claude-work", true]);
  // From the row, it goes back to the row.
  app.keyboard = d.view.handle;
  await d.key("delete", "escape");
  assert.equal(d.keyboard(), "workbench-accounts");
  // After a removal the button can be another one, which a second Enter must not press.
  d.find("acc-remove-claude-work").$track_focus.focus();
  await d.click("acc-remove-claude-work");
  d.others = { "claude-work": "removed" };
  await d.key("enter");
  assert.deepEqual([d.keyboard(), d.find("acc-claude-work").$aria_selected], ["workbench-accounts", true]);
  await d.goTo("Connect Claude Code");
  await d.key("enter");
  assert.equal(app.keyboard, d.view.connect.inputs.claude);
  await d.key("escape");
  assert.deepEqual([d.keyboard(), d.spoken()], ["workbench-accounts", "Connect Claude Code account…"]);
});

test("the dialog takes the keyboard once more after it opens, but never from the user", async () => {
  const d = await dialog();
  app.keyboard = null;
  app.timers[0](d.cx);
  assert.equal(d.keyboard(), "workbench-accounts");
  await d.key("tab");
  app.keyboard = "a button";
  app.timers[0](d.cx);
  assert.equal(app.keyboard, "a button");
});

test("only a new Enter on an answer starts a removal, and it starts once", async () => {
  const ends = Promise.withResolvers(), d = await dialog({ on: { remove: () => ends.promise } }), { removal } = d.view;
  // A held key opens nothing.
  await d.key("down", "delete held");
  assert.equal(removal.step, null);
  // Enter before the question shows, held from there on, and on another button.
  d.view.render();
  for (const key of ["delete", "enter"]) d.view.onKey({ key, keystroke: key }, d.cx);
  await settle();
  await d.key("enter held", "enter held");
  app.keyboard = "the Esc button";
  await d.key("enter");
  assert.deepEqual(d.calls, ["removal claude-work"]);
  // An arrow gives the keyboard back to the answers.
  await d.key("down", "down");
  assert.equal(d.spoken(), "Cancel");
  await d.key("enter");
  assert.deepEqual([removal.step, d.calls.length], [null, 1]);
  await d.key("delete", "escape");
  assert.deepEqual([removal.step, d.calls.length, app.open], [null, 2, true]);

  await d.key("delete", "down");
  const answer = d.find("acc-choice-delete");
  await d.key("enter", "enter");
  answer.$on_click({}, d.cx);
  assert.deepEqual(d.calls.slice(3), ["remove claude-work delete 1 me@example.com"]);
  assert.match(d.text(), /Removing Claude Code · work…/);
  assert.equal(d.spoken(), "");
  // The list shows the removal too, with no button, and no refresh starts.
  await d.key("escape", "enter", "delete");
  assert.match(d.text(), /Removing…/);
  assert.match(d.spoken(), /^Claude Code · work, .* Removing\.$/);
  assert.equal(d.find("acc-remove-claude-work"), undefined);
  d.ready = [plain("claude-default", 1)];
  ends.resolve();
  await settle();
  assert.equal(d.calls.length, 4);
  assert.deepEqual(app.toasts.map((toast) => [toast.title, toast.body]), [["Claude Code · work is removed", "Its history is in the Trash."]]);
});

test("a removal goes on when the dialog closes, tells its end, and Spaces forgets the closed sessions", async () => {
  for (const [code, title] of [[0, "Claude Code · work is removed"], [1, "Cannot remove Claude Code · work"]]) {
    const ends = Promise.withResolvers(), d = await dialog({ on: { remove: () => ends.promise } });
    await d.key("down", "delete", "enter", "escape", "escape");
    assert.equal(app.open, false);
    ends.resolve(reply(undefined, code, "workbench: The login is still there"));
    await settle();
    assert.deepEqual([app.toasts.map((toast) => toast.title), app.commands], [[title], code ? [] : [["workbench-spaces.forget:claude-work", undefined]]]);
  }
});

test("a folder of the user goes out of Workbench with its own answer, and the step says that it stays", async () => {
  const d = await dialog({ ready: [{ ...plain("claude-mine"), home: MINE.folder }], facts: { answers: ["unlink"], size: "" } });
  await d.key("delete");
  assert.match(d.text(), /~\/\.claude-mine is your own folder\. It stays where it is, and nothing in it changes\./);
  assert.doesNotMatch(d.text(), /logs the account out/);
  assert.equal(d.spoken(), "Stop using it here. Your folder stays, with its login and history.");
  await d.key("enter");
  assert.deepEqual([d.calls, app.commands, app.toasts.map((toast) => toast.body)],
    [["removal claude-mine", "remove claude-mine unlink 1 me@example.com"], [["workbench-spaces.forget:claude-mine", undefined]], ["Your folder stays, with its login and history."]]);
});

test("the Remove step reads the account after the refresh, checks again on request and shows why a removal failed", async () => {
  const refresh = Promise.withResolvers();
  const d = await dialog({ ready: [plain("claude-default", 1), plain("claude-work", 1)], facts: { users: [{ name: "claude", pid: 7 }] }, on: {
    "list --refresh": () => refresh.promise, remove: (box) => { box.others = { "claude-work": "removing" }; return reply(undefined, 1, "workbench: Insights could not count the last sessions\nworkbench: Its login is still there. Try again.\n"); },
  } });
  await d.key("down", "delete");
  assert.match(d.text(), /Waiting for the usage refresh to end/);
  assert.deepEqual(d.calls, []);
  refresh.resolve();
  await settle();
  assert.match(d.text(), /Claude Code \(process 7\) uses Claude Code · work\. Close it, then check again\./);
  assert.equal(d.find("acc-choice-keep"), undefined);
  d.facts = {};
  await d.key("enter", "enter");
  assert.deepEqual(d.calls, ["removal claude-work", "removal claude-work", "remove claude-work keep 1 me@example.com"]);
  assert.match(d.text(), /Cannot remove Claude Code · work Its login is still there\. Try again\./);
  assert.deepEqual([app.toasts, app.commands], [[], []]);
  d.facts = { answers: ["delete"] };
  await d.key("enter");
  assert.equal(d.spoken(), "Finish removal. The history goes to the Trash.");
  await d.key("escape");
  assert.match(d.spoken(), /Removal not finished\.$/);
  // The refresh of another account does not delay it.
  const other = await dialog({ ready: [plain("claude-default", 1), plain("claude-work")], on: { "list --refresh": () => new Promise(() => {}) } });
  await other.key("down", "delete");
  assert.equal(other.spoken(), FACTS);
});

for (const [what, before, act, after] of [
  ["a deleted account", ["claude-default", "claude-work"], async (d) => { await d.goTo("Claude Code · work"); await d.view.accounts.load(d.cx); }, ["claude-default"]],
  ["a new account", ["claude-default"], (d) => d.view.accounts.load(d.cx), ["claude-default", "claude-new"]],
]) test(`the answer of a refresh that began before a change does not undo it: ${what}`, async () => {
  const refresh = Promise.withResolvers(), old = before.map((id) => plain(id, 1));
  const d = await dialog({ ready: old, on: { "list --refresh": () => refresh.promise } });
  assert.ok(d.view.accounts.refreshing);
  d.ready = after.map((id) => plain(id));
  await act(d);
  refresh.resolve(reply(old));
  await settle();
  assert.deepEqual([d.view.accounts.list.map((a) => a.id), d.view.accounts.refreshing], [after, null]);
});

test("the list is that of the last read, in whatever order the answers come", async () => {
  const d = await dialog(), reads = [];
  d.on.list = () => { const read = Promise.withResolvers(); reads.push(read); return read.promise; };
  const { accounts } = d.view, loads = [accounts.load(d.cx), accounts.load(d.cx)];
  reads[1].resolve(reply([plain("codex-new")]));
  await settle();
  reads[0].resolve(reply(undefined, 1, "workbench: Cannot read the folder"));
  await Promise.all(loads);
  assert.deepEqual([accounts.list.map((a) => a.id), accounts.failed], [["codex-new"], ""]);
  // A read that a refresh overtook has no newer usage.
  const slow = accounts.load(d.cx), refresh = Promise.withResolvers();
  d.on["list --refresh"] = () => refresh.promise;
  accounts.list = [plain("codex-new", 1)];
  accounts.refresh(d.cx, () => {});
  refresh.resolve(reply([plain("codex-new", 7)]));
  await settle();
  reads[2].resolve(reply([plain("codex-new", 1)]));
  await slow;
  assert.equal(accounts.list[0].saved, 7);
});

test("a removal that left something says what, as a warning", async () => {
  const d = await dialog({ on: { remove: () => reply(undefined, 0, "workbench: could not delete all handoffs of claude-work: /tmp/a\n") } });
  await d.key("down", "delete", "enter");
  assert.deepEqual(app.toasts, [{ level: "warning", title: "Claude Code · work is removed", body: "Its history is kept. Could not delete all handoffs of claude-work: /tmp/a." }]);
});

test("an account that no session may use shows why, and only a record of a folder of the user can go", async () => {
  const gone = broken("claude-mine", "The folder /Users/me/.claude-mine is gone", "/Users/me/.claude-mine"), unsafe = broken("codex-work", "/x/accounts/codex-work must be your own directory with mode 0700");
  const d = await dialog({ ready: [plain("claude-default"), gone, unsafe], facts: { answers: ["unlink"], size: "", sessions: 0 } });
  await d.goTo("Claude Code · mine");
  assert.equal(d.spoken(), "Claude Code · mine, Cannot read this account. The folder ~/.claude-mine is gone.");
  assert.match(d.text(), /The folder ~\/\.claude-mine is gone\./);
  await d.key("delete");
  assert.equal(d.spoken(), "Stop using it here. Your folder stays, with its login and history.");
  await d.key("escape");
  await d.goTo("Codex · work");
  assert.match(d.text(), /codex-work must be your own directory with mode 0700\./);
  await d.key("delete", "enter");
  assert.deepEqual([d.view.removal.step, d.find("acc-remove-codex-work"), d.calls, d.terminals()], [null, undefined, ["removal claude-mine"], []]);
});

test("a session that has the account open shows by its name, and a choice goes to its pane", async () => {
  Object.assign(app, {
    terminals: [{ address: "vps/t1", machine: "vps", foreground: { pid: 7 } }, { address: "t1", foreground: { pid: 7 } }],
    panes: [{ pane: "p0", terminal: "vps/t1", title: "On another computer" }, { pane: "p1", terminal: "t1", title: "Fix rounding" }],
  });
  const d = await dialog({ facts: { users: [{ name: "claude", pid: 7 }] } });
  await d.key("down", "delete", "down", "enter");
  Object.assign(app, { terminals: [], panes: [] });
  assert.deepEqual([app.open, app.commands], [false, [["pane.focus", { pane: "p1" }]]]);
});

test("a list that cannot load says why and loads again on request, and the keyboard stays in the dialog", async () => {
  const d = await dialog({ ready: null }), alert = d.elements().find((el) => el.$role === "alert");
  assert.equal(alert.$accessibility_label, "Cannot read the accounts. Cannot read the folder.");
  d.ready = [plain("claude-work")];
  app.keyboard = "the button";
  await d.click("try-again");
  assert.match(d.spoken(), /^Claude Code · work/);
  assert.equal(d.keyboard(), "workbench-accounts");
  d.ready = null;
  await d.view.accounts.load(d.cx);
  assert.equal(d.find("acc-refresh").$disabled, false);
  d.ready = [plain("codex-default")];
  await d.key("ctrl-r");
  assert.match(d.spoken(), /^Codex · default/);
});

test("one line shows while the accounts load, and the tools say when they have none", async () => {
  const d = opened({ ready: [], agents: async () => [{ key: "claude", installed: true }, { key: "codex", installed: true }] });
  assert.equal(d.text().match(/Loading accounts…/g).length, 1);
  await settle();
  assert.equal(d.text().match(/No accounts yet/g).length, 2);
  assert.doesNotMatch(d.text(), /updated|Loading/);
  assert.match((await dialog({ ready: [], agents: async () => [] })).text(), /No tool is installed/);
});

test("another view opens the name step of a tool, which waits for the list", async () => {
  const d = opened({ connect: "claude" });
  app.keyboard.set_value("work");
  app.keyboard.emit("submit", d.cx);
  assert.deepEqual([d.terminals(), d.find("acc-connect-login").$disabled], [[], true]);
  await settle();
  await d.type("work");
  assert.match(d.text(), /Claude Code · work already exists/);
  await d.key("escape");
  assert.match(d.spoken(), /^Claude Code · work/);
  const grok = await dialog({ connect: "grok" });
  assert.deepEqual([grok.terminals(), app.open], [[inTerminal("connect", "grok")], false]);
  assert.match((await dialog({ connect: "other" })).spoken(), /^Claude Code · default/);
});

test("the item of an account has its buttons, and that of agy its login only for the cursor or the pointer", async () => {
  const d = await dialog({ ready: [plain("claude-default"), plain("agy-default")], others: { "claude-work": "pending" } });
  assert.ok(find(d.find("acc-claude-work"), "acc-login-claude-work"));
  assert.equal(d.find("acc-login-agy-default"), undefined);
  d.find("acc-agy-default").$on_hover(true, d.cx);
  assert.match(d.find("acc-login-agy-default").$accessibility_label, /^Log in again\./);
  d.find("acc-agy-default").$on_hover(false, d.cx);
  await d.click("acc-agy-default");
  assert.ok(d.find("acc-login-agy-default"));
  await d.key("enter");
  assert.deepEqual(d.terminals(), [inTerminal("sign-in", "agy-default")]);
});

test("a kept history is reported as kept, also when the list cannot load after the removal", async () => {
  const d = await dialog({ on: { remove: (box) => { box.ready = null; } } });
  await d.key("down", "delete", "enter");
  assert.deepEqual([d.calls.at(-1), app.toasts.map((toast) => toast.body)], ["remove claude-work keep 1 me@example.com", ["Its history is kept."]]);
});

test("a window that opens during a removal shows it until the removal ends", async () => {
  const waits = Promise.withResolvers(), d = await dialog({ others: { "claude-work": "removing" }, on: { wait: () => waits.promise } });
  assert.match(d.text(), /Removing…/);
  assert.equal(d.find("acc-login-claude-work"), undefined);
  Object.assign(d, { ready: [plain("claude-default")], others: { "claude-work": "removed" } });
  waits.resolve();
  await settle();
  assert.match(d.text(), /Kept history \(1\)/);
  assert.doesNotMatch(d.text(), /Removing/);
});

test("an agy account has no Remove, and the default Claude Code account has one", async () => {
  const d = await dialog({ ready: [plain("claude-default"), plain("agy-default")] });
  await d.key("down", "down");
  assert.match(d.spoken(), /^Antigravity · default/);
  await d.key("delete");
  assert.deepEqual([d.view.removal.step, d.find("acc-remove-agy-default"), d.calls], [null, undefined, []]);
  await d.key("up", "up", "delete");
  assert.deepEqual(d.calls, ["removal claude-default"]);
});

test("a setup of agy or Grok that did not finish can be removed, and nothing says that it logs out", async () => {
  for (const id of ["agy-default", "grok-default"]) {
    const d = await dialog({ ready: [], others: { [id]: "pending" }, facts: { answers: ["delete"] } });
    assert.equal(d.find(`acc-remove-${id}`).$accessibility_label, `Remove. Asks before it removes ${accountName(other(id).tool, id)} (Delete)`);
    await d.key("delete");
    assert.equal(d.spoken(), "Cancel");
    assert.doesNotMatch(d.text(), /logs the account out|history/);
    await d.key("down", "enter");
    assert.deepEqual(d.calls, [`removal ${id}`, `remove ${id} delete 1 me@example.com`]);
    assert.deepEqual(app.toasts.map((toast) => toast.body), ["Its folder is in the Trash. Nothing was logged out."]);
  }
});

for (const action of ["Back", "background removal", "a failed reload"]) test("queued logins after " + action, async () => {
  const removing = action !== "Back", failed = action === "a failed reload";
  const ready = Array.from({ length: 6 }, (_, i) => plain("claude-" + (i + 1))), finish = Promise.withResolvers(), status = Promise.withResolvers();
  const d = await dialog({ ready, on: { remove: () => finish.promise }, status: () => status.promise }), { accounts, logins } = d.view, ids = ready.map(keyOf);
  accounts.refreshError = { keys: new Set(ids), reason: "offline" };
  logins.check(d.cx);
  d.view.openRemove(accounts.list.at(-1), d.cx);
  status.resolve(0);
  await settle();
  assert.deepEqual(d.checked, ids.slice(0, 4));
  if (removing) await d.key("enter");
  await d.key("escape");
  if (removing) {
    assert.equal(d.checked.length, 4);
    d.ready = failed ? null : ready.slice(0, -1);
    finish.resolve();
    await settle();
    if (failed) {
      assert.ok(accounts.failed);
      assert.deepEqual(d.checked, ids.slice(0, 4));
      d.ready = ready.slice(0, -1);
      const read = Promise.withResolvers();
      d.on.list = () => read.promise;
      await d.click("try-again");
      logins.check(d.cx);
      assert.deepEqual(d.checked, ids.slice(0, 4));
      assert.match(d.text(), /Loading accounts/);
      read.resolve();
      await settle();
    }
  }
  assert.deepEqual(d.checked, removing ? ids.slice(0, -1) : ids);
});
