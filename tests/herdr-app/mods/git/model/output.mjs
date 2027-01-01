#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { commandLine, duration, logEntries, outputMarkdown, shortCommand, shownEntries } from "../../../../../herdr-app/mods/git/model/output.js";
// Read the log in the same format as the sidebar writes it.
import { appendLog, fetchArgs, gitArgv, logLine } from "../../../../../herdr-app/mods/spaces/git/model/commands.js";
import { aspen, main } from "../../../support/hosts/spaces.mjs";

test("Output lists the log newest first, skips a cut line and filters by checkout", () => {
  const a = { at: 1000, repo: "kit/aspen", path: "/src/kit/aspen/main", argv: ["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"], code: 0, ms: 850, stdout: "", stderr: "From github.com:kit/aspen" };
  const b = { at: 2000, repo: "kit/aspen", path: "/src/kit/aspen/feat-x", argv: ["git", "pull"], code: 128, ms: 1530, stdout: "", stderr: "fatal: Not possible to fast-forward, aborting." };
  const entries = logEntries([JSON.stringify(a), '{"at": 15', JSON.stringify(b), ""].join("\n"));
  assert.deepEqual(entries, [b, a]);
  assert.deepEqual(shownEntries(entries, "/src/kit/aspen/main"), [a]);
  assert.deepEqual(shownEntries(entries, null), [b, a]);
  assert.equal(shownEntries(Array(150).fill(a), null).length, 100);
  assert.deepEqual(logEntries(null), []);
});

test("Output shows each command as typed, its duration and age, and its text in a fence it cannot close", () => {
  assert.equal(commandLine(["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"]), "git fetch --all");
  assert.equal(commandLine(["git", "-c", "core.sshCommand=ssh -o BatchMode=yes", "fetch"]), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch");
  assert.equal(shortCommand(["env", "A=1", "git", "-c", "core.sshCommand=ssh -o BatchMode=yes", "-c", "a=b", "fetch", "--all"]), "git fetch --all", "the row shows what ran");
  assert.equal(duration(850), "850 ms");
  assert.equal(duration(1530), "1.5 s");
  assert.equal(duration(65000), "1 min 5 s");
  assert.equal(outputMarkdown({ stdout: "Updating a..b\n", stderr: "x ``` y\n" }), "````\nUpdating a..b\nx ``` y\n````");
  assert.equal(outputMarkdown({ stdout: "", stderr: " \n" }), null);
});

test("Output reads the log as workbench-spaces writes it", () => {
  const fetch = { at: "2026-12-18T10:00:00.000Z", repo: "kit/aspen", path: main, argv: ["env", ...gitArgv(fetchArgs(false))], code: 0, ms: 850, stdout: "", stderr: "From /r\n" };
  const pull = { ...fetch, path: `${aspen}/feat`, argv: ["env", ...gitArgv(["pull"])], code: 1, stderr: "x".repeat(9000) };
  const text = appendLog(appendLog(null, logLine(fetch)), logLine(pull));
  const [newest, oldest] = logEntries(text);
  assert.deepEqual(oldest, fetch);
  assert.deepEqual([newest.path, newest.code, newest.stderr.length], [pull.path, 1, 8192]);
  assert.deepEqual(shownEntries([newest, oldest], fetch.path), [oldest]);
  assert.equal(commandLine(oldest.argv), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch --all");
  assert.equal(commandLine(newest.argv), "git pull");
});
