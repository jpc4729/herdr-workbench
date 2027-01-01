#!/usr/bin/env node
// The real accounts.py and session.py, over a private root with a fake Codex.
import { scratch } from "../../../support/scratch.mjs";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeHerdr, realExec } from "../../../support/herdr.mjs";

const root = join(scratch, "root dir"), appHome = join(root, "herdr-app"), mine = join(scratch, ".codex-work"), tools = join(scratch, "tools");
const started = [], app = { env: { HOME: scratch, PATH: `${tools}:/usr/bin:/bin` } }, run = realExec(app);
app.exec = (command, args, options) => { started.push([command, ...args]); return run(command, args, options); };
fakeHerdr(app, { appHome: () => appHome });
const { listAccounts, readFolders, readLogin, readRemoval, removalEnded, removeAccount, useFolder } = await import("../../../../../herdr-app/mods/accounts/data/accounts.js");

/** `codex login status` ends with this code. */
const codexSays = (code) => {
  writeFileSync(join(tools, "codex"), `#!/bin/sh\nexit ${code}\n`);
  chmodSync(join(tools, "codex"), 0o755);
};
process.umask(0o077);
for (const folder of [root, mine, tools]) mkdirSync(folder, { recursive: true });
cpSync(new URL("../../../../../herdr-app/mods/accounts/scripts", import.meta.url), join(appHome, "mods/workbench-accounts/scripts"), { recursive: true });
writeFileSync(join(root, ".workbench-root"), "");
writeFileSync(join(mine, "auth.json"), "{}");
writeFileSync(join(mine, "config.toml"), 'cli_auth_credentials_store = "file"\n');
codexSays(0);

test("a folder of the user goes in and out through the scripts, and nothing in it changes", async () => {
  assert.deepEqual([await listAccounts(), await readFolders()], [[], [{ source: "codex-work", id: "codex-work", folder: mine, use: true }]]);
  await useFolder("codex-work");
  const [a, ...others] = await listAccounts();
  assert.deepEqual([a.tool, a.id, a.home, a.status, a.pools, others, await readFolders()], ["codex", "codex-work", mine, undefined, [], [], []]);
  const { seen, ...facts } = await readRemoval(a.id);
  assert.deepEqual(facts, { status: "ready", email: a.account, sessions: 0, size: "", answers: ["unlink"], users: [] });
  await assert.rejects(removeAccount(a.id, "delete", seen), /^Error: Workbench only stops using /);
  await removalEnded(a.id);
  await assert.rejects(removeAccount(a.id, "unlink", `${seen}x`), /is another folder than the one that you saw/);
  await removeAccount(a.id, "unlink", seen);
  assert.deepEqual(await listAccounts(), []);
  assert.deepEqual([existsSync(join(mine, "auth.json")), readFileSync(join(mine, "auth.json"), "utf8")], [true, "{}"]);
  assert.ok(started.every(([python, flags, script]) => python === "/usr/bin/python3" && flags === "-ISB" && script.startsWith(`${appHome}/mods/workbench-accounts/scripts/`)));
});

test("a refusal is an error without the name of the program, and a login check says yes, no or nothing", async () => {
  await assert.rejects(useFolder("claude-gone"), { message: "Unknown folder, or one whose account exists already" });
  await useFolder("codex-work");
  assert.equal(await readLogin("codex-work"), "ok");
  codexSays(1);
  assert.notEqual(await readLogin("codex-work"), "ok");
  assert.equal(await readLogin("codex-gone"), null);
});
