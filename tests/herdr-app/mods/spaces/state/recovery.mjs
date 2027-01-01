#!/usr/bin/env node
// How the sidebar learns the ID and account of each session, and keeps it when it closes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { onClock } from "../../../support/clock.mjs";
import { until } from "../../../support/herdr.mjs";
import {
  home, accountsApp, main, reopened, space, run, app, storage, SessionHistory, context, withStandIn, feat, claudeIn,
  codexIn, closedRec, savedRow, asksIndex, indexAnswer, uuid,
} from "../../../support/hosts/spaces.mjs";

const {
  liveSessions, trackSessions, toolTerminals, isCertain, historyKey,
} = await import("../../../../../herdr-app/mods/spaces/model/closed.js");

const agyIn = (id, cwd, terminal) => space(id, [[{ cwd, terminal, program: { agent: true, key: "antigravity" } }]]);
/** The recently closed sessions. */
const closed = () => JSON.parse(storage.get("workbench-spaces.closed") ?? "[]");

/**
 * A Workbench with accounts. `answer` has the session of each terminal, or gives them for the look with this number.
 * `asked` has the terminals of each look, `written` the labels that changed, `saved` the sessions in the index, and
 * `index` what else it was asked.
 */
async function withLooks(answer, fn) {
  const cx = context(), raw = [], asked = [], written = [], saved = [], index = [];
  const exec = async (_cmd, args) => {
    if (!asksIndex(args)) return { code: 0, stdout: "", stderr: "" }; // no folder is gone
    const input = JSON.parse(args.at(-1)), { op, live } = input;
    if (op !== "identify") { index.push(input); return indexAnswer(args, saved); }
    asked.push(live.map((t) => t.terminal).join());
    const found = typeof answer === "function" ? await answer(asked.length) : answer;
    return { code: 0, stdout: JSON.stringify({ live: live.map((t) => {
      const s = found[t.terminal];
      return { ...t, profile: "", id: "", ...(s?.profile ? { label: `${s.profile}:${s.id}:${t.pid}` } : {}), ...s };
    }) }) };
  };
  app.hc = async (args) => {
    const [, address, label] = args, t = raw.find((one) => one.address === address);
    written.push(args.join(" "));
    if (t) t.labels = { "workbench.session": label.slice(label.indexOf("=") + 1) };
    return { code: 0 };
  };
  const draw = (panel, spaces) => panel.refresh(run(spaces, raw), cx);
  await withStandIn("home", () => home, () => withStandIn("appHome", () => accountsApp, () => withStandIn("terminals", () => raw, () =>
    withStandIn("exec", exec, () => fn({ cx, raw, draw, asked, written, saved, index })))));
}

test("a Claude can have another session after each change of its state, as after a /clear, and a Codex keeps its own", () => {
  const live = (at) => liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2")]), new Map([["t1", at], ["t2", at]]));
  let { tracked } = trackSessions(null, live(100));
  Object.assign(tracked.get("t1"), { id: "s1", profile: "claude-work", idAt: 150 });
  Object.assign(tracked.get("t2"), { id: "c1", profile: "codex-work", idAt: 150 });
  const ids = () => [...tracked.values()].map((s) => [s.id, s.profile, s.idAt, s.activeAt]);
  ({ tracked } = trackSessions(tracked, live(100)));
  assert.deepEqual(ids(), [["s1", "claude-work", 150, 100], ["c1", "codex-work", 150, 100]]);
  ({ tracked } = trackSessions(tracked, live(200)));
  assert.deepEqual(ids(), [[null, null, null, 200], ["c1", "codex-work", 150, 200]]);
});

test("a Claude that closes is certain beside a worker with no known session, and not beside another Claude", () => {
  const snap = { tool: "claude", id: "closed", profile: "claude-work", cwd: feat };
  const other = { address: "t2", state: "live", cwd: feat, program: { key: "claude" } };
  assert.deepEqual([{ ...other, parent: "t1" }, other].map((t) => isCertain(snap, toolTerminals([t], new Map()))), [true, false]);
});

