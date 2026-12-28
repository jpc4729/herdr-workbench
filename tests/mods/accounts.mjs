#!/usr/bin/env node
// Weekdays and clock times of resets are local: pin the zone before any Date.
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { registerHooks } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  accounts, installedTools, sections, cursorRows, firstCursor, percentText, resetText, ageText, detailLine, shareNote, emptyNote,
  missingTip, rowLabel, keyOf, due, nextDueIn, ageState, failTip, refreshTip, actionOf, ACTIONS, statusArgv, loginStatus, loginSpace,
  connecting, newAccount, nameError, listedRow, withStatus, removable,
  removalFacts, removalText, choices, waitArgv,
} from "../../herdr-app/shared/accounts.js";

const HOME = "/Users/me";
const BASE = "/Volumes/Test Disk/Private Workbench";
const APP = `${BASE}/herdr-app`;
const BIN = `${BASE}/bin/workbench`;
const ROOT = `${BASE}/accounts`;
// 2026-12-18 12:00:00 UTC, a Friday, in seconds.
const NOW = Date.parse("2026-12-18T12:00:00Z") / 1000;
const at = (iso) => String(Date.parse(iso) / 1000);
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

async function testAsync(name, fn) {
  await fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

// The 14 fields of `workbench --list accounts`: tool, id, pool, home, state, account,
// plan, 5h %, 5h reset, week %, week reset, saved, tried, shares.
const row = (...fields) => fields.join("\t");
const TSV = [
  row("claude", "claude-default", "", `${ROOT}/claude-default/.claude`, "ok", "me@example.com", "Max", "34", at("2026-12-18T14:10:00Z"), "92", at("2026-12-22T09:00:00Z"), String(NOW - 180), String(NOW - 180), ""),
  row("claude", "claude-team1", "", `${ROOT}/claude-team1/.claude`, "ok", "me@example.com", "", "0", at("2026-12-18T11:00:00Z"), "15", at("2026-12-19T08:30:00Z"), String(NOW - 7200), "", "claude-default"),
  row("claude", "claude-team2", "", `${ROOT}/claude-team2/.claude`, "out", "", "", "", "", "", "", "", "", ""),
  row("claude", "claude-broken", "", `${ROOT}/claude-broken/.claude`, "unreadable", "", "", "", "", "", "", "", "", ""),
  row("codex", "codex-default", "", `${ROOT}/codex-default/.codex`, "ok", "me@work.com", "pro", "", at("2026-12-18T10:00:00Z"), "61", at("2026-12-24T12:00:00Z"), String(NOW - 4 * 86400), "", ""),
  row("codex", "codex-regular", "", `${ROOT}/codex-regular/.codex`, "", "", "", "", "", "", "", "", "", ""),
  row("agy", "agy-default", "Gemini", `${ROOT}/agy-default/.gemini`, "ok", "me@example.org", "", "15", at("2026-12-18T13:00:00Z"), "17", at("2026-12-23T00:00:00Z"), String(NOW - 30), String(NOW - 30), ""),
  row("agy", "agy-default", "Claude/GPT", `${ROOT}/agy-default/.gemini`, "ok", "me@example.org", "", "0", "", "0", "", String(NOW - 30), String(NOW - 30), ""),
  row("grok", "grok-default", "", `${ROOT}/grok-default/.grok`, "ok", "me@x.com", "SuperGrok", "", "", "2", at("2026-12-21T12:00:00Z"), String(NOW - 600), String(NOW - 600), ""),
  "",
].join("\n");

const list = accounts(TSV);
const byId = (id) => list.find((a) => a.id === id);

test("each row becomes an account, and agy's pools join its one account", () => {
  assert.deepEqual(list.map((a) => `${a.tool}:${a.id}`), [
    "claude:claude-default", "claude:claude-team1", "claude:claude-team2", "claude:claude-broken", "codex:codex-default", "codex:codex-regular", "agy:agy-default", "grok:grok-default",
  ]);
  assert.deepEqual(byId("claude-default"), {
    tool: "claude", id: "claude-default", home: `${ROOT}/claude-default/.claude`, state: "ok", account: "me@example.com", plan: "Max",
    fiveHour: { used: 34, resets: NOW + 7800 }, week: { used: 92, resets: Number(at("2026-12-22T09:00:00Z")) },
    saved: NOW - 180, tried: NOW - 180, shares: "", pools: [],
  });
  const agy = byId("agy-default");
  assert.equal(agy.account, "me@example.org");
  assert.deepEqual(agy.fiveHour, { used: null, resets: null });
  assert.deepEqual(agy.pools.map((p) => [p.label, p.fiveHour.used, p.week.used]), [["Gemini", 15, 17], ["Claude/GPT", 0, 0]]);
});

test("the dialog ignores missing or mismatched account IDs", () => {
  assert.deepEqual(accounts("codex\ncodex\tcodex\nagy\tagy-\ngrok\tcodex-default"), []);
});

test("an account that is not logged in shows no usage", () => {
  const out = accounts(row("codex", "codex-default", "", `${ROOT}/codex-default/.codex`, "out", "", "", "40", at("2026-12-18T13:00:00Z"), "50", "", String(NOW), "", ""))[0];
  assert.deepEqual([out.fiveHour, out.week], [{ used: null, resets: null }, { used: null, resets: null }]);
  assert.equal(detailLine(byId("claude-team2"), HOME), "Not logged in");
});

test("a section shows for each installed tool, in the spec's order, also with no account", () => {
  const agents = [
    { key: "grok", installed: true }, { key: "claude", installed: true }, { key: "codex", installed: false },
    { key: "antigravity", run: ["agy"], installed: true },
  ];
  const installed = installedTools(agents);
  assert.deepEqual([...installed].sort(), ["agy", "claude", "grok"]);
  assert.deepEqual(sections(null, installed).map((s) => [s.name, s.accounts]),
    [["Claude Code", null], ["Antigravity", null], ["Grok", null]]);
  const loaded = sections(list.filter((a) => a.tool !== "agy"), installed);
  assert.deepEqual(loaded.map((s) => [s.tool, s.accounts.length]), [["claude", 4], ["codex", 2], ["agy", 0], ["grok", 1]]);
  assert.deepEqual(sections(null, null), []);
});

test("an empty section, or one with no logged-in account, says so", () => {
  const [claude, , agy] = sections(list.filter((a) => a.tool !== "agy"), new Set(["claude", "codex", "agy"]));
  assert.equal(emptyNote(claude), null);
  assert.equal(emptyNote(agy), "No Antigravity account is logged in");
  assert.equal(emptyNote({ ...claude, accounts: [byId("claude-team2"), byId("claude-broken")] }), "No Claude Code account is logged in");
  assert.equal(emptyNote({ ...claude, accounts: null }), null);
});

test("the cursor starts on the first account that needs action, else the first", () => {
  const shown = sections(list, new Set());
  assert.equal(firstCursor(cursorRows(shown, new Set())), 2);
  assert.equal(firstCursor([byId("claude-default"), byId("codex-default")]), 0);
  assert.equal(firstCursor([]), 0);
});

test("each section has a connect row that the cursor reaches", () => {
  const none = new Set(), connect = (tool) => ({ tool, row: "connect" });
  assert.deepEqual(cursorRows(sections(list, new Set(["agy", "grok"])), none).map(keyOf), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "claude/connect",
    "codex-default", "codex-regular", "codex/connect", "agy-default", "agy/connect", "grok-default", "grok/connect",
  ]);
  // An empty section still connects, once its accounts are read.
  assert.deepEqual(cursorRows(sections([], new Set(["claude", "grok"])), none), [connect("claude"), connect("grok")]);
  assert.deepEqual(cursorRows(sections(null, new Set(["claude"])), none), []);
  // The cursor starts on an account, not on a connect row before it.
  assert.equal(firstCursor([connect("claude"), byId("codex-default")]), 1);
  assert.equal(firstCursor([connect("claude"), connect("codex")]), 0);
});

