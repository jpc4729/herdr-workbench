#!/usr/bin/env node
// How the sidebar learns the ID and account of each session, and keeps it when it closes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { onClock } from "../../../../support/clock.mjs";
import {
  home, root, appDir, bin, main, space, run, app, storage, SessionHistory, context, withStandIn, feat, claudeIn,
  codexIn, closedRec,
} from "../../../../support/hosts/spaces.mjs";

const {
  liveSessions, trackSessions, toolTerminals, sessionIds, SESSION_IDS, closedRow, historyKey,
} = await import("../../../../../../herdr-app/mods/spaces/list/sessions/closed.js");

test("a Claude's session ID is read again after each change of its state, as after a /clear", () => {
  const live = (at) => liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2")]), new Map([["t1", at], ["t2", at]]));
  let { tracked } = trackSessions(null, live(100));
  Object.assign(tracked.get("t1"), { id: "s1", idAt: 150 });
  Object.assign(tracked.get("t2"), { id: "c1", profile: "codex-work" });
  ({ tracked } = trackSessions(tracked, live(100)));
  assert.deepEqual([...tracked.values()].map((s) => [s.id, s.idAt, s.profile]), [["s1", 150, null], ["c1", null, "codex-work"]], "no change, no read");
  ({ tracked } = trackSessions(tracked, live(200)));
  for (const s of tracked.values()) {
    assert.deepEqual([s.id, s.profile, s.idAt, s.activeAt], [null, null, null, 200], "a new state needs a new identity");
  }
});

test("session IDs come only from Claude metadata, never resume arguments", () => {
  const ids = sessionIds([
    `t1\targv\tclaude\t--resume\told`, `t1\tclaude\t${root}/accounts/claude-regular/.claude\ts1\t${feat}\tclaude-regular`, `t2\tclaude\t${root}/accounts/claude-default/.claude\t\t${feat}\tclaude-default`, "t3\tclaude\tnot-a-home\ts3\t/w",
    "t4\targv\tcodex\t--no-daemon\tresume\tc1", "t5\targv\t/opt/bin/agy\t--conversation\ta1", "t6\targv\tcodex\t--no-daemon", "t7\targv\tcodex\tresume\t--last", "short", "",
  ].join("\n"));
  assert.deepEqual([...ids], [
    ["t1", { id: "s1", home: `${root}/accounts/claude-regular/.claude`, folder: feat, profile: "claude-regular" }],
  ]);
});