await test("the arguments of a program prove no session, also not at a later look", () => withLooks({}, async ({ cx, raw, asked }) => {
  const history = new SessionHistory("one");
  raw.push({ address: "t2", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "c1"] } });
  history.refresh(run([codexIn("Audit", feat, "t2")]), cx, raw, [{ address: "t2", since: 42 }]);
  assert.equal(history.tracked.get("t2").activeAt, 42, "tracking uses the same agent snapshot as the rows");
  raw[0].foreground = { pid: 201, argv: ["agy", "--conversation", "a1"] };
  history.refresh(run([agyIn("Plan", main, "t2")]), cx, raw);
  await cx.settle();
  const seen = () => { const { id, profile, possible } = history.tracked.get("t2"); return [id, profile, possible]; };
  assert.deepEqual([seen(), asked.splice(0)], [[null, null, "a1"], ["t2"]]);
  let redraws = 0;
  cx.notify = () => { redraws++; };
  history.lookAgain(cx);
  await cx.settle();
  assert.deepEqual([seen(), asked, redraws], [[null, null, "a1"], ["t2"], 0], "a background look has no visible row to redraw");
}));

await test("a session that closes before its first look ends is not kept for another account", async () => {
  storage.clear();
  const slow = Promise.withResolvers();
  await withLooks(async () => { await slow.promise; return {}; }, async ({ cx, raw, draw, saved }) => {
    saved.push(savedRow("codex-default", "shared", "Primary"));
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: true, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.sleep(0);
    raw.pop();
    draw(panel, []);
    slow.resolve();
    await cx.settle();
    assert.deepEqual(closed(), []);
  });
});

await test("a Codex resume without an account cannot erase a different account's history", async () => {
  storage.clear();
  const record = { ...closedRec("shared", Date.now()), tool: "codex", profile: "codex-default" };
  storage.set("workbench-spaces.closed", JSON.stringify([record]));
  await withLooks({}, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: false, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.settle();
    assert.deepEqual(closed(), [record]);
    panel.showHistory({ repo: record.repo }, cx);
    assert.deepEqual(panel.history.records, [], "do not offer a possibly live session");
    panel.reopenLast(cx);
    assert.equal(closed()[0].reopened, undefined);
    raw.pop();
    draw(panel, []);
    await cx.settle();
    panel.showHistory({ repo: record.repo }, cx);
    assert.deepEqual(panel.history.records, [record]);
  });
});

await test("recovery resolves equal IDs by account through closing, menu selection and live removal", async () => {
  const id = uuid(1), profiles = ["codex-default", "codex-regular"];
  storage.clear();
  app.runs = [];
  await withLooks({ t0: { profile: profiles[0], id }, t1: { profile: profiles[1], id } }, async ({ cx, raw, draw, saved }) => {
    saved.push(...profiles.map((p) => savedRow(p, id, `Title ${p}`)));
    const panel = new SessionHistory("c1"), spaces = profiles.map((p, i) => codexIn(p, feat, `t${i}`));
    const terminals = profiles.map((_, i) => ({
      address: `t${i}`, state: "live", keep: true, created_ms: 100 + i,
      foreground: { pid: 200 + i, argv: i ? ["codex", "resume", id] : ["codex"] },
    }));
    raw.push(...terminals);
    draw(panel, spaces);
    await cx.settle();
    storage.set("workbench-spaces.closed", JSON.stringify([closedRec(id, Date.now() - 1000)]));
    raw.pop();
    draw(panel, spaces.slice(0, 1));
    await cx.settle();
    assert.deepEqual(closed().map((s) => s.profile), ["codex-regular", "claude-default"], "the other live account does not mask this close");
    raw.pop();
    draw(panel, []);
    await cx.settle();
    const list = closed();
    assert.deepEqual(list.map((s) => s.profile), ["codex-default", "codex-regular", "claude-default"]);
    assert.equal(new Set(list.map(historyKey)).size, 3);
    panel.reopen(list[1], cx);
    await cx.settle();
    assert.deepEqual(app.runs, [["space.new", { folder: feat, machine: "", argv: reopened(list[1], accountsApp) }]]);
    assert.deepEqual(closed().map((s) => Boolean(s.reopened)), [false, true, false]);
    raw.push(terminals[1]);
    draw(panel, [spaces[1]]);
    await cx.settle();
    assert.deepEqual(closed().map((s) => s.profile), ["codex-default", "claude-default"]);
    panel.lookAgain(cx);
    await cx.settle();
    assert.deepEqual(closed().map((s) => s.profile), ["codex-default", "claude-default"], "a later look cannot delete the other account");
  });
});