test("an account that is not ready has one row, and a removed one only under its tool's kept history", () => {
  const all = withStatus(list, "claude-team2\tpending\t\t0\nclaude-gone\tremoving\tgone@example.com\t3\ncodex-old\tremoved\told@example.com\t41\n");
  const rows = (...open) => cursorRows(sections(all, null), new Set(open)).map(keyOf);
  assert.deepEqual(rows(), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "claude-gone", "claude/connect",
    "codex-default", "codex-regular", "codex/connect", "codex/kept", "agy-default", "agy/connect", "grok-default", "grok/connect",
  ]);
  assert.deepEqual(rows("codex").slice(9, 11), ["codex/kept", "codex-old"]);
  assert.deepEqual(all.filter((a) => a.status).map((a) => [a.id, a.status, a.sessions, actionOf(a, null), due(a, NOW), removable(a)]), [
    ["claude-team2", "pending", 0, "retry", false, true], ["claude-gone", "removing", 3, "finish", false, false],
    ["codex-old", "removed", 41, "reconnect", false, true],
  ]);
  // An agy account that is not set up asks for its setup, not for a new login.
  const agy = withStatus([], "agy-2\tpending\t\t0\n")[0];
  assert.deepEqual([agy.tool, actionOf(agy, null), due(agy, NOW)], ["agy", "retry", false]);
  assert.deepEqual(withStatus(list, ""), list);
});

test("only Claude Code and Codex accounts can be removed, also the default ones", () => {
  assert.deepEqual(list.filter(removable).map((a) => a.id), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "codex-default", "codex-regular",
  ]);
  assert.equal(removable({ tool: "claude", row: "connect" }), false);
});

test("the Remove step offers only the answers that Workbench allows, and its first one never deletes", () => {
  const step = (tsv) => { const facts = removalFacts(`${tsv}\n`); return [removalText(facts, "claude-a"), choices(facts, null).map((c) => c.act)]; };
  const question = "Keep the session history, so that you can reconnect this account later?";
  assert.deepEqual(step("claude-a\tready\tme@x.com\t2\t4.2 GB\tkeep,delete\t"), [question, ["keep", "delete", "cancel"]]);
  assert.deepEqual(step("claude-a\tready\t\t2\t4 KB\tkeep\t"), [`${question} Its history cannot be deleted here, because this system has no Trash.`, ["keep", "cancel"]]);
  assert.deepEqual(step("claude-a\tremoved\t\t2\t4 KB\tdelete\t"), ["Delete the session history of claude-a?", ["cancel", "delete"]]);
  assert.deepEqual(step("claude-a\tremoved\t\t2\t4 KB\t\t"), ["Its history cannot be deleted here, because this system has no Trash.", ["cancel"]]);
  assert.deepEqual(step("claude-a\tremoving\t\t2\t4 KB\tkeep\t"), ["This removal did not finish. Finish it now?", ["finish", "cancel"]]);
  const hint = (answer) => choices(removalFacts(`claude-a\tremoving\t\t2\t4 KB\t${answer}\t\n`), null)[0].hint;
  assert.deepEqual([hint("keep"), hint("delete")], ["The history stays on this computer", "The history goes to the Trash"]);
  assert.deepEqual(step("claude-a\tready\t\t2\t4 KB\tkeep,delete\tclaude (pid 7)"), ["claude-a is open in claude (pid 7). Close it, then check again.", ["again", "cancel"]]);
  assert.deepEqual(choices(null, null), []);
});

