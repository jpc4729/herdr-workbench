#!/usr/bin/env node
// Which session each terminal has, from the real search.py over a private root.
import { scratch } from "../../../support/scratch.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr, realExec } from "../../../support/herdr.mjs";

const root = `${scratch}/root dir`, appHome = `${root}/herdr-app`, cwd = `${scratch}/work`, id = "00000000-0000-4000-8000-000000000001";
const asked = [], labels = [], app = { env: { HOME: scratch, PATH: "/usr/bin:/bin" } }, run = realExec(app);
app.exec = (command, args) => { asked.push(args.at(-1)); return run(command, args); };
app.hc = async (args) => { labels.push(args.join(" ")); return { code: 0 }; };
app.terminals = [{ address: "t1", state: "live", created_ms: 10, program: { key: "claude" }, foreground: { pid: 42, cwd, argv: ["claude", "private prompt"] } }];
fakeHerdr(app, { appHome: () => appHome });
const { labelSessions } = await import("../../../../../herdr-app/mods/spaces/data/sessions.js");

const look = async () => [...await labelSessions(new Map([["t1", { tool: "claude" }]]), () => false)];
const recordOf = (account) => `${root}/accounts/${account}/.claude/sessions/42.json`;
/** The record that Claude Code keeps of its process. */
const save = (account, more = {}) => writeFileSync(recordOf(account), JSON.stringify({ pid: 42, sessionId: id, cwd, ...more }));
process.umask(0o077);
cpSync(new URL("../../../../../herdr-app/mods/accounts/scripts", import.meta.url), `${appHome}/mods/workbench-accounts/scripts`, { recursive: true });
writeFileSync(`${root}/.workbench-root`, "");

test("without an account there is no session, and no program starts", async () => {
  assert.deepEqual([await look(), asked, labels], [[], [], []]);
});

test("a Claude has the session that the record of its process names, in one account", async () => {
  for (const account of ["claude-work", "claude-team"]) {
    mkdirSync(`${root}/accounts/${account}/.claude/sessions`, { recursive: true });
    writeFileSync(`${root}/accounts/${account}/.ready`, "");
  }
  save("claude-work");
  assert.deepEqual(await look(), [["t1", { ...JSON.parse(asked[0]).live[0], profile: "claude-work", id, label: `claude-work:${id}:42` }]]);
  assert.deepEqual(labels.splice(0), [`label t1 workbench.session=claude-work:${id}:42`]);
  assert.doesNotMatch(asked[0], /private prompt/);
  for (const other of [{ pid: 43 }, { kind: "background" }, { entrypoint: "sdk" }, { cwd: "/other" }, { sessionId: "../x" }]) {
    save("claude-work", other);
    assert.deepEqual(await look(), [], JSON.stringify(other));
  }
  save("claude-work");
  save("claude-team");
  assert.deepEqual(await look(), [], "two accounts have a record of this process");
  rmSync(recordOf("claude-team"));
  renameSync(recordOf("claude-work"), `${scratch}/42.json`);
  symlinkSync(`${scratch}/42.json`, recordOf("claude-work"));
  assert.deepEqual([await look(), labels], [[], []], "a link is no record");
});