await test("a change of its state moves no Codex to another account, and a look that finds nothing withdraws its ID", async () => {
  for (const withdrawn of [false, true]) {
    storage.clear();
    const slow = Promise.withResolvers();
    await withLooks(async (number) => {
      if (number === 1) return { t1: { profile: "codex-regular", id: "same" } };
      if (!withdrawn) await slow.promise;
      return {};
    }, async ({ cx, raw, asked, saved }) => {
      saved.push(...(withdrawn ? ["codex-default", "codex-regular"] : ["codex-default"]).map((p) => savedRow(p, "same", "Audit")));
      const panel = new SessionHistory("one"), open = run([codexIn("Audit", feat, "t1")]);
      raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex", "resume", "same"] } });
      panel.followClosed(open, cx, raw, []);
      await cx.settle();
      assert.equal(panel.tracked.get("t1").profile, "codex-regular");
      if (withdrawn) {
        panel.lookAgain(cx);
        await cx.settle();
      } else {
        panel.followClosed(open, cx, raw, [{ address: "t1", since: Date.now() }]);
        while (asked.length < 2) await cx.sleep(0);
      }
      raw.pop();
      panel.followClosed([], cx, raw);
      slow.resolve();
      await cx.settle();
      assert.deepEqual(closed(), [], withdrawn ? "withdrawn" : "pending");
    });
  }
});

await test("each change of a Claude gets a look at once, and a burst of changes of a Codex shares one", () => {
  let id = "first";
  return withLooks(() => ({ t1: { profile: "claude-default", id } }), ({ cx, raw, asked }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([claudeIn("Fix", feat, "t1"), codexIn("Check", feat, "t2")]), since = {};
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    const change = (...terminals) => {
      for (const t of terminals) since[t] = Date.now();
      panel.followClosed(items, cx, raw, Object.entries(since).map(([address, since]) => ({ address, since })));
    };
    change("t1", "t2");
    await pass(3000);
    assert.deepEqual([panel.tracked.get("t1").id, asked.splice(0)], ["first", ["t1,t2"]]);
    for (let i = 0; i < 15; i++) {
      change("t2");
      await pass(100);
    }
    await pass(3000);
    assert.deepEqual(asked.splice(0), ["t2"]);
    for (let i = 0; i < 20; i++) {
      id = `change-${i}`;
      change("t1", "t2");
      await pass(100);
      assert.equal(panel.tracked.get("t1").id, id);
    }
    await pass(3000);
    assert.deepEqual(asked, Array(20).fill("t1,t2"), "the Codex goes along");
  }));
});

await test("changes during a look of a Claude share one more look, which does not wait for those of a Codex", () => {
  const held = Promise.withResolvers(), seen = [];
  let id = "first";
  return withLooks(async (number) => {
    const now = id;
    seen.push(now);
    if (number === 1) await held.promise;
    return { t1: { profile: "claude-default", id: now } };
  }, ({ cx, raw, asked }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([claudeIn("Fix", feat, "t1"), codexIn("Check", feat, "t2")]);
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    for (id of ["first", "middle", "last"]) {
      panel.followClosed(items, cx, raw, [{ address: "t1", since: Date.now() }, { address: "t2", since: 10 }]);
      await pass(100);
    }
    panel.followClosed(items, cx, raw, [{ address: "t1", since: panel.tracked.get("t1").activeAt }, { address: "t2", since: 20 }]);
    assert.deepEqual(seen, ["first"]);
    held.resolve();
    await pass(100);
    assert.deepEqual([seen, panel.tracked.get("t1").id, asked], [["first", "last"], "last", ["t1,t2", "t1,t2"]]);
  }));
});

for (const [delay, changes] of [[100, ["after"]], [200, ["middle", "after"]]]) await test(`a Claude closing ${delay} ms after a change keeps its latest ID`, () => {
  storage.clear();
  let id = "before";
  return withLooks(() => ({ t1: { profile: "claude-default", id } }), ({ cx, raw, saved }) => onClock({}, cx, async (pass) => {
    saved.push(savedRow("claude-default", "after", "Fix"));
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
    assert.deepEqual(closed().map((s) => s.id), ["after"]);
  }));
});