test("managed names are limited to 32 safe characters, and default is reserved", () => {
  for (const name of ["mode 3", "Mode3", "-x", "_x", "a.b", "a/b", "../work", "x".repeat(33), "", "default"]) {
    assert.ok(nameError(name), name);
  }
  for (const name of ["mode3", "3", "a_b-c", "x".repeat(32), "model", "codex-work"]) {
    assert.equal(nameError(name), null, name);
  }
  for (const tool of ["claude", "codex"]) {
    const a = newAccount(tool, "work");
    assert.equal(a.id, `${tool}-work`);
    assert.deepEqual(loginSpace(a, BIN, BASE, APP).argv.slice(4), [BIN, "--connect", tool, "work"]);
  }
});

test("an existing name in any letter case selects the existing account", () => {
  const entry = { tool: "codex", id: "codex-Work", home: `${ROOT}/codex-Work/.codex` };
  const rows = [...list, entry];
  assert.equal(listedRow(newAccount("codex", "work"), rows), entry);
  assert.equal(listedRow(newAccount("claude", "work"), rows), null);
});

test("usage cells: percent, then reset time, relative under a day, else weekday and time", () => {
  assert.equal(percentText(34), "34%");
  assert.equal(percentText(33.6), "34%");
  assert.equal(percentText(0), "0%");
  assert.equal(percentText(null), "–");
  assert.equal(resetText(NOW + 7800, NOW), "2h 10m");
  assert.equal(resetText(NOW + 7200, NOW), "2h");
  assert.equal(resetText(NOW + 45 * 60, NOW), "45m");
  assert.equal(resetText(NOW + 20, NOW), "1m");
  assert.equal(resetText(Number(at("2026-12-19T08:30:00Z")), NOW), "20h 30m");
  assert.equal(resetText(Number(at("2026-12-22T09:00:00Z")), NOW), "Tue 09:00");
  assert.equal(resetText(NOW - 60, NOW), "reset");
  assert.equal(resetText(null, NOW), "");
});

test("the age of the usage: now, minutes, hours, days, any age", () => {
  assert.equal(ageText(NOW - 30, NOW), "now");
  assert.equal(ageText(NOW + 30, NOW), "now");
  assert.equal(ageText(NOW - 240, NOW), "4m");
  assert.equal(ageText(NOW - 7200, NOW), "2h");
  assert.equal(ageText(NOW - 30 * 3600, NOW), "1d");
  assert.equal(ageText(NOW - 3 * 86400, NOW), "3d");
  assert.equal(ageText(null, NOW), "–");
});

test("the second line: account and plan, with the states that replace them", () => {
  assert.equal(detailLine(byId("claude-default"), HOME), "me@example.com · Max");
  assert.equal(detailLine(byId("claude-team1"), HOME), "me@example.com");
  const reserve = byId("codex-regular");
  for (const [login, expected] of [[null, "Login unknown"], ["expired", "Not logged in"], ["connected", "Logged in"], ["ok", "Logged in"]]) {
    assert.equal(detailLine(reserve, HOME, login), expected);
    assert.ok(rowLabel(reserve, "Codex", NOW, HOME, { login }).includes(expected));
  }
  assert.equal(detailLine({ ...reserve, state: "ok" }, HOME), "Logged in");
  assert.equal(detailLine(byId("claude-broken"), HOME), `Can't read ${ROOT}/claude-broken/.claude/.claude.json`);
  assert.equal(detailLine(byId("grok-default"), HOME), "me@x.com · SuperGrok");
});

test("homes on the same account say they share limits", () => {
  assert.equal(shareNote(byId("claude-team1")), "Same login as claude-default: these accounts share limits.");
  assert.equal(shareNote(byId("claude-default")), null);
});

test("Grok's missing window explains itself; other missing values do not", () => {
  const grok = byId("grok-default");
  assert.equal(missingTip(grok, grok.fiveHour), "Grok reports no 5-hour or weekly limit");
  assert.equal(missingTip(grok, grok.week), null);
  assert.equal(missingTip(byId("codex-default"), byId("codex-default").fiveHour), null);
});

test("a row's screen reader label reads the whole row", () => {
  assert.equal(rowLabel(byId("claude-default"), "Claude Code", NOW, HOME),
    "Claude Code, claude-default, me@example.com, Max. 5-hour 34 percent, resets in 2 hours 10 minutes. "
    + "Week 92 percent, near the limit, resets Tuesday 9:00. Updated 3 minutes ago.");
  assert.equal(rowLabel(byId("claude-team1"), "Claude Code", NOW, HOME),
    "Claude Code, claude-team1, me@example.com. 5-hour 0 percent, reset. Week 15 percent, resets in 20 hours 30 minutes. "
    + "Updated 2 hours ago. Same login as claude-default: these accounts share limits.");
  assert.equal(rowLabel(byId("claude-team2"), "Claude Code", NOW, HOME), "Claude Code, claude-team2, Not logged in.");
  assert.equal(rowLabel(byId("claude-broken"), "Claude Code", NOW, HOME), `Claude Code, claude-broken, Can't read ${ROOT}/claude-broken/.claude/.claude.json.`);
  assert.equal(rowLabel(byId("agy-default"), "Antigravity", NOW, HOME),
    "Antigravity, agy-default, me@example.org. Gemini 5-hour 15 percent, resets in 1 hour. Gemini week 17 percent, resets Wednesday 0:00. "
    + "Claude/GPT 5-hour 0 percent. Claude/GPT week 0 percent. Updated just now.");
  assert.equal(rowLabel(byId("grok-default"), "Grok", NOW, HOME),
    "Grok, grok-default, me@x.com, SuperGrok. 5-hour unknown. Week 2 percent, resets Monday 12:00. Updated 10 minutes ago.");
});

