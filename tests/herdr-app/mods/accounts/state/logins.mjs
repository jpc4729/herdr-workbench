#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { actionOf } from "../../../../../herdr-app/mods/accounts/model/rows.js";
import { CONNECTING, app, dialog, plain, reopened, settle, storage } from "../support/dialog.mjs";

const failing = (d, ids) => { d.view.accounts.refreshError = { keys: new Set(ids), reason: "offline" }; };

test("a late check for a previous failure cannot expire an account with fresh usage", async () => {
  const refresh = Promise.withResolvers(), status = Promise.withResolvers();
  const d = await dialog({ ready: [plain("codex-default", 1, 2)], status: () => status.promise, on: { "list --refresh": () => refresh.promise } });
  assert.deepEqual(d.checked, ["codex-default"]);
  d.ready = [plain("codex-default")];
  refresh.resolve();
  await settle();
  status.resolve(3);
  await settle();
  assert.equal(actionOf(d.view.accounts.list[0], d.view.logins.of(d.view.accounts.list[0])), null);
});

test("after a login, the dialog opens on the account and checks it once, also during a refresh", async () => {
  storage.set(CONNECTING, JSON.stringify({ tool: "codex", id: "codex-default", at: Date.now() / 1000 }));
  const status = Promise.withResolvers(), d = await reopened({ ready: [plain("claude-default"), plain("codex-default", null)], status: () => status.promise });
  status.resolve(0);
  await settle();
  assert.deepEqual([d.checked, d.view.logins.connected, storage.size], [["codex-default"], "codex-default", 0]);
  assert.match(d.spoken(), /^Codex · default, .* Connected\.$/);
});

test("only a clear no of the tool is a login that expired", async () => {
  for (const [code, says] of [[0, false], [1, false], [2, false], [3, true], [127, false]]) {
    const d = await dialog({ ready: [plain("claude-default")], status: () => code });
    failing(d, ["claude-default"]);
    d.view.logins.check(d.cx);
    await settle();
    assert.equal(d.text().includes("Login expired."), says, code);
  }
  const d = await dialog({ ready: [plain("claude-default")], status: () => { throw Error("no such program"); } });
  failing(d, ["claude-default"]);
  d.view.logins.check(d.cx);
  await settle();
  assert.ok(!d.text().includes("Login expired."));
});

test("a burst of failed refreshes checks each login once, at most four at a time", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => `claude-${i}`);
  let active = 0, peak = 0;
  const d = await dialog({ ready: ids.map((id) => plain(id)), status: async () => {
    peak = Math.max(peak, ++active);
    await new Promise(setImmediate);
    active--;
    return 1;
  } });
  failing(d, ids);
  d.view.logins.check(d.cx);
  d.view.logins.check(d.cx);
  while (d.view.logins.active.size) await new Promise(setImmediate);
  assert.deepEqual([peak, d.checked], [4, ids]);
});

test("a second failed refresh waits until the same account's check ends", async () => {
  const first = Promise.withResolvers(), d = await dialog({ ready: [plain("claude-default")], status: () => d.checked.length === 1 ? first.promise : 0 }), { accounts, logins } = d.view;
  failing(d, ["claude-default"]);
  logins.check(d.cx);
  accounts.list = [{ ...accounts.list[0], tried: 2 }];
  logins.check(d.cx);
  await settle();
  assert.equal(d.checked.length, 1);
  first.resolve(3);
  await settle();
  assert.deepEqual([d.checked.length, logins.of(accounts.list[0]), app.open], [2, "ok", true]);
});