await test("a new terminal and the timer go ahead of queued changes, and the rest of a layout that Herdr restores shares a look", () =>
  withLooks({}, ({ cx, raw, asked }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one");
    const draw = () => panel.followClosed(run(raw.map(({ address }) => codexIn(address, feat, address))), cx, raw,
      [{ address: "t1", since: Date.now() }]);
    const add = (address, created_ms) => { raw.push({ address, state: "live", keep: true, created_ms }); draw(); };
    for (const address of ["t1", "t2", "t3"]) { // from before this window
      add(address, 10);
      await pass(100);
    }
    assert.deepEqual(asked.splice(0), ["t1"]);
    add("t4", Date.now());
    await pass(100);
    assert.deepEqual(asked.splice(0), ["t1,t2,t3,t4"], "even a brief session gets a live look");
    raw.splice(1);
    draw();
    await pass(100);
    assert.deepEqual(asked, [], "a close needs no look, and the change of the other one waits");
    panel.lookAgain(cx, raw);
    await pass(100);
    assert.deepEqual(asked.splice(0), ["t1"]);
    await pass(3000);
    assert.deepEqual(asked, [], "the timer took the queued change");
    raw[0].foreground = { pid: 2 };
    draw();
    await pass(100);
    assert.deepEqual(asked, ["t1"], "a new program in the same terminal");
  })));

await test("a change that waits while the connection is lost gets its look when it is back, and one that ends without it says nothing", async () => {
  let layout = "ready";
  await withStandIn("machines", () => [{ name: null, layout }], () => withLooks((number) => {
    if (number === 3) layout = "loading";
    return number === 3 ? {} : { t1: { profile: "codex-work", id: "c" } };
  }, ({ cx, raw, asked }) => onClock({}, cx, async (pass) => {
    const panel = new SessionHistory("one"), items = run([codexIn("Check", feat, "t1")]);
    const draw = async (since) => { panel.followClosed(items, cx, raw, [{ address: "t1", since }]); await pass(100); };
    raw.push({ address: "t1", state: "live", keep: true });
    await draw(1);
    await draw(2);
    layout = "loading";
    await pass(3000);
    assert.deepEqual(asked, ["t1"]);
    layout = "ready";
    await draw(2);
    assert.deepEqual(asked, ["t1", "t1"]);
    panel.lookAgain(cx, raw);
    await pass(100);
    assert.deepEqual([asked.length, layout, panel.tracked.get("t1").id], [3, "loading", "c"]);
  })));
});

await test("a look that ends after its host closed changes no record and shows no warning", async () => {
  const record = closedRec("s1", Date.now());
  for (const fails of [false, true]) {
    storage.clear();
    app.notes = [];
    const slow = Promise.withResolvers();
    await withLooks(async () => { await slow.promise; if (fails) throw Error("Unavailable"); return { t1: { profile: record.profile, id: "s1" } }; }, async ({ cx, raw, draw }) => {
      const panel = new SessionHistory("one");
      raw.push({ address: "t1", state: "live", keep: true });
      draw(panel, [claudeIn("Fix", feat, "t1")]);
      await cx.sleep(0);
      panel.close();
      storage.set("workbench-spaces.closed", JSON.stringify([record])); // it closed, and the next host kept it
      slow.resolve();
      await cx.settle();
      assert.deepEqual([closed(), app.notes], [[record], []]);
    });
  }
});

await test("a look cannot name a replacement with the same address and tool", async () => {
  const slow = Promise.withResolvers();
  await withLooks(async (number) => {
    if (number === 1) await slow.promise;
    return { t1: { profile: "codex-default", id: "old", pid: 200 } };
  }, async ({ cx, raw, draw, asked }) => {
    const panel = new SessionHistory("c1"), open = [codexIn("One", feat, "t1")];
    raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex"] } });
    draw(panel, open);
    await cx.sleep(0);
    raw[0].foreground = { pid: 201, argv: ["codex", "resume", "new"] };
    draw(panel, open);
    slow.resolve();
    await cx.settle();
    const { id, profile, possible } = panel.tracked.get("t1");
    assert.deepEqual([asked, id, profile, possible], [["t1", "t1"], null, null, "new"]);
  });
});

await test("a look that fails goes back whole, and what changed during it counts", async () => {
  const slow = Promise.withResolvers();
  await withLooks(async (number) => {
    if (number === 1) { await slow.promise; throw Error("Unavailable"); }
    return { t1: { profile: "codex-work", id: "new" }, t2: { profile: "codex-work", id: "c2" } };
  }, async ({ cx, raw, draw, asked }) => {
    const panel = new SessionHistory("c1"), open = ["t1", "t2", "t3"].map((t) => codexIn(t, feat, t));
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true, foreground: { pid: 1, argv: ["codex"] } })));
    draw(panel, open);
    await cx.sleep(0);
    raw.pop();
    raw[0].foreground = { pid: 2, argv: ["codex"] };
    draw(panel, open.slice(0, 2));
    slow.resolve();
    await cx.settle();
    assert.deepEqual([asked, [...panel.tracked.values()].map((s) => s.id)], [["t1,t2,t3", "t1,t2"], ["new", "c2"]]);
  });
});