// An account of `tool` whose usage workbench saved `saved` seconds ago and last tried
// `tried` seconds ago, null for never.
function aged(tool, saved, tried, state = "ok") {
  const ago = (s) => (s == null ? null : NOW - s);
  return { ...byId(`${tool}-default`), state, saved: ago(saved), tried: ago(tried) };
}

test("an account is due after 5 minutes since its last save and its last try, as workbench probes it", () => {
  assert.equal(due(aged("claude", 301, 301), NOW), true);
  assert.equal(due(aged("claude", 299, null), NOW), false);
  assert.equal(due(aged("claude", 3600, 120), NOW), false);
  assert.equal(due(aged("claude", null, null), NOW), true);
  assert.equal(due(aged("claude", null, null, "out"), NOW), false);
  assert.equal(due(aged("claude", null, null, "unreadable"), NOW), false);
  assert.equal(due(aged("codex", 600, 600), NOW), true);
  assert.equal(due(aged("codex", null, null, ""), NOW), true);
  assert.equal(due(aged("codex", 600, null, "out"), NOW), false);
  assert.equal(due(aged("grok", 600, 200), NOW), false);
  assert.equal(due(aged("grok", 600, null, "out"), NOW), false);
  assert.equal(due(aged("agy", 600, null, "out"), NOW), true);
});

test("Refresh says when the next account is due, and nothing is forced before", () => {
  const fresh = [aged("claude", 240, 240), aged("codex", 240, 30), aged("claude", null, null, "out")];
  assert.equal(nextDueIn(fresh, NOW), 60);
  assert.equal(refreshTip(fresh, NOW), "All accounts updated in the last 5 minutes · next in 1 min");
  assert.equal(refreshTip([aged("claude", 130, null)], NOW), "All accounts updated in the last 5 minutes · next in 3 min");
  assert.equal(nextDueIn([...fresh, aged("grok", 900, 900)], NOW), 0);
  assert.equal(refreshTip([aged("grok", 900, 900)], NOW), "Refresh the accounts not updated in the last 5 minutes (Ctrl-R)");
  assert.equal(nextDueIn([aged("claude", null, null, "out")], NOW), null);
  assert.equal(refreshTip([], NOW), "No account to refresh");
});

test("the age cell marks usage past 15 minutes and a try that saved nothing", () => {
  assert.equal(ageState(aged("codex", 60, 60), NOW), "fresh");
  assert.equal(ageState(aged("codex", 20 * 60, 20 * 60), NOW), "stale");
  assert.equal(ageState(aged("codex", 30 * 3600, 30 * 3600), NOW), "stale");
  assert.equal(ageState(aged("codex", 7200, 600), NOW), "failed");
  assert.equal(ageState(aged("grok", null, 600), NOW), "failed");
  // A Claude probe touches its stamp before it runs: give it time to save.
  assert.equal(ageState(aged("claude", 7200, 10), NOW), "stale");
  assert.equal(ageState(aged("claude", 7200, 40), NOW), "failed");
  // Once the dialog's own refresh has ended, its try is done at once.
  assert.equal(ageState(aged("claude", 7200, 10), NOW, true), "failed");
  assert.equal(ageState(aged("claude", 5, 10), NOW, true), "fresh");
  assert.equal(ageState(aged("claude", null, null, "out"), NOW), "fresh");
});

test("a failed refresh keeps the data and says how old it is", () => {
  assert.equal(failTip(aged("codex", 7200, 600), NOW), "Couldn't refresh usage: the last try got no usage. Showing data from 2h ago.");
  assert.equal(failTip(aged("codex", 7200, 600), NOW, "workbench exited with 1"), "Couldn't refresh usage: workbench exited with 1. Showing data from 2h ago.");
  assert.equal(failTip(aged("grok", null, 600), NOW), "Couldn't refresh usage: the last try got no usage. No usage saved yet.");
});