test("the session lookup script reads hc's foreground process and a Claude's config home", () => {
  const dir = mkdtempSync(join(tmpdir(), "closed-"));
  try {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "accounts/claude-regular/.claude/sessions"), { recursive: true });
    mkdirSync(join(dir, ".claude/sessions"), { recursive: true });
    const fg = { t1: { pid: 4242, argv: ["claude"] }, t2: { pid: 4343, argv: ["claude"] }, t4: { pid: 4444, argv: ["codex", "--no-daemon", "resume", "c1"] } };
    writeFileSync(join(dir, "bin/hc"), `#!/bin/sh\ncase "$2" in\n${Object.entries(fg).map(([t, f]) => `${t}) echo '${JSON.stringify({ foreground: f })}' ;;`).join("\n")}\n*) exit 1 ;;\nesac\n`, { mode: 0o755 });
    writeFileSync(join(dir, "accounts/claude-regular/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: feat }));
    writeFileSync(join(dir, ".claude/sessions/4343.json"), JSON.stringify({ pid: 4343, sessionId: "external", cwd: feat }));
    const accounts = join(dir, "accounts");
    symlinkSync(dir, join(accounts, "claude-linked"));
    mkdirSync(join(accounts, "claude-home"));
    symlinkSync(join(dir, ".claude"), join(accounts, "claude-home/.claude"));
    mkdirSync(join(accounts, "claude-dir/.claude"), { recursive: true });
    symlinkSync(join(dir, ".claude/sessions"), join(accounts, "claude-dir/.claude/sessions"));
    symlinkSync(join(dir, ".claude/sessions/4343.json"), join(accounts, "claude-regular/.claude/sessions/4343.json"));
    const lookup = () => sessionIds(execFileSync("zsh", ["-fc", SESSION_IDS, "zsh", dir, "t1", "", "t2", "", "t3", "", "t4", ""], { env: { ...process.env, HOME: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" }));
    assert.deepEqual([...lookup()], [
      ["t1", { id: "s1", home: join(dir, "accounts/claude-regular/.claude"), folder: feat, profile: "claude-regular" }],
    ], "t2 runs outside Workbench, t3 is not live and t4 runs Codex");
    mkdirSync(join(accounts, "claude-work/.claude/sessions"), { recursive: true });
    writeFileSync(join(accounts, "claude-work/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "old", cwd: feat }));
    assert.equal(lookup().has("t1"), false, "two managed homes claim the same PID");
    rmSync(join(accounts, "claude-work/.claude/sessions/4242.json"));
    for (const fields of [{ pid: 100 }, { kind: "background" }, { entrypoint: "sdk" }]) {
      writeFileSync(join(accounts, "claude-regular/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: feat, ...fields }));
      assert.equal(lookup().has("t1"), false, "the record must belong to this interactive Claude process");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("one lookup uses live foregrounds, reads Claude metadata and calls hc only for incomplete records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "foreground-"));
  const profile = join(dir, "accounts/claude-work/.claude");
  const open = [
    claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"),
    space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
    claudeIn("Fallback", main, "t4"),
  ];
  const args = [
    ["claude", "--resume", "old"], ["/bin/codex", "--no-daemon", "resume", "c1", "private prompt"],
    ["agy", "--conversation", "a1"], ["claude"],
  ];
  const raw = open.map(({ ps: [p] }, i) => ({
    address: p.terminal, state: "live", program: p.program, foreground: { pid: 100 + i, argv: args[i] },
  }));
  delete raw[3].foreground.pid;
  const calls = [], history = new SessionHistory("one"), cx = context();
  const exec = async (command, argv) => {
    calls.push([command, ...argv]);
    const env = { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}` };
    return { stdout: execFileSync(command, argv, { encoding: "utf8", env }) };
  };
  try {
    mkdirSync(join(profile, "sessions"), { recursive: true });
    const save = (sessionId) => writeFileSync(join(profile, "sessions/100.json"), JSON.stringify({ pid: 100, sessionId, cwd: main }));
    save("s1");
    writeFileSync(join(profile, "sessions/201.json"), JSON.stringify({ pid: 201, sessionId: "fallback", cwd: main }));
    writeFileSync(join(dir, "hc"), '#!/bin/sh\necho "$2" >> "$HOME/lookups"\necho \'{"foreground":{"pid":201,"name":"claude"}}\'\n', { mode: 0o755 });
    await withStandIn("appHome", () => join(dir, "test-app"), () => withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since: 10 }], async () => {
      const items = run(open);
      history.refresh(items, cx, raw);
      await cx.settle();
      assert.equal(calls.length, 1);
      assert.doesNotMatch(JSON.stringify(calls), /private prompt/);
      assert.deepEqual(readFileSync(join(dir, "lookups"), "utf8").trim().split("\n"), ["t4"]);
      assert.deepEqual(raw.map((t) => history.tracked.get(t.address).id), ["s1", null, null, "fallback"]);
      assert.deepEqual([history.tracked.get("t1").home, history.tracked.get("t1").folder], [profile, main]);
    })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("the ID timer never treats resume arguments as a verified account", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const raw = [{ address: "t2", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "c1"] } }];
  await withStandIn("exec", async (...call) => { calls.push(call); return { stdout: "" }; }, () =>
    withStandIn("terminals", () => raw, async () => {
      history.refresh(run([codexIn("Audit", feat, "t2")]), cx, raw, [{ address: "t2", since: 42 }]);
      assert.equal(history.tracked.get("t2").activeAt, 42, "tracking uses the same agent snapshot as the rows");
      raw[0] = { address: "t2", state: "live", foreground: { pid: 201, argv: ["agy", "--conversation", "a1"] } };
      const replacement = space("Plan", [[{ cwd: main, terminal: "t2", program: { agent: true, key: "antigravity" } }]]);
      history.refresh(run([replacement]), cx, raw);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, null);
      raw[0].foreground.argv[2] = "a2";
      let redraws = 0;
      cx.notify = () => { redraws++; };
      history.resolveIds(cx, true);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, null);
      assert.equal(redraws, 0, "a background ID update has no visible row to redraw");
      assert.deepEqual(calls, []);
    }));
});

// No helper runs here. The normal test home is isolated, as with HERDR_APP_HOME.
async function withRecovery(exec, fn) {
  const cx = context(), raw = [];
  const draw = (panel, spaces) => panel.refresh(run(spaces, raw), cx);
  await withStandIn("home", () => home, () => withStandIn("appHome", () => appDir, () =>
    withStandIn("terminals", () => raw, () => withStandIn("exec", exec, () => fn({ cx, raw, draw })))));
}

await test("a close before account verification cannot substitute the only listed account", async () => {
  storage.clear();
  const slow = Promise.withResolvers();
  await withRecovery(async (cmd, args) => {
    if (cmd === bin) return { code: 0, stdout: `x\tshared\tcodex\tcodex-default\t1m\t${feat}\tPrimary` };
    if (args.includes("t1:codex")) await slow.promise;
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: true, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.sleep(0);
    raw.pop();
    draw(panel, []);
    slow.resolve();
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined);
  });
});

test("a verified Claude close survives an unrelated child in the same folder", () => {
  const target = `${root}/accounts/claude-work/.claude/projects/x/closed.jsonl`;
  const row = { kind: "r", target, tool: "claude", profile: "claude-work" };
  const snap = { tool: "claude", id: "closed", profile: "claude-work", cwd: feat, verification: "verified" };
  const child = { address: "t2", state: "live", parent: "t1", cwd: feat, program: { key: "claude" } };
  assert.equal(closedRow([row], snap, toolTerminals([child], new Map())), row);
});

await test("a Codex resume without an account cannot erase a different account's history", async () => {
  storage.clear();
  const kept = { ...closedRec("shared", Date.now()), kind: "x", tool: "codex", profile: "codex-default", target: "shared" };
  storage.set("workbench-spaces.closed", JSON.stringify([kept]));
  await withRecovery(async () => { throw Error("no helper for a temporary terminal"); }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: false, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [kept]);
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [], "do not offer a possibly live session");
    panel.reopenLast(cx);
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].reopened, undefined);
    raw.pop();
    draw(panel, []);
    await cx.settle();
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [kept]);
  });
});

await test("recovery resolves equal IDs by account through closing, menu selection and live removal", async () => {
  storage.clear();
  app.runs = [];
  const profiles = ["codex-default", "codex-regular"];
  const listing = profiles.map((p, i) => `x\tshared\tcodex\t${p}\t${i}h\t${feat}\tTitle ${p}`).join("\n");
  const exec = async (cmd, args) => {
    if (cmd === bin) return { code: 0, stdout: listing };
    const verified = {};
    for (const [i, profile] of profiles.entries()) {
      const t = `t${i}`;
      if (args.includes(`${t}:codex`)) verified[t] = { tool: "codex", id: "shared", profile, folder: feat, created_ms: 100 + i, pid: 200 + i };
    }
    return { code: 0, stdout: JSON.stringify({ failed: [], verified }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const spaces = profiles.map((p, i) => codexIn(p, feat, `t${i}`));
    const terminals = profiles.map((_, i) => ({
      address: `t${i}`, state: "live", keep: true, created_ms: 100 + i,
      foreground: { pid: 200 + i, argv: i ? ["codex", "resume", "shared"] : ["codex"] },
    }));
    raw.push(...terminals);
    draw(panel, spaces);
    await cx.settle();
    const other = closedRec("shared", Date.now() - 1000);
    storage.set("workbench-spaces.closed", JSON.stringify([other]));
    raw.pop();
    draw(panel, spaces.slice(0, 1));
    await cx.settle();
    const records = () => JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual(records().map((s) => s.profile), ["codex-regular", "claude-default"], "the other live account does not mask this close");
    raw.pop();
    draw(panel, []);
    await cx.settle();
    const list = records();
    assert.deepEqual(list.map((s) => s.profile), ["codex-default", "codex-regular", "claude-default"]);
    assert.equal(new Set(list.map(historyKey)).size, 3);
    panel.reopen(list[1], cx);
    assert.deepEqual(app.runs, [["space.new", { folder: feat, machine: "", argv: [bin, "--here", "--session", "shared", "--account", "codex-regular"] }]]);
    assert.deepEqual(records().map((s) => Boolean(s.reopened)), [false, true, false]);
    raw.push(terminals[1]);
    draw(panel, [spaces[1]]);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex-default", "claude-default"]);
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex-default", "claude-default"], "an argv lookup cannot delete the other account");
  });
});

await test("a status change cannot move a verified Codex ID to another account, and an empty probe withdraws verification", async () => {
  for (const withdrawn of [false, true]) {
    storage.clear();
    const slow = Promise.withResolvers(), started = Promise.withResolvers();
    let probes = 0;
    const exec = async (cmd) => {
      if (cmd === bin) {
        const profiles = withdrawn ? ["codex-default", "codex-regular"] : ["codex-default"];
        return { code: 0, stdout: profiles.map((p) => `x\tsame\tcodex\t${p}\t0m\t${feat}\tAudit`).join("\n") };
      }
      const t1 = { tool: "codex", id: "same", profile: "codex-regular", folder: feat, created_ms: 100, pid: 200 };
      if (++probes === 2) {
        started.resolve();
        if (!withdrawn) await slow.promise;
      }
      return { code: 0, stdout: JSON.stringify({ failed: [], verified: probes === 1 ? { t1 } : {} }) };
    };
    await withRecovery(exec, async ({ cx, raw }) => {
      const panel = new SessionHistory("one"), open = run([codexIn("Audit", feat, "t1")]);
      raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex", "resume", "same"] } });
      panel.followClosed(open, cx, raw, []);
      await cx.settle();
      assert.equal(panel.tracked.get("t1").profile, "codex-regular");
      if (withdrawn) {
        panel.resolveIds(cx, true);
        await cx.settle();
      } else {
        panel.followClosed(open, cx, raw, [{ address: "t1", since: Date.now() }]);
        await started.promise;
        await cx.sleep(0);
      }
      raw.pop();
      panel.followClosed([], cx, raw);
      slow.resolve();
      await cx.settle();
      assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed") ?? "[]"), [], withdrawn ? "withdrawn" : "pending");
    });
  }
});

await test("agent reports across frames share one save while each Claude ID stays current", async () => {
  const calls = [];
  let id = "first";
  await withRecovery(async (cmd, args) => {
    calls.push([cmd, ...args.slice(4)]);
    const t1 = { tool: "claude", id, profile: "claude-default", pid: 100, created_ms: 200, folder: feat };
    const stdout = cmd === "zsh" ? `t1\tclaude\t${root}/accounts/claude-default/.claude\t${id}\t${feat}\tclaude-default\n`
      : JSON.stringify({ verified: { t1 } });
    return { code: 0, stdout };
  }, ({ cx, raw }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([claudeIn("Fix", feat, "t1"), codexIn("Check", feat, "t2")]);
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    const draw = () => panel.followClosed(items, cx, raw, raw.map(({ address }) => ({ address, since: Date.now() })));
    draw();
    await pass(3000);
    assert.equal(panel.tracked.get("t1").id, "first");
    calls.length = 0;
    for (let i = 0; i < 20; i++) {
      id = `change-${i}`;
      draw();
      await pass(100);
      assert.equal(panel.tracked.get("t1").id, id);
    }
    await pass(3000);
    assert.deepEqual(calls.filter(([cmd]) => cmd === "python3"), [["python3", "t1:claude", "t2:codex"]]);
    assert.equal(calls.length, 21, "one PID lookup for each new identity, with a single snapshot");
    assert.equal(panel.tracked.get("t1").id, "change-19");
  }));
});

await test("status changes during one Claude lookup share a single follow-up before the recovery save", async () => {
  const held = Promise.withResolvers(), reads = [];
  let id = "first";
  await withRecovery(async (cmd) => {
    if (cmd !== "zsh") return { code: 0, stdout: '{"verified":{}}' };
    const seen = id;
    reads.push(seen);
    if (seen === "first") await held.promise;
    return { code: 0, stdout: `t1\tclaude\t${root}/accounts/claude-default/.claude\t${seen}\t${feat}\tclaude-default\n` };
  }, ({ cx, raw }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([claudeIn("Fix", feat, "t1")]);
    raw.push({ address: "t1", state: "live", keep: true });
    for (id of ["first", "middle", "last"]) {
      panel.followClosed(items, cx, raw, [{ address: "t1", since: Date.now() }]);
      await pass(100);
    }
    assert.deepEqual(reads, ["first"]);
    held.resolve();
    await pass(100);
    assert.deepEqual(reads, ["first", "last"]);
    assert.equal(panel.tracked.get("t1").id, "last");
  }));
});

for (const [delay, changes] of [[100, ["after"]], [200, ["middle", "after"]]]) await test(`a Claude closing ${delay} ms after a change keeps its latest ID`, async () => {
  storage.clear();
  let id = "before";
  const config = `${root}/accounts/claude-default/.claude`;
  await withRecovery(async (cmd) => {
    const stdout = cmd === "zsh" ? `t1\tclaude\t${config}\t${id}\t${feat}\tclaude-default\n`
      : cmd === bin ? `r\t${config}/projects/x/after.jsonl\tclaude\tclaude-default\t0m\t${feat}\tFix` : '{"verified":{}}';
    return { code: 0, stdout };
  }, ({ cx, raw }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([claudeIn("Fix", feat, "t1")]);
    raw.push({ address: "t1", state: "live", keep: true });
    panel.followClosed(items, cx, raw);
    await pass(3000);
    for (id of changes) {
      panel.followClosed(items, cx, raw, [{ address: "t1", since: Date.now() }]);
      await pass(delay);
    }
    raw.pop();
    panel.followClosed([], cx, raw);
    await pass(30_000);
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed") ?? "[]").map((s) => s.id), ["after"]);
  }));
});

await test("new terminals, closes and a forced probe go ahead of queued status changes", async () => {
  const calls = [];
  await withRecovery(async (cmd, args) => {
    calls.push(args.slice(4));
    return { code: 0, stdout: '{"verified":{}}' };
  }, ({ cx, raw }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one");
    const draw = () => panel.followClosed(run(raw.map(({ address }) => codexIn(address, feat, address))), cx, raw,
      [{ address: "t1", since: Date.now() }]);
    raw.push({ address: "t1", state: "live", keep: true, created_ms: 10 });
    draw();
    await pass(100);
    raw.push({ address: "t2", state: "live", keep: true, created_ms: Date.now() });
    draw();
    await pass(200);
    assert.deepEqual(calls.splice(0), [["t1:codex"], ["t1:codex", "t2:codex"]], "even a brief session gets a live probe");
    raw.pop();
    draw();
    await pass(100);
    assert.deepEqual(calls.splice(0), [["t1:codex", "t2:none"]]);
    raw.push({ address: "t3", state: "live", keep: true, created_ms: Date.now() });
    draw();
    await pass(3000);
    calls.length = 0;
    draw();
    await pass(100);
    panel.resolveIds(cx, true, raw);
    await pass(100);
    assert.deepEqual(calls, [["t1:codex", "t3:codex"]], "a pending report is not a failed save");
    await pass(3000);
    assert.equal(calls.length, 1, "the force consumed the pending batch");
  }));
});

await test("a snapshot cannot name a replacement with the same address and tool", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args);
    if (requests.length === 1) await slow.promise;
    const t1 = { tool: "codex", id: "old", profile: "codex-default", folder: feat, created_ms: 100, pid: 200 };
    return { code: 0, stdout: JSON.stringify({ failed: [], verified: { t1 } }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1"), open = [codexIn("One", feat, "t1")];
    raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex"] } });
    draw(panel, open);
    await cx.sleep(0);
    raw[0].foreground = { pid: 201, argv: ["codex", "resume", "new"] };
    draw(panel, open);
    slow.resolve();
    await cx.settle();
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, null);
    assert.equal(panel.tracked.get("t1").possible, "new");
    assert.ok(!panel.tracked.get("t1").profile);
  });
});

await test("recovery retries only reported failures with later requests winning", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(3));
    if (requests.length === 1) {
      await slow.promise;
      return { code: 1, stdout: '{"failed":["t2","t3"],"verified":{}}', stderr: "Unavailable" };
    }
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = ["t1", "t2", "t3"].map((t) => codexIn(t, feat, t));
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true })));
    draw(panel, open);
    await cx.sleep(0);
    raw.pop();
    draw(panel, open.slice(0, 2));
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests, [["--report", "t1:codex", "t2:codex", "t3:codex"], ["--report", "t3:none", "t2:codex"]]);
  });
});

await test("a persistent recovery failure cannot starve other terminals of periodic verification", async () => {
  const requests = [];
  await withRecovery(async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(4));
    return { code: 1, stdout: '{"failed":["t2"],"verified":{}}', stderr: "Unavailable" };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
    await cx.settle();
    for (let i = 0; i < 2; i++) {
      panel.resolveIds(cx, true);
      await cx.settle();
    }
    assert.deepEqual(requests[1], ["t2:codex"]);
    assert.deepEqual(requests[2].sort(), ["t1:codex", "t2:codex"]);
  });
});

await test("the recovery timer retries all addresses if the failure report is missing or invalid", async () => {
  for (const stdout of ['{"failed":["t2","t3"]}', "", "{"]) {
    const requests = [];
    const exec = async (cmd, args) => {
      if (cmd === "zsh") return { code: 0, stdout: "" };
      requests.push(args.slice(4));
      if (requests.length === 1) return { code: 1, stdout, stderr: "Unavailable" };
      return { code: 0, stdout: '{"failed":[],"verified":{}}' };
    };
    await withRecovery(exec, async ({ cx, raw, draw }) => {
      const panel = new SessionHistory("c1");
      raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
      draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
      await cx.settle();
      panel.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests, [["t1:codex", "t2:codex"], ["t1:codex", "t2:codex"]]);
    });
  }
});

await test("an older close lookup cannot replace the result of a later close", async () => {
  storage.clear();
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
  const open = run([codexIn("Audit", feat, "t1")]);
  const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
  let calls = 0;
  await withStandIn("exec", async () => {
    const earlier = !calls++;
    if (earlier) { reading.resolve(); await slow.promise; }
    return { code: 0, stdout: `x\tsame\tcodex\tcodex-default\t0m\t${feat}\t${earlier ? "Before" : "After"}` };
  }, async () => {
    history.refresh(open, cx, raw);
    await cx.settle();
    Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
    history.refresh([], cx, []);
    await reading.promise;
    history.refresh(open, cx, raw);
    await cx.sleep(0);
    Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
    history.refresh([], cx, []);
    for (let i = 0; i < 10 && !storage.get("workbench-spaces.closed"); i++) await cx.sleep(0);
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].title, "After");
    slow.resolve();
    await cx.settle();
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].title, "After");
  });
});

await test("a delayed listing cannot put back a session that resumed, or commit while disconnected", async () => {
  for (const replacement of ["resumed", "disconnected", "reopening", "unresolved"]) {
    storage.clear();
    const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
    const open = run([codexIn("Audit", feat, "t1")]);
    const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
    let layout = "ready";
    await withStandIn("machines", () => [{ name: null, layout }], () => withStandIn("exec", async () => {
      reading.resolve();
      await slow.promise;
      return { code: 0, stdout: `x\tsame\tcodex\tcodex-default\t0m\t${feat}\tAudit` };
    }, async () => {
      history.refresh(open, cx, raw);
      await cx.settle();
      Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
      history.refresh([], cx, []);
      await reading.promise;
      if (replacement === "resumed") {
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "unresolved") {
        raw[0].foreground.argv = ["codex"];
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "disconnected") layout = "loading";
      else {
        const record = { ...closedRec("same", Date.now()), kind: "x", tool: "codex", profile: "codex-default", target: "same", reopened: { by: "other", at: Date.now() } };
        storage.set("workbench-spaces.closed", JSON.stringify([record]));
      }
      const before = storage.get("workbench-spaces.closed");
      slow.resolve();
      await cx.settle();
      assert.equal(storage.get("workbench-spaces.closed"), before, replacement);
    }));
  }
});

await test("recovery follows only kept local root agents, through moves, disconnects and window reopen", async () => {
  const requests = [];
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push([command, ...args]);
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = [
      claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2a"),
      space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
      codexIn("Remote", "/w", "dev/t4", { machine: "dev" }),
      codexIn("Parked", feat, "t5"), claudeIn("Child", feat, "t6"),
    ];
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true, program: p.program })));
    raw[4].keep = false;
    raw[5].parent = "t8";
    await withStandIn("checking", () => true, () => draw(panel, open));
    await withStandIn("appHome", () => "/tmp/test", async () => {
      draw(new SessionHistory("isolated"), open);
      await cx.settle();
    });
    assert.deepEqual(requests, []);
    draw(panel, open);
    await cx.settle();
    const command = ["python3", "-I", `${root}/bin/workbench-recovery.py`, "snapshot", "--report"];
    const all = [...command, "t1:claude", "t2a:codex", "t3:agy"];
    assert.deepEqual(requests, [all], "the helper can identify a fresh Codex even without a resume argument");
    open[0] = claudeIn("Moved", feat, "t1");
    draw(panel, open);
    await cx.settle();
    for (const layout of ["loading", "unavailable", null]) {
      await withStandIn("machines", () => layout ? [{ name: null, layout }] : [], async () => {
        draw(panel, []);
        panel.resolveIds(cx, true);
        await cx.settle();
      });
    }
    assert.deepEqual(requests, [all], "neither a move nor a lost connection means close");
    const reopened = new SessionHistory("c2");
    draw(reopened, open);
    await cx.settle();
    assert.deepEqual(requests, [all, all]);
    const reports = [{ address: "t2a", since: 100 }];
    await withStandIn("agents", () => reports, async () => {
      for (let i = 0; i < 10; i++) {
        reports[0].since++;
        draw(reopened, open);
      }
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t2a:codex"]], "one retry for a burst of changes");
      reopened.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [all], "the regular ID timer also finds sessions saved after launch");
      raw[0].program = { key: "shell", shell: true };
      raw.splice(2, 1);
      draw(reopened, [open[1]]);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t1:none", "t3:none"]], "a return to the shell and a closed pane");
    });
  });
});

await test("a delayed snapshot and ID lookup cannot win over a close or a replacement at the same address", async () => {
  const requests = [], slow = Promise.withResolvers();
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push(args.slice(4));
    if (requests.length <= 1) await slow.promise;
    const stdout = args[1] === SESSION_IDS && args.includes("t2") ? `t1\tclaude\t${root}/accounts/claude-default/.claude\ts1\t${feat}\tclaude-default\n` : "";
    return { code: 0, stdout, stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" }, { address: "t2", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1"), claudeIn("Docs", feat, "t2")]);
    await cx.sleep(0);
    assert.deepEqual(requests, [["t1:claude", "t2:claude"]]);
    raw.length = 0;
    draw(panel, []);
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [codexIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    assert.equal(requests.length, 1, "a second writer cannot overtake the first one");
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests[1].sort(), ["t1:codex", "t2:none"]);
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, null, "the old Claude ID cannot attach to the new Codex");
  });
});

await test("a failed snapshot never delays a queued close, and a failed close retries on the timer", async () => {
  const requests = [], slow = Promise.withResolvers();
  app.notes = [];
  const exec = async (command, args) => {
    if (command === "python3") {
      requests.push(args.at(-1));
      if (requests.length === 1) return slow.promise;
      if (requests.length === 2) return { code: 1, stderr: "Unavailable" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    raw.length = 0;
    draw(panel, []);
    slow.reject(new Error("Unavailable"));
    await cx.settle();
    draw(panel, []);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none"]);
    assert.deepEqual(app.notes.map((n) => n.level), ["warning"], "warn only once during an outage");
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none", "t1:none"]);
  });
});

await test("the sidebar keeps a closed Claude session once workbench lists it, never a moved or live one, and drops it when live again", async () => {
  storage.clear();
  const target = `${root}/accounts/claude-default/.claude/projects/x/s1.jsonl`;
  let listing = `r\t${target}\tclaude\tclaude-default\t0m\t${feat}\tFix login\n`;
  const looks = [];
  const exec = async (_cmd, args) => {
    if (args[1] === SESSION_IDS) return { code: 0, stdout: args.slice(3).includes("t1") ? `t1\tclaude\t${root}/accounts/claude-default/.claude\ts1\t${feat}\tclaude-default\n` : "", stderr: "" };
    if (args[0] === "-fc") return { code: 0, stdout: "", stderr: "" }; // no folder is gone
    assert.equal(_cmd, bin);
    assert.equal(args[0], "--sessions-batch");
    looks.push(args.at(-1));
    return { code: 0, stdout: listing, stderr: "" };
  };
  await withStandIn("exec", exec, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => panel.followClosed(run([]), cx));
    assert.equal(panel.tracked, null, "nothing is followed before this computer's layout is ready");
    panel.followClosed(open, cx);
    await cx.settle();
    assert.equal(panel.tracked.get("t1").id, "s1");
    panel.followClosed(run([claudeIn("Elsewhere", feat, "t1")]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("workbench-spaces.closed")], [[], undefined], "a session that moved to another space is not closed");
    listing = "";
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("workbench-spaces.closed")], [[feat, feat, feat], undefined], "one that workbench never lists is not kept");
    panel.followClosed(open, cx);
    await cx.settle();
    listing = `r\t${target}\tclaude\tclaude-default\t0m\t${feat}\tFix login\n`;
    panel.tracked.set("t2", { ...panel.tracked.get("t1"), terminal: "t2" });
    panel.confirmClosed({ ...panel.tracked.get("t1") }, cx);
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "one that is live again in another terminal is not closed");
    panel.tracked.delete("t2");
    panel.followClosed(run([]), cx);
    await cx.settle();
    const [kept] = JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual([kept.id, kept.target, kept.title, kept.folder, kept.path, kept.repo, kept.checkout], ["s1", target, "Fix login", feat, feat, "kit/aspen", "feat-x"]);
    app.runs = [];
    panel.reopen(kept, cx);
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "live again, it leaves the list");
    panel.followClosed(run([]), cx);
    await cx.settle();
    panel.reopenLast(cx);
    await cx.settle();
    assert.equal(app.runs.length, 2, "reopened, live and closed again, it is offered again");
  });
});

await test("a session that closes just before its account is removed does not come back, and one after a reconnect is kept", async () => {
  storage.clear();
  const listed = Promise.withResolvers();
  const exec = async () => {
    await listed.promise;
    return { code: 0, stdout: `r\t${root}/accounts/claude-work/.claude/projects/x/s1.jsonl\tclaude\tclaude-work\t0m\t${feat}\tFix login\n`, stderr: "" };
  };
  await withStandIn("exec", exec, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    panel.followClosed(run([]), cx);
    const closed = { terminal: "t1", tool: "claude", id: "s1", profile: "claude-work", cwd: feat, path: feat };
    panel.confirmClosed(closed, cx);
    await cx.sleep(0);
    panel.forget("claude-work", cx);
    listed.resolve();
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), []);
    panel.forgotten.set("claude-work", Date.now() - 1);
    panel.confirmClosed(closed, cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.id), ["s1"]);
  });
});

/** Wait until the clock shows a later time than now. */
async function nextMs() {
  for (const now = Date.now(); Date.now() === now;) await new Promise((resolve) => setImmediate(resolve));
}

await test("the sidebar reads a Claude's session ID again when its state changes, and keeps one idle for minutes under the ID read after that", async () => {
  storage.clear();
  let id = "s1", reads = 0, since = Date.now();
  const listing = [`r\t${root}/accounts/claude-default/.claude/projects/x/s1.jsonl\tclaude\tclaude-default\t10m\t${feat}\tBefore the clear`, `r\t${root}/accounts/claude-default/.claude/projects/x/s2.jsonl\tclaude\tclaude-default\t10m\t${feat}\tAfter it`].join("\n");
  const exec = async (_cmd, args) => {
    if (args[1] !== SESSION_IDS) return { code: 0, stdout: listing, stderr: "" };
    reads++;
    return { code: 0, stdout: `t1\tclaude\t${root}/accounts/claude-default/.claude\t${id}\t${feat}\tclaude-default\n`, stderr: "" };
  };
  await withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since }], async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    panel.followClosed(open, cx);
    await cx.settle();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [1, "s1"], "no state change, no read");
    // A /clear: the state changes, and with it the session, after the last read.
    await nextMs();
    id = "s2";
    since = Date.now();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [2, "s2"]);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.id), ["s2"], "idle for 10 minutes, kept under the ID read after its last state change");
    storage.clear();
    panel.followClosed(open, cx);
    await cx.settle();
    await nextMs();
    id = "s3";
    since = Date.now();
    panel.followClosed(open, cx);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "one closed before its ID was read again is not kept");
  }));
});

await test("the sidebar keeps only the account verified by a live Codex snapshot, and drops it once resumed", async () => {
  storage.clear();
  const own = `x\tc1\tcodex\tcodex-regular\t1h\t${feat}\tAudit the API\n`;
  const other = `x\tc1\tcodex\tcodex-default\t0m\t${feat}\tOther account\n`;
  const snapshot = { terminal: "t5", tool: "codex", id: "c1", profile: "codex-regular", folder: feat, pid: 101, created_ms: 10 };
  const report = (s) => JSON.stringify({ failed: [], verified: s ? { t5: s } : {} });
  let listing = other, response = report(snapshot);
  const exec = async (cmd, args) => ({
    code: 0, stdout: cmd === "python3" ? (args.includes("t5:codex") ? response : "") : listing, stderr: "",
  });
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = async (argv = ["codex"]) => {
      raw.push({ address: "t5", keep: true, state: "live", foreground: { pid: 101, argv } });
      draw(panel, [codexIn("Audit", feat, "t5")]);
      await cx.settle();
    };
    const close = async () => {
      raw.length = 0;
      draw(panel, []);
      await cx.settle();
    };
    await open(["codex", "resume", "c1"]);
    await close();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "an omitted account never transfers its thread to another account");
    listing = other + own;
    await open();
    await close();
    const [kept] = JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual([kept.id, kept.kind, kept.profile, kept.title, kept.folder, kept.checkout], ["c1", "x", "codex-regular", "Audit the API", feat, "feat-x"]);
    await open(["codex", "resume", "c1"]);
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "resumed, it leaves the list");
    response = report({ ...snapshot, profile: "codex-default" });
    raw[0].foreground.pid = 102;
    draw(panel, [codexIn("Replacement", feat, "t5")]);
    await cx.settle();
    await close();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "a reply for an old process in the same terminal cannot provide the new account");
    response = report(snapshot);
    await open();
    response = report(null);
    panel.resolveIds(cx, true, raw);
    await cx.settle();
    await close();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "a snapshot with no identity retires the previous chat");
  });
});

test("a live session drops the closed records of its account only, and none while its account is unknown", () => {
  storage.clear();
  const panel = new SessionHistory("copy"), cx = context();
  const records = ["codex-team", "codex-default"].map((profile) => ({ ...closedRec("shared", Date.now()), kind: "x", target: "shared", tool: "codex", profile }));
  storage.set("workbench-spaces.closed", JSON.stringify(records));
  const kept = () => JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.profile);
  panel.tracked = new Map([["t1", { id: "shared", tool: "codex", profile: null }]]);
  panel.removeLive(cx);
  assert.deepEqual(kept(), ["codex-team", "codex-default"]);
  panel.tracked.get("t1").profile = "codex-default";
  panel.removeLive(cx);
  assert.deepEqual(kept(), ["codex-team"]);
});