await test("an older close lookup cannot replace the result of a later close", async () => {
  storage.clear();
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
  const open = run([codexIn("Audit", feat, "t1")]);
  const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
  let calls = 0;
  await withStandIn("exec", async (_cmd, args) => {
    const earlier = !calls++;
    if (earlier) { reading.resolve(); await slow.promise; }
    return indexAnswer(args, [savedRow("codex-default", "same", "Audit")]);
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
    const later = storage.get("workbench-spaces.closed");
    assert.equal(JSON.parse(later).length, 1);
    slow.resolve();
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), later);
  });
});

await test("a delayed look cannot put back a session that resumed, or commit while disconnected", async () => {
  for (const replacement of ["resumed", "disconnected", "reopening", "unresolved"]) {
    storage.clear();
    const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
    const open = run([codexIn("Audit", feat, "t1")]);
    const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
    let layout = "ready";
    await withStandIn("machines", () => [{ name: null, layout }], () => withStandIn("exec", async (_cmd, args) => {
      reading.resolve();
      await slow.promise;
      return indexAnswer(args, [savedRow("codex-default", "same", "Audit")]);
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
        const record = { ...closedRec("same", Date.now()), tool: "codex", profile: "codex-default", reopened: { by: "other", at: Date.now() } };
        storage.set("workbench-spaces.closed", JSON.stringify([record]));
      }
      const before = storage.get("workbench-spaces.closed");
      slow.resolve();
      await cx.settle();
      assert.equal(storage.get("workbench-spaces.closed"), before, replacement);
    }));
  }
});

await test("the sidebar follows each local agent, through moves, disconnects and a new window", () => withLooks({}, async ({ cx, raw, draw, asked }) => {
  const panel = new SessionHistory("c1");
  const open = [
    claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2a"), agyIn("Plan", main, "t3"), codexIn("Remote", "/w", "dev/t4", { machine: "dev" }),
  ];
  raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true, program: p.program })));
  await withStandIn("checking", () => true, () => draw(panel, open));
  assert.deepEqual(asked, []);
  draw(panel, open);
  await cx.settle();
  assert.deepEqual(asked.splice(0), ["t1,t2a,t3"]);
  open[0] = claudeIn("Moved", feat, "t1");
  draw(panel, open);
  await cx.settle();
  for (const layout of ["loading", "unavailable", null]) {
    await withStandIn("machines", () => layout ? [{ name: null, layout }] : [], async () => {
      draw(panel, []);
      panel.lookAgain(cx);
      await cx.settle();
    });
  }
  assert.deepEqual(asked, [], "neither a move nor a lost connection is a change");
  const next = new SessionHistory("c2");
  draw(next, open);
  await cx.settle();
  next.lookAgain(cx);
  await cx.settle();
  assert.deepEqual(asked.splice(0), ["t1,t2a,t3", "t1,t2a,t3"], "the regular ID timer also finds sessions saved after launch");
  raw[0].program = { key: "shell", shell: true };
  raw.splice(2, 1);
  draw(next, [open[1]]);
  await cx.settle();
  assert.deepEqual(asked, [], "a return to the shell and a closed pane");
}));

await test("a delayed look cannot win over a close or a replacement at the same address", async () => {
  const slow = Promise.withResolvers();
  await withLooks(async (number) => {
    if (number === 1) await slow.promise;
    return number === 1 ? { t1: { profile: "claude-default", id: "s1" } } : {};
  }, async ({ cx, raw, draw, asked }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" }, { address: "t2", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1"), claudeIn("Docs", feat, "t2")]);
    await cx.sleep(0);
    raw.length = 0;
    draw(panel, []);
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [codexIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    assert.deepEqual(asked, ["t1,t2"], "one look at a time");
    slow.resolve();
    await cx.settle();
    assert.deepEqual([asked, panel.tracked.get("t1").id], [["t1,t2", "t1"], null], "the old Claude ID cannot attach to the new Codex");
  });
});