test("the screen reader hears a refresh and a failed one", () => {
  const a = aged("codex", 7200, 600);
  assert.match(rowLabel(a, "Codex", NOW, HOME, { refresh: "refreshing" }), /Updated 2 hours ago\. Refreshing\.$/);
  assert.match(rowLabel(a, "Codex", NOW, HOME, { refresh: "failed" }), /Updated 2 hours ago\. Couldn't refresh usage\.$/);
  assert.equal(keyOf(a), "codex-default");
});

test("rows offer Log in when logged out and let agy restore its keyring login", () => {
  assert.equal(actionOf(byId("agy-default"), null), "relogin");
  assert.equal(actionOf(byId("claude-team2"), null), "login");
  assert.equal(actionOf(byId("claude-default"), "expired"), "relogin");
  assert.equal(actionOf(byId("claude-default"), "ok"), null);
  assert.equal(actionOf(byId("claude-default"), null), null);
  assert.equal(actionOf(byId("claude-broken"), null), null);
  assert.deepEqual(ACTIONS.relogin, ["Log in again", "Log in again to"]);
  assert.equal(firstCursor([byId("claude-default"), byId("claude-team1")], (a) => (a.id === "claude-team1" ? "expired" : null)), 1);
  assert.match(rowLabel(byId("claude-default"), "Claude Code", NOW, HOME, { login: "expired" }), / Login expired\.$/);
  assert.match(rowLabel(byId("claude-default"), "Claude Code", NOW, HOME, { login: "connected" }), / Connected\.$/);
});

test("status uses only the managed ID, and an ordinary command error is not a sign-out", () => {
  assert.deepEqual(statusArgv(byId("claude-default"), BIN), [BIN, "--account-helper", "claude-default", "status"]);
  assert.deepEqual(statusArgv(byId("grok-default"), BIN), [BIN, "--account-helper", "grok-default", "status"]);
  assert.equal(loginStatus(0), "ok");
  assert.equal(loginStatus(3), "expired");
  assert.equal(loginStatus(1), null);
  assert.equal(loginStatus(2), null);
  assert.equal(loginStatus(127), null);
});

test("a login space passes only the private ID to Workbench and reopens Accounts after success", () => {
  const space = loginSpace(byId("claude-team1"), BIN, BASE, APP);
  assert.equal(space.name, "Log in · claude-team1");
  assert.equal(space.folder, BASE);
  assert.equal(space.machine, "");
  assert.deepEqual(space.argv.slice(4), [BIN, "--relogin", "claude-team1"]);
  assert.deepEqual(space.argv.slice(0, 4), ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', APP]);
  assert.deepEqual(loginSpace({ tool: "agy", connect: true }, BIN, BASE, APP).argv.slice(4), [BIN, "--connect", "agy"]);
  // A setup that stopped and a removed account go on in their folder.
  for (const status of ["pending", "removed"]) {
    assert.deepEqual(loginSpace({ ...byId("claude-team2"), status }, BIN, BASE, APP).argv.slice(4), [BIN, "--relogin", "claude-team2"]);
  }
});

test("Accounts, reopened after a login, finds the row it started from for 30 minutes", () => {
  const entry = JSON.stringify({ tool: "claude", id: "claude-team1", at: NOW - 60 });
  assert.equal(connecting(entry, list, NOW), byId("claude-team1"));
  assert.equal(connecting(JSON.stringify({ tool: "claude", id: "claude-team1", at: NOW - 31 * 60 }), list, NOW), null);
  assert.equal(connecting(JSON.stringify({ tool: "codex", id: "claude-team1", at: NOW }), list, NOW), null);
  assert.equal(connecting("{", list, NOW), null);
  assert.equal(connecting(null, list, NOW), null);
});

// The window itself, on a fake Herdr that draws elements as lists and runs its
// commands with `app.exec`.
const app = globalThis.accountsApp = { props: { overlay: "accounts" } };
const host = `
  const app = globalThis.accountsApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row ? row[key] : (arg, fn) => {
      if (key === "child") row.push(arg);
      else if (key === "children") row.push(...arg);
      else if (key === "when") { if (arg) fn(self); }
      else (row.did ??= {})[key] = arg ?? true;
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div, image = div;
  export const Button = { new: (id) => div().id(id).role("button") }, Input = { new: (state) => div().track_input(state) };
  export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
  export const InputState = { new: () => ({
    text: "", value() { return this.text; }, set_value(text) { this.text = text; }, on(event, fn) { this[\`on_\${event}\`] = fn; },
    focus() { app.focused = this; }, blur() {},
  }) };
  export const theme = () => ({}), settings = () => ({ zoom: 1 }), home = () => "/Users/me", appHome = () => "${APP}", checking = () => false;
  export const props = () => app.props, closeOverlay = () => { app.open = false; }, run = (name, args) => { app.spaces.push(args); };
  export const knownAgents = () => app.agents(), notify = (n) => app.toasts.push(n), exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Accounts } = await import("../../herdr-app/mods/accounts/main.js");
let pendingLogin = null;
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: () => pendingLogin, setItem: (_, value) => { pendingLogin = value; }, removeItem: () => { pendingLogin = null; },
} });

// Let the dialog receive the installed tools, Workbench output and login replies in any order.
async function openDialog(tsv) {
  const tasks = [];
  const cx = {
    focus_handle: () => ({ focus() {}, is_focused: () => true }), timer: { after() {}, every() {} },
    notify() { dialog.rows = dialog.cursorList(); }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  };
  const tools = Promise.withResolvers();
  const refresh = Promise.withResolvers(), status = Promise.withResolvers(), checks = [];
  const exec = (command, args) => {
    assert.equal(command, BIN);
    if (args[0] === "--account-helper") {
      checks.push(args);
      return status.promise;
    }
    if (args[1] === "not-ready") return { code: 0, stdout: "" };
    assert.deepEqual(args.slice(0, 2), ["--list", "accounts"]);
    return args[2] === "--refresh" ? refresh.promise : { code: 0, stdout: tsv };
  };
  Object.assign(app, { exec, agents: () => tools.promise, spaces: [], toasts: [], open: true });
  const dialog = new Accounts();
  dialog.init({}, cx);
  await tasks[1];
  return { dialog, cx, tools, refresh, status, tasks, checks };
}

{
  const codex = row("codex", "codex-default", "", `${ROOT}/codex-default/.codex`, "ok", "", "", "", "", "", "", "", "", "");
  const { dialog, cx, tools, refresh, tasks } = await openDialog(codex);
  dialog.onKey({ key: "down" }, cx);
  refresh.resolve({ code: 0, stdout: codex });
  await tasks[2];
  test("refresh keeps a selection the user made during the probe", () => {
    assert.equal(keyOf(dialog.cursorList()[dialog.at]), "codex/connect");
  });
  tools.resolve([{ key: "claude", installed: true }]);
  await tasks[0];
  test("a late installed section before the selection keeps the selected row", () => {
    assert.equal(keyOf(dialog.cursorList()[dialog.at]), "codex/connect");
  });
}

{
  const codex = (saved, tried) => row("codex", "codex-default", "", `${ROOT}/codex-default/.codex`, "ok", "", "", "20", "", "", "", saved, tried, "");
  const { dialog, tools, refresh, status, tasks } = await openDialog(codex(1, 2));
  const now = Math.floor(Date.now() / 1000);
  tools.resolve([]);
  refresh.resolve({ code: 0, stdout: codex(now, now) });
  await tasks.at(-1);
  status.resolve({ code: 3 });
  await Promise.all(tasks);
  test("a late login check for a previous failure cannot expire a fresh account", () => {
    const [a] = dialog.list;
    assert.equal(actionOf(a, dialog.loginOf(a)), null);
  });

  pendingLogin = JSON.stringify({ tool: "codex", id: "codex-default", at: now });
  const reopened = await openDialog(codex("", ""));
  reopened.tools.resolve([]);
  reopened.refresh.resolve({ code: 0, stdout: codex(now, now) });
  await reopened.tasks.at(-1);
  reopened.status.resolve({ code: 0 });
  await Promise.all(reopened.tasks);
  test("a refresh during login confirmation keeps the one status check", () => {
    assert.equal(reopened.checks.length, 1);
    assert.equal(reopened.dialog.connected, "codex-default");
    assert.equal(pendingLogin, null);
  });
}

for (const tool of ["claude", "codex", "agy", "grok"]) {
  const { dialog, cx, tools, tasks } = await openDialog("");
  tools.resolve([{ key: tool, installed: true }]);
  await Promise.all(tasks);
  test(`the ${tool} connect row starts a private login from the Workbench folder`, () => {
    dialog.onKey({ key: "enter" }, cx);
    const named = tool === "claude" || tool === "codex";
    if (named) {
      dialog.names[tool].set_value("work");
      dialog.submitName(cx);
    }
    const [space] = app.spaces;
    assert.equal(space.folder, BASE);
    assert.deepEqual(space.argv.slice(3), [APP, BIN, "--connect", tool, ...(named ? ["work"] : [])]);
  });
}

{
  const { dialog, tools, tasks } = await openDialog(TSV);
  tools.resolve([]);
  await tasks[0];
  test("small account dialogs label usage periods on each row, including pools, and hide the introduction", () => {
    globalThis.window = { viewport_size: () => ({ width: 620, height: 660 }) };
    const wide = dialog.render().flat(Infinity);
    assert.ok(wide.includes("5h") && wide.includes("week") && wide.includes("34%"));
    assert.ok(wide.some((text) => text.startsWith("Your accounts")));
    globalThis.window = { viewport_size: () => ({ width: 380, height: 240 }) };
    const narrow = dialog.render().flat(Infinity);
    assert.ok(narrow.includes("5h 34%") && narrow.includes("week 92%"));
    assert.ok(narrow.includes("Gemini") && narrow.includes("week 17%"));
    assert.ok(!narrow.some((text) => text.startsWith("Your accounts")));
  });
}

// A normal window size again for the tests of the whole dialog.
globalThis.window = { viewport_size: () => ({ width: 1400, height: 900 }) };
const settle = async () => { for (let i = 0; i < 20; i++) await null; };
const plain = (id, saved = Date.now() / 1000) => row(id.split("-")[0], id, "", `${ROOT}/${id}/home`, "ok", "me@example.com", "", "1", "", "2", "", String(saved), "", "");
const connects = (command, ...args) => ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', APP, BIN, command, ...args];

// A window over `ready`, TSV lines, and `others`, the records of accounts that
// are not ready. `show` is the reply to --show, and `remove` ends a removal.
class Dialog {
  constructor({ ready = ["claude-default", "claude-work", "codex-default"].map((id) => plain(id)), others = {}, show = "keep,delete\t", remove = null, refresh = null } = {}) {
    Object.assign(this, { ready, others, show, calls: [] });
    Object.assign(app, { open: true, spaces: [], toasts: [], agents: async () => [], exec: async (command, args) => {
      if (command === "python3") return this.waits?.promise;
      assert.equal(command, BIN);
      const [flag, id, ...rest] = args, reply = (stdout, code = 0, stderr = "") => ({ code, stdout, stderr });
      if (flag === "--list") {
        if (rest.includes("--refresh")) await refresh;
        const records = Object.entries(this.others).map(([id, status]) => `${id}\t${status}\t${id}@example.com\t3\n`);
        return reply(id === "not-ready" ? records.join("") : `${this.ready.join("\n")}\n`);
      }
      assert.equal(flag, "--remove-account");
      this.calls.push([id, ...rest].join(" "));
      if (rest[0] === "--show") return reply(`${id}\t${this.others[id] ?? "ready"}\tme@example.com\t3\t4 KB\t${this.show}\n`);
      return await remove?.(this, reply) ?? reply("");
    } });
    app.focused = pendingLogin = null;
    this.cx = { notify() {}, stop_propagation() {}, timer: { after() {}, every() {} }, spawn: (fn) => { fn(this.cx); }, focus_handle: () => {
      const handle = { focus() { app.focused = handle; }, is_focused: () => app.focused === handle };
      return handle;
    } };
    this.view = new Accounts();
    this.view.init({}, this.cx);
  }
  // Every element of the frame.
  elements() {
    const all = [], walk = (el) => { if (Array.isArray(el)) { all.push(el); el.forEach(walk); } };
    walk(this.view.render());
    return all;
  }
  text() { return this.elements().flat().filter((part) => typeof part === "string").join(" "); }
  find(id) { return this.elements().find((el) => el.did?.id === id)?.did; }
  // What a screen reader says for the list's current row or answer.
  spoken() { return this.elements().filter((el) => el.did?.aria_active_descendant).map((el) => el.did.accessibility_label).join("|"); }
  async key(...keys) {
    for (const keystroke of keys) {
      const [key, held] = keystroke.split(" ");
      this.view.render();
      this.view.onKey({ key: key.replace("shift-", ""), keystroke: key, is_held: Boolean(held) }, this.cx);
      await settle();
    }
  }
  async click(id) { this.find(id).on_click({}, this.cx); await settle(); }
  async type(name) { app.focused.set_value(name); app.focused.on_submit({}, this.cx); await settle(); }
}
async function dialog(options) {
  const d = new Dialog(options);
  await settle();
  return d;
}

await testAsync("connect, retry, reconnect, finish and remove each work with the keyboard alone, and a screen reader gets a label", async () => {
  let d = await dialog();
  await d.key("down", "down");
  assert.equal(d.spoken(), "Connect a Claude Code account…");
  await d.key("enter");
  assert.ok(d.elements().some((el) => el.did?.accessibility_label === "Name of the new Claude Code account"));
  const help = () => d.elements().map((el) => el.did).find((did) => /Full name|lowercase/.test(did?.accessibility_label));
  assert.deepEqual([help().role, help().accessibility_label], ["status", "Full name: claude-work."]);
  await d.type("No");
  assert.equal(help().role, "alert");
  await d.type("new");
  assert.deepEqual([app.spaces.map((space) => space.argv), app.open], [[connects("--connect", "claude", "new")], false]);

  d = await dialog({ others: { "claude-work": "pending" } });
  assert.match(d.spoken(), /^Claude Code, claude-work, .* Setup not finished\.$/);
  assert.equal(d.find("acc-login-claude-work").accessibility_label, "Retry the setup of claude-work");
  await d.key("enter");
  assert.deepEqual(app.spaces[0].argv, connects("--relogin", "claude-work"));

  const kept = { others: { "claude-old": "removed" } };
  d = await dialog(kept);
  await d.key("down", "down", "down");
  assert.equal(d.spoken(), "Claude Code, Kept history (1), closed");
  assert.ok(!d.text().includes("claude-old@example.com"));
  await d.key("enter", "down");
  assert.equal(d.spoken(), "Claude Code, claude-old, claude-old@example.com, 3 sessions.");
  assert.equal(d.find("acc-login-claude-old").accessibility_label, "Reconnect claude-old");
  assert.equal(d.find("acc-remove-claude-old").accessibility_label, "Delete the history of claude-old");
  await d.key("enter");
  assert.deepEqual(app.spaces[0].argv, connects("--relogin", "claude-old"));
  // The name step offers the same.
  d = await dialog(kept);
  await d.key("down", "down", "enter");
  app.focused.set_value("old");
  assert.match(d.text(), /claude-old has kept history: claude-old@example\.com · 3 sessions/);
  assert.equal(d.find("acc-connect-login").accessibility_label, "Reconnect claude-old");
  await d.type("old");
  assert.deepEqual(app.spaces[0].argv, connects("--relogin", "claude-old"));

  for (const key of ["delete", "backspace"]) {
    d = await dialog();
    await d.key("down");
    assert.equal(d.find("acc-remove-claude-work").accessibility_label, "Remove claude-work");
    await d.key(key);
    assert.equal(d.spoken(), "Keep history. Stays on this computer and uses 4 KB.");
    await d.key("tab");
    assert.equal(d.spoken(), "Delete history. Moves to the Trash.");
    await d.key("up", "enter");
    assert.deepEqual(d.calls, ["claude-work --show", "claude-work --history keep"]);
  }

  d = await dialog({ others: { "claude-work": "removing" }, show: "keep\t" });
  await d.key("down");
  assert.match(d.spoken(), /Removal not finished\.$/);
  assert.equal(d.find("acc-login-claude-work").accessibility_label, "Finish the removal of claude-work");
  await d.key("enter");
  assert.equal(d.spoken(), "Finish removal. The history stays on this computer.");
  await d.key("enter");
  assert.deepEqual(d.calls, ["claude-work --show", "claude-work"]);
});

await testAsync("only a new Enter on an answer starts a removal, and it starts once", async () => {
  let ends;
  const d = await dialog({ remove: (_d, reply) => new Promise((resolve) => { ends = () => resolve(reply("")); }) });
  // A held key opens nothing.
  await d.key("down", "delete held");
  assert.equal(d.view.step, null);
  // Enter before the question shows, held from there on, and on another button.
  d.view.render();
  d.view.onKey({ key: "delete", keystroke: "delete" }, d.cx);
  d.view.onKey({ key: "enter", keystroke: "enter" }, d.cx);
  await settle();
  await d.key("enter held", "enter held");
  app.focused = "the Esc button";
  await d.key("enter");
  assert.deepEqual(d.calls, ["claude-work --show"]);
  // An arrow gives the keyboard back to the answers.
  await d.key("down", "down");
  assert.equal(d.spoken(), "Cancel");
  await d.key("enter");
  assert.deepEqual([d.view.step, d.calls.length], [null, 1]);
  await d.key("delete", "escape");
  assert.deepEqual([d.view.step, d.calls.length, app.open], [null, 2, true]);

  await d.key("delete", "down");
  const answer = d.find("acc-choice-delete");
  await d.key("enter", "enter");
  answer.on_click({}, d.cx);
  assert.deepEqual(d.calls.slice(3), ["claude-work --history delete"]);
  assert.match(d.text(), /Removing claude-work…/);
  assert.equal(d.spoken(), "");
  // The list shows the removal too, with no button, and no refresh starts.
  await d.key("escape", "enter", "delete");
  assert.match(d.text(), /Removing…/);
  assert.match(d.spoken(), /^Claude Code, claude-work, .* Removing\.$/);
  assert.equal(d.find("acc-remove-claude-work"), undefined);
  d.ready = [plain("claude-default", 1)];
  ends();
  await settle();
  assert.equal(d.calls.length, 4);
  assert.deepEqual(app.toasts.map((toast) => [toast.title, toast.body]), [["claude-work is removed", "Its history is in the Trash."]]);
});

await testAsync("the Remove step reads the account after the refresh, checks again on request and shows why a removal failed", async () => {
  let refreshed;
  const d = await dialog({ ready: [plain("claude-default", 1), plain("claude-work", 1)], show: "keep,delete\tclaude (pid 7)", refresh: new Promise((resolve) => { refreshed = resolve; }),
    remove: (box, reply) => { box.others = { "claude-work": "removing" }; return reply("", 1, "Its login is still there.\nTry again."); } });
  await d.key("down", "delete");
  assert.match(d.text(), /Waiting for the usage refresh to end/);
  assert.deepEqual(d.calls, []);
  refreshed();
  await settle();
  assert.match(d.text(), /claude-work is open in claude \(pid 7\)\. Close it, then check again\./);
  assert.equal(d.find("acc-choice-keep"), undefined);
  d.show = "keep,delete\t";
  await d.key("enter", "enter");
  assert.deepEqual(d.calls, ["claude-work --show", "claude-work --show", "claude-work --history keep"]);
  assert.match(d.text(), /Its login is still there\.\nTry again\./);
  d.show = "delete\t";
  await d.key("enter");
  assert.equal(d.spoken(), "Finish removal. The history goes to the Trash.");
  await d.key("escape");
  assert.match(d.spoken(), /Removal not finished\.$/);
  // The refresh of another account does not delay it.
  const other = await dialog({ ready: [plain("claude-default", 1), plain("claude-work")], refresh: new Promise(() => {}) });
  await other.key("down", "delete");
  assert.equal(other.spoken(), "Keep history. Stays on this computer and uses 4 KB.");
});

await testAsync("a kept history is reported as kept, also when the list cannot load after the removal", async () => {
  const d = await dialog({ remove: (box) => { box.ready = null; } });
  await d.key("down", "delete", "enter");
  assert.deepEqual([d.calls.at(-1), app.toasts.map((toast) => toast.body)], ["claude-work --history keep", ["Its history is kept."]]);
});

await testAsync("a window that opens during a removal shows it until the removal ends", async () => {
  const waits = Promise.withResolvers(), d = new Dialog({ others: { "claude-work": "removing" } });
  d.waits = waits;
  await settle();
  assert.match(d.text(), /Removing…/);
  assert.equal(d.find("acc-login-claude-work"), undefined);
  Object.assign(d, { ready: [plain("claude-default")], others: { "claude-work": "removed" } });
  waits.resolve({ code: 0 });
  await settle();
  assert.match(d.text(), /Kept history \(1\)/);
  assert.doesNotMatch(d.text(), /Removing/);
});

await testAsync("an agy account has no Remove, and the default Claude Code account has one", async () => {
  const d = await dialog({ ready: [plain("claude-default"), plain("agy-default")] });
  await d.key("down", "down");
  assert.match(d.spoken(), /^Antigravity, agy-default/);
  await d.key("delete");
  assert.deepEqual([d.view.step, d.find("acc-remove-agy-default"), d.calls], [null, undefined, []]);
  await d.key("up", "up", "delete");
  assert.deepEqual(d.calls, ["claude-default --show"]);
});

await testAsync("the wait for a removal ends when its lock is free, or no removal ever ran", async () => {
  const root = mkdtempSync(join(tmpdir(), "accounts-lock-")), children = [];
  const start = ([command, ...args], stdio) => {
    const child = spawn(command, args, { stdio });
    children.push(child);
    return child;
  };
  try {
    const lock = join(root, "state/workbench/removals/claude-work.lock");
    mkdirSync(join(lock, ".."), { recursive: true });
    writeFileSync(lock, "");
    const holder = start(["python3", "-IS", "-c", "import fcntl, os, sys; fcntl.flock(os.open(sys.argv[1], os.O_RDONLY), fcntl.LOCK_EX); print('held', flush=True); sys.stdin.read()",
      lock], ["pipe", "pipe", "inherit"]);
    await once(holder.stdout, "data");
    const wait = start(waitArgv("claude-work", root), "ignore");
    await sleep(300);
    assert.equal(wait.exitCode, null);
    const ended = once(wait, "exit");
    holder.stdin.end();
    assert.deepEqual(await ended, [0, null]);
    const [code] = await once(start(waitArgv("claude-gone", root), "ignore"), "exit");
    assert.equal(code, 1);
  } finally {
    for (const child of children) child.kill();
    rmSync(root, { recursive: true });
  }
});

// Check the render methods as well as those the dialog tests call.
test("the dialog defines each method that it calls on itself", () => {
  const source = readFileSync(new URL("../../herdr-app/mods/accounts/main.js", import.meta.url), "utf8");
  const defined = new Set([...source.matchAll(/^ {2}(?:async )?(\w+)\(/gm)].map((m) => m[1]));
  const called = new Set([...source.matchAll(/this\.(\w+)\(/g)].map((m) => m[1]));
  assert.deepEqual([...called].filter((name) => !defined.has(name)), []);
});

console.log(`herdr-app accounts: ${cases} cases passed`);