await test("the sidebar keeps a closed Claude session once it is saved and ended, never a moved or live one, and drops it when live again", async () => {
  const id = uuid(1), row = savedRow("claude-default", id, "Fix login");
  storage.clear();
  await withLooks({ t1: { profile: "claude-default", id } }, async ({ cx, raw, saved, index }) => {
    const panel = new SessionHistory("c1"), open = run([claudeIn("Fix", feat, "t1")]);
    const show = async () => {
      raw.push({ address: "t1", state: "live", keep: true });
      panel.followClosed(open, cx);
      await cx.settle();
    };
    const close = async () => {
      raw.pop();
      panel.followClosed(run([]), cx);
      await cx.settle();
    };
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => panel.followClosed(run([]), cx));
    assert.equal(panel.tracked, null, "nothing is followed before this computer's layout is ready");
    await show();
    assert.equal(panel.tracked.get("t1").id, id);
    panel.followClosed(run([claudeIn("Elsewhere", feat, "t1")]), cx);
    await cx.settle();
    assert.deepEqual([index, closed()], [[], []], "a session that moved to another space is not closed");
    await close();
    assert.deepEqual([index, closed()], [Array(3).fill([{ op: "refresh", stage: "main" }, { op: "ended", keys: [row.key] }]).flat(), []], "one that is never saved is not kept");
    saved.push(row);
    await show();
    panel.tracked.set("t2", { ...panel.tracked.get("t1"), terminal: "t2" });
    panel.confirmClosed({ ...panel.tracked.get("t1") }, cx);
    await cx.settle();
    assert.deepEqual(closed(), [], "one that is live again in another terminal is not closed");
    panel.tracked.delete("t2");
    await close();
    const [kept] = closed();
    assert.deepEqual([kept.id, kept.profile, kept.title, kept.folder, kept.path, kept.repo, kept.checkout], [id, "claude-default", "Fix login", feat, feat, "kit/aspen", "feat-x"]);
    app.runs = [];
    panel.reopen(kept, cx);
    await cx.settle();
    await show();
    assert.deepEqual(closed(), [], "live again, it leaves the list");
    await close();
    panel.reopenLast(cx);
    await cx.settle();
    assert.equal(app.runs.length, 2, "reopened, live and closed again, it is offered again");
  });
});

await test("a session that closes just before its account is removed does not come back, and one after a reconnect is kept", async () => {
  storage.clear();
  const listed = Promise.withResolvers();
  const exec = async (_cmd, args) => {
    await listed.promise;
    return indexAnswer(args, [savedRow("claude-work", "s1", "Fix login")]);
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

await test("an idle Claude closes with the ID read after its last change, and one that closed before that read is not kept", async () => {
  storage.clear();
  let id = "s1", since = Date.now();
  await withLooks(() => ({ t1: { profile: "claude-default", id } }), ({ cx, raw, asked, saved }) => withStandIn("agents", () => [{ address: "t1", since }], async () => {
    saved.push(savedRow("claude-default", "s1", "Before the clear"), savedRow("claude-default", "s2", "After it"));
    const panel = new SessionHistory("c1"), open = run([claudeIn("Fix", feat, "t1")]);
    const show = () => { raw[0] = { address: "t1", state: "live", keep: true }; panel.followClosed(open, cx); };
    const close = () => { raw.pop(); panel.followClosed(run([]), cx); };
    show();
    await cx.settle();
    show();
    await cx.settle();
    assert.deepEqual([asked.splice(0), panel.tracked.get("t1").id], [["t1"], "s1"], "no state change, no look");
    await nextMs();
    id = "s2";
    since = Date.now();
    show();
    await cx.settle();
    assert.deepEqual([asked, panel.tracked.get("t1").id], [["t1"], "s2"]);
    close();
    await cx.settle();
    assert.deepEqual(closed().map((r) => r.id), ["s2"]);
    storage.clear();
    show();
    await cx.settle();
    await nextMs();
    id = "s3";
    since = Date.now();
    show();
    close();
    await cx.settle();
    assert.deepEqual(closed(), []);
  }));
});

await test("the sidebar keeps only the account of the live process, and drops the session once resumed", async () => {
  storage.clear();
  const live = { id: "c1", profile: "codex-regular", pid: 101, created_ms: 10 }, found = { t5: live };
  await withLooks(found, async ({ cx, raw, draw, saved }) => {
    const panel = new SessionHistory("c1"), other = savedRow("codex-default", "c1", "Other account");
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
    saved.push(other);
    await open(["codex", "resume", "c1"]);
    await close();
    assert.deepEqual(closed(), [], "an omitted account never transfers its thread to another account");
    saved.push(savedRow("codex-regular", "c1", "Audit the API"));
    await open();
    await close();
    const [kept] = closed();
    assert.deepEqual([kept.id, kept.tool, kept.profile, kept.title, kept.folder, kept.checkout], ["c1", "codex", "codex-regular", "Audit the API", feat, "feat-x"]);
    await open(["codex", "resume", "c1"]);
    assert.deepEqual(closed(), [], "resumed, it leaves the list");
    found.t5 = { ...live, profile: "codex-default" };
    raw[0].foreground.pid = 102;
    draw(panel, [codexIn("Replacement", feat, "t5")]);
    await cx.settle();
    await close();
    assert.deepEqual(closed(), [], "a reply for an old process in the same terminal cannot provide the new account");
    found.t5 = live;
    await open();
    delete found.t5;
    panel.lookAgain(cx);
    await cx.settle();
    await close();
    assert.deepEqual(closed(), [], "a look that finds nothing retires the previous chat");
  });
});

test("a live session drops the closed records of its account only, and none while its account is unknown", () => {
  storage.clear();
  const panel = new SessionHistory("copy"), cx = context();
  const records = ["codex-team", "codex-default"].map((profile) => ({ ...closedRec("shared", Date.now()), tool: "codex", profile }));
  storage.set("workbench-spaces.closed", JSON.stringify(records));
  const kept = () => JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.profile);
  panel.tracked = new Map([["t1", { id: "shared", tool: "codex", profile: null }]]);
  panel.removeLive(cx);
  assert.deepEqual(kept(), ["codex-team", "codex-default"]);
  panel.tracked.get("t1").profile = "codex-default";
  panel.removeLive(cx);
  assert.deepEqual(kept(), ["codex-team"]);
});

/** A terminal as Herdr gives it, with the label that an earlier look or the start of its session wrote. */
const labeled = (address, key, pid, label, more) => ({
  address, state: "live", keep: true, created_ms: 10, turn: 0, program: { key, shell: key === "zsh" },
  foreground: { pid, cwd: feat, argv: [key] }, labels: label === undefined ? {} : { "workbench.session": label }, ...more,
});

await test("each terminal has the label of its session now, and an old one goes with the session", () => {
  const found = {
    t1: { profile: "claude-work", id: "new" }, t2: { profile: "codex-work", id: "c" }, t3: { profile: "codex-work", id: "d" }, t5: { label: "" },
  };
  return withLooks(found, async ({ cx, raw, draw, asked, written }) => {
    raw.push(
      labeled("t1", "claude", 1, "claude-work:old:1"), labeled("t2", "codex", 2, "codex-work::2"), labeled("t3", "codex", 3, "codex-work:d:3"),
      labeled("t4", "codex", 4), labeled("t5", "zsh", 5, "codex-work:c:9"), labeled("t6", "zsh", 6), labeled("dev/t7", "zsh", 7, "codex-work:c:8", { machine: "dev" }),
    );
    const panel = new SessionHistory("one");
    draw(panel, [claudeIn("Fix", feat, "t1"), ...["t2", "t3", "t4"].map((t) => codexIn(t, feat, t))]);
    await cx.settle();
    assert.deepEqual(asked.splice(0), ["t1,t2,t3,t4,t5"], "one question for all, and for a shell only if it has a label");
    assert.deepEqual(written, ["label t1 workbench.session=claude-work:new:1", "label t2 workbench.session=codex-work:c:2", "label t5 workbench.session="]);
    assert.deepEqual(["t2", "t4"].map((t) => [panel.tracked.get(t).profile, panel.tracked.get(t).id]), [["codex-work", "c"], [null, null]]);
    raw.splice(0);
    draw(panel, []);
    await cx.settle();
    assert.deepEqual(asked, [], "a terminal that is gone needs no look");
  });
});

/** The first look finds the session before and ends with `late`. Each later one finds the session now. */
const lateLook = (fn) => {
  const late = Promise.withResolvers();
  return withLooks(async (number) => {
    if (number === 1) await late.promise;
    const id = number === 1 ? "before" : "now";
    return { t1: { profile: "claude-work", id }, t2: { profile: "claude-work", id: `${id} too` } };
  }, async (all) => {
    const { cx, raw, draw, asked } = all, panel = new SessionHistory("one"), open = [claudeIn("Fix", feat, "t1"), claudeIn("Test", feat, "t2")];
    raw.push(labeled("t1", "claude", 1, "claude-work::1"), labeled("t2", "claude", 2, "claude-work::2"));
    draw(panel, open);
    await until(() => asked.length);
    await fn({ ...all, panel, open, end: () => { late.resolve(); return cx.settle(); } });
  });
};

await test("the late answer of one window does not bring back the session before, which another window replaced", () => lateLook(async ({ draw, asked, written, panel, open, end }) => {
  const other = new SessionHistory("two"), now = ["label t1 workbench.session=claude-work:now:1", "label t2 workbench.session=claude-work:now too:2"];
  draw(other, open); // after a /resume, which keeps the process
  await until(() => written.length === 2);
  await end();
  assert.deepEqual([written, asked.length], [now, 3]);
  for (const { tracked } of [panel, other]) assert.deepEqual([...tracked.values()].map((s) => s.id), ["now", "now too"]);
}));

for (const [what, change] of Object.entries({
  "its state changed, as after a /clear": ({ draw, panel, open }) => { app.agents = [{ address: "t1", since: 2 }]; draw(panel, open); },
  "another program came to the front": ({ raw }) => { raw[0].foreground = { ...raw[0].foreground, pid: 3 }; },
})) await test(`an answer is not written if ${what} meanwhile, and the terminal is asked again`, () => lateLook(async (look) => {
  change(look);
  try { await look.end(); } finally { app.agents = []; }
  assert.deepEqual(look.written.filter((words) => / t1 /.test(words)), [`label t1 workbench.session=claude-work:now:${look.raw[0].foreground.pid}`]);
  assert.deepEqual(look.asked, ["t1,t2", "t1"]);
}));

await test("each label is compared just before its write, and a closed window writes none", async () => {
  await lateLook(async ({ raw, written, end }) => {
    const { hc } = app;
    app.hc = (args) => {
      if (args[1] === "t1") raw[1].labels = { "workbench.session": "claude-work:other:2" };
      return hc(args);
    };
    await end();
    assert.ok(!written.some((words) => words.includes("before too")), written.join());
  });
  await lateLook(async ({ panel, written, end }) => {
    panel.close();
    await end();
    assert.deepEqual(written, []);
  });
});

await test("a session of Grok or under Worktrunk has a label too, and a look after each turn, but a worker that never starts again has none", () =>
  withLooks({ t1: { profile: "grok-1", id: "g" } }, async ({ cx, raw, draw, asked, written }) => {
    raw.push(
      labeled("t1", "grok", 1, "grok-1::1"), labeled("t2", "wt", 2, "claude-work:s:3"), labeled("t3", "vim", 4),
      labeled("t4", "grok", 5, "grok-1::5", { parent: "t1" }), labeled("t5", "grok", 6, "grok-1::6", { keep: false }),
      labeled("dev/t6", "grok", 7, "grok-1::7", { machine: "dev" }),
    );
    const panel = new SessionHistory("one");
    draw(panel, []);
    await cx.settle();
    assert.deepEqual([asked.splice(0), written.splice(0)], [["t1,t2"], ["label t1 workbench.session=grok-1:g:1"]]);
    raw[0].labels["workbench.session"] = "grok-1:g:1";
    for (const t of raw.slice(3)) t.turn++;
    draw(panel, []);
    await cx.settle();
    assert.deepEqual(asked, [], "a turn of a worker, of a terminal that Herdr does not keep, or on another computer");
    raw[0].turn++;
    draw(panel, []);
    await cx.settle();
    assert.deepEqual([asked.splice(0), written], [["t1"], []]);
    Object.assign(raw[1], { program: { key: "zsh", shell: true }, foreground: { pid: 5 } });
    draw(panel, []);
    await cx.settle();
    assert.deepEqual([asked, written], [[], []], "its end changes no label: the Core can have lost it");
  }));

await test("a look that fails changes no label, says so once and comes again with the timer", () => {
  let fails = true;
  app.notes = [];
  return withLooks(() => { if (fails) throw Error("Unavailable"); return { t1: { profile: "codex-work", id: "c" } }; }, async ({ cx, raw, draw, asked, written }) => {
    raw.push(labeled("t1", "codex", 1, "codex-work::1"));
    const panel = new SessionHistory("one"), open = [codexIn("Fix", feat, "t1")];
    for (let i = 0; i < 2; i++) {
      draw(panel, open);
      await cx.settle();
    }
    panel.lookAgain(cx);
    await cx.settle();
    assert.deepEqual([asked, written, app.notes.map((n) => [n.title, n.level])], [["t1", "t1"], [], [["Cannot save sessions for recovery", "warning"]]]);
    fails = false;
    panel.lookAgain(cx);
    await cx.settle();
    assert.deepEqual(written, ["label t1 workbench.session=codex-work:c:1"]);
  });
});
