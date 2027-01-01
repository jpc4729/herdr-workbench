#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { fakeHerdr } from "../../../../support/herdr.mjs";

const herdr = fakeHerdr();
const { Pages } = await import("../../../../../../herdr-app/mods/prompt-insights/history/state/pages.js");

const SCOPE = { days: 30, tool: "", machine: "*", folders: [] };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ready = (name) => ({ name: name || null, layout: "ready" });
const prompt = (key, time, at = 0) => ({
  key, time, tool: "codex", id: key, name: key, cwd: "/sample", profile: "codex",
  sessionRevision: "saved", prompts: 1, messages: 2, matched: 1, stale: false, ordered: true,
  at, turn: String(at), role: "user", anchor: "text", byte: 0, excerpt: "hello",
});
const changed = { code: "changed", error: "Saved history changed." };
function page(input, data, revision = "r1", size = 30) {
  const start = input.cursor?.offset ?? 0;
  if (input.revision && input.revision !== revision) return changed;
  const rows = data.slice(start, start + Math.min(size, input.limit));
  const offset = start + rows.length;
  const counts = { prompts: data.length, sessions: new Set(data.map((r) => r.key)).size };
  return {
    rows, revision, next: offset < data.length ? { revision, offset, scope: "bound" } : null,
    counts: { ...counts, projects: data.length ? 1 : 0 }, tools: { codex: counts }, warnings: [],
    coverage: { stale: 0, unordered: 0, titleOnly: 0, withoutReplies: 0 },
  };
}

function setup(history, refresh = () => ({ changed: false })) {
  const tasks = [], calls = [], checks = [];
  const cx = {
    spawn(fn) { tasks.push(fn(cx)); },
    notify() {},
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  const app = Object.assign(herdr, {
    machines: () => [ready("")], appHome: () => "/my home/herdr-app",
    async exec(file, args, { on }) {
      const { op, ...input } = JSON.parse(args.at(-1));
      const machine = on ?? "";
      calls.push({ op, machine, ...input });
      const result = await (op === "refresh" ? refresh : history)(input, machine);
      return { code: 0, stdout: JSON.stringify(result) };
    },
  });
  return { pages: new Pages((_cx, machine) => checks.push(machine)), app, cx, calls, checks };
}

test("three streams match a complete sort through short helper pages, ties and undated turns", async () => {
  const machines = ["studio", "", "air"];
  const data = Array.from({ length: 183 }, (_, i) => prompt(`s${String(i >> 1).padStart(3, "0")}`, 22 - (i >> 3), i % 2));
  const { pages, app, cx, calls } = setup((input) => page(input, data, "r1", 11));
  app.machines = () => machines.map(ready);
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.filter(cx, { days: 0 });
  await cx.settle();
  assert.deepEqual(pages.counts, { prompts: 549, sessions: 276, projects: 3 });
  assert.deepEqual(pages.tools.codex, { prompts: 549, sessions: 276 });
  const expected = machines.flatMap((machine) => data.map((r) => [r.time, machine, r.key, r.at]))
    .sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]) || a[3] - b[3]);
  const ids = () => pages.rows.map((r) => [r.time, r.machine, r.sourceKey, r.at]);
  const seen = new Set();
  for (let i = 0; i < 19; i++) {
    assert.equal(pages.pageIndex, i);
    assert.deepEqual(ids(), expected.slice(i * 30, i * 30 + 30));
    for (const row of pages.rows) seen.add(row.key);
    if (i === 18) break;
    pages.page(cx, 1);
    await cx.settle();
  }
  assert.equal(seen.size, 549);
  assert.equal(pages.more, false);
  assert.ok(calls.filter((c) => c.cursor).every((c) => c.revision === "r1" && c.cursor.scope === "bound"));
  for (let i = 17; i >= 0; i--) {
    pages.page(cx, -1);
    await cx.settle();
    assert.deepEqual(ids(), expected.slice(i * 30, i * 30 + 30));
  }
});

test("replaying beyond the bookmarks checks for external changes on a machine exhausted on page one", async () => {
  const data = Array.from({ length: 500 }, (_, i) => prompt(String(i), 500 - i));
  let remote = "old";
  const { pages, cx, app } = setup((input, machine) => machine
    ? page(input, [prompt(remote, 501)], remote) : page(input, data));
  app.machines = () => [ready(""), ready("air")];
  pages.init(cx, SCOPE);
  await cx.settle();
  for (let i = 0; i < 16; i++) {
    pages.page(cx, 1);
    await cx.settle();
  }
  remote = "new";
  for (let i = 0; i < 16; i++) {
    pages.page(cx, -1);
    await cx.settle();
  }
  assert.equal(pages.pageIndex, 0);
  assert.equal(pages.rows[0].id, "new");
});

test("an oversized continuation leaves the valid prefix readable and can be retried", async () => {
  let blocked = true;
  const { pages, cx } = setup((input) => blocked && input.cursor
    ? { error: "Too large", code: "oversized" }
    : page(input, [prompt("first", 2), prompt("large", 1)], "r1", 1));
  pages.init(cx, SCOPE);
  await cx.settle();
  assert.deepEqual(pages.rows.map(r => r.id), ["first"]);
  assert.equal(pages.counts.prompts, 2);
  assert.match(pages.warnings.join(), /too large/);
  assert.equal(pages.more, false);
  blocked = false;
  pages.retry(cx);
  await cx.settle();
  assert.deepEqual(pages.rows.map(r => r.id), ["first", "large"]);
  assert.deepEqual(pages.warnings, []);
});

test("a failed page keeps the last committed cursor, including partially consumed hosts", async () => {
  const data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let fail = true;
  const { pages, app, cx, calls } = setup((input, machine) => {
    if (machine && input.cursor && fail) return { error: "contains a private query" };
    return page(input, machine ? data : data.slice(0, 9));
  });
  app.machines = () => [ready("air"), ready("")];
  pages.init(cx, SCOPE);
  pages.setView(cx, "sessions");
  await cx.settle();
  const first = pages.rows;
  pages.page(cx, 1);
  await cx.settle();
  assert.equal(pages.pageIndex, 0);
  assert.deepEqual(pages.rows, first);
  assert.equal(pages.counts.sessions, 73);
  assert.match(pages.warnings.join(), /air/);
  assert.doesNotMatch(pages.warnings.join(), /private query/);
  fail = false;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.pageIndex, 1);
  assert.deepEqual(pages.rows.map((r) => r.id), data.slice(21, 51).map((r) => r.id));
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.cursor.offset), [30, 30]);
  assert.deepEqual(pages.warnings, []);
});

test("a missing continuation cannot silently end a list or hide repeated turn IDs", async () => {
  const rows = [prompt("session", 1), { ...prompt("session", 1, 1), turn: "0" }];
  let incomplete = true;
  const { pages, cx } = setup((input) => {
    const reply = page(input, rows, "r1", 1);
    if (incomplete) reply.next = null;
    return reply;
  });
  pages.init(cx, SCOPE);
  await cx.settle();
  assert.equal(pages.known, false);
  assert.deepEqual(pages.rows, []);
  assert.match(pages.warnings.join(), /no valid answer/);
  incomplete = false;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.rows.length, 2);
  assert.notEqual(pages.rows[0].key, pages.rows[1].key);
});

test("restart a changed revision once, then ask to try again if the new snapshot also changed", async () => {
  const data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let revision = "old", unstable = false;
  const { pages, cx, calls } = setup((input) => unstable && input.cursor ? changed : page(input, data, revision));
  pages.init(cx, SCOPE);
  await cx.settle();
  revision = "new";
  pages.page(cx, 1);
  await cx.settle();
  assert.equal(pages.pageIndex, 1);
  assert.equal(pages.rows[0].id, "30");
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.revision), ["old", "new"]);
  unstable = true;
  pages.page(cx, 1);
  await cx.settle();
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.cursor.offset), [30, 30, 60, 30]);
  assert.match(pages.warnings.join(), /changed\. Try again/);
  assert.deepEqual(pages.rows, [], "nothing of the old history");
  unstable = false;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.pageIndex, 2);
  assert.equal(pages.rows[0].id, "60");
});

test("a failed refresh never publishes new counts over old rows or abandons the target page", async () => {
  let data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let fail = false;
  const { pages, cx } = setup((input) =>
    fail && input.cursor ? { code: "oversized", error: "too large" } : page(input, data));
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.page(cx, 1);
  await cx.settle();
  data = [prompt("added", 101), ...data];
  fail = true;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.counts.prompts, 64);
  assert.equal(pages.rows[0].id, "30");
  assert.match(pages.warnings.join(), /too large/);
  fail = false;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.counts.prompts, 65);
  assert.equal(pages.pageIndex, 1);
  assert.equal(pages.rows[0].id, "29");
});

test("disconnect the only row on page two and reject the delayed response after reconnect", async () => {
  const late = Promise.withResolvers();
  const data = Array.from({ length: 30 }, (_, i) => prompt(String(i), 100 - i));
  let delay = false;
  const { pages, cx, app } = setup((input, machine) =>
    machine && delay ? late.promise : page(input, machine ? [prompt("remote", 1)] : data));
  app.machines = () => [ready(""), ready("air")];
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.page(cx, 1);
  await cx.settle();
  assert.equal(pages.rows.length, 1);
  const [row] = pages.rows;
  assert.equal(row.machine, "air");
  pages.select(row);
  delay = true;
  pages.retry(cx);
  await tick();
  app.machines = () => [ready(""), { name: "air", layout: "unavailable" }];
  pages.sync(cx);
  assert.equal(pages.counts.prompts, 30);
  assert.ok(pages.rows.every((r) => !r.machine));
  assert.equal(pages.selected, row);
  assert.equal(pages.unavailable, true);
  assert.match(pages.warnings.join(), /air.*offline/i);
  await tick();
  assert.equal(pages.pageIndex, 0);
  assert.equal(pages.rows.length, 30);
  pages.select(null);
  delay = false;
  app.machines = () => [ready(""), ready("air")];
  pages.sync(cx);
  await tick();
  assert.equal(pages.counts.prompts, 31);
  assert.equal(pages.selected, null);
  pages.select(pages.rows[4]);
  late.resolve(page({ limit: 30 }, [prompt("obsolete", 999), prompt("wrong", 998)]));
  await cx.settle();
  assert.equal(pages.selected.id, "4");
  assert.equal(pages.counts.prompts, 31);
  assert.equal(pages.rows[0].id, "0");
});

test("a scope resolves its dates once and asks only its own machines that are ready", async () => {
  const late = Promise.withResolvers();
  const { pages, app, cx, calls } = setup((input) => input.q === "old" ? late.promise : page(input, [prompt(input.q || "all", 1)]));
  app.machines = () => [ready(""), ready("air"), { name: "studio", layout: "unavailable" }];
  pages.sync(cx);
  await cx.settle();
  assert.deepEqual(calls, [], "nothing before the first list");
  pages.init(cx, SCOPE);
  await cx.settle();
  const initial = calls.filter((c) => c.op === "insights");
  assert.ok(initial.length >= 2);
  assert.equal(new Set(initial.map((c) => c.to)).size, 1);
  assert.equal(initial[0].to - initial[0].from, 30 * 86400000);
  assert.ok(Math.abs(Date.now() - initial[0].to) < 60_000);
  assert.deepEqual(pages.warnings, ["studio · This machine is offline."]);
  pages.refreshAll(cx);
  await cx.settle();
  assert.deepEqual(pages.warnings, ["studio · This machine is offline."], "nothing is asked of it");
  pages.filter(cx, { machine: "air", folders: ["/private"], q: "old", tool: "codex" });
  await tick();
  pages.filter(cx, { q: '"new filter"', days: 0 });
  await tick();
  assert.equal(pages.rows[0].name, '"new filter"');
  assert.ok(calls.filter((c) => c.q).every((c) => c.machine === "air" && c.projects[0] === "/private" && c.tool === "codex"));
  assert.ok(calls.filter((c) => c.q === '"new filter"').every((c) => !("from" in c) && !("to" in c)));
  pages.filter(cx, { machine: "studio" });
  assert.equal(pages.known, false);
  assert.deepEqual(pages.rows, []);
  assert.ok(calls.every((c) => c.machine !== "studio"));
  late.resolve(page({ limit: 30 }, [prompt("late", 2)]));
  await cx.settle();
  assert.deepEqual([pages.rows, pages.known], [[], false], "a late answer of an earlier scope");
});

test("manual refresh includes newly saved sessions under one updated date range", async () => {
  const added = Date.now() - 1000;
  const { pages, app, cx, calls } = setup((input) => page(input, input.to > added ? [prompt("new", added)] : []));
  app.machines = () => [ready(""), ready("studio")];
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.until = added - 1;
  pages.load(cx);
  await cx.settle();
  assert.equal(pages.counts.prompts, 0);
  calls.length = 0;
  pages.retry(cx);
  await cx.settle();
  assert.equal(pages.counts.prompts, 2);
  assert.equal(new Set(calls.filter((r) => r.op === "insights").map((r) => r.to)).size, 1);
});

test("staggered refreshes reread only their own machine and keep the selected page after external commits", async () => {
  const names = ["", "air", "studio", "mini"];
  const stages = ["main", "exports"];
  const pending = new Map(names.map((name) => [name, new Map(stages.map((stage) => [stage, Promise.withResolvers()]))]));
  const data = new Map(names.map((name, i) => [name, Array.from({ length: 10 }, (_, j) => prompt(name + j, 100 - 4 * j - i))]));
  const { app, cx, pages, calls } = setup(
    (input, machine) => page(input, data.get(machine), "r" + data.get(machine).length, 5),
    ({ stage }, machine) => pending.get(machine).get(stage).promise,
  );
  app.machines = () => names.map(ready);
  pages.init(cx, SCOPE);
  await tick();
  pages.page(cx, 1);
  await tick();
  const sorted = () => [...data.values()].flat().sort((a, b) => b.time - a.time).map((r) => r.id);
  let time = 100;
  for (const stage of stages) for (const name of names) {
    data.get(name).unshift(prompt(name + stage, ++time));
    pending.get(name).get(stage).resolve({ changed: stage === "main", more: stage === "main" });
    await tick();
    assert.equal(pages.pageIndex, 1);
    assert.deepEqual(pages.rows.map((r) => r.id), sorted().slice(30));
    assert.equal(pages.counts.prompts, sorted().length);
  }
  await cx.settle();
  const reads = calls.filter((c) => c.op === "insights" && !c.cursor);
  assert.deepEqual(names.map((name) => reads.filter((c) => c.machine === name).length), [3, 3, 3, 3]);
  const continuations = calls.filter((c) => c.cursor);
  assert.deepEqual(names.map((name) => continuations.filter((c) => c.machine === name).length), [5, 5, 5, 5]);
  pages.page(cx, -1);
  await cx.settle();
  assert.deepEqual(pages.rows.map((r) => r.id), sorted().slice(0, 30));
});

test("overlapping refreshes share pending first pages and discard a superseded reply", async () => {
  const local = Promise.withResolvers(), air = Promise.withResolvers(), stale = Promise.withResolvers();
  let fresh = false;
  const { app, cx, pages, calls } = setup((input, machine) => {
    if (machine && !fresh) return stale.promise;
    return page(input, [prompt(machine || "local", 1)]);
  }, (_, machine) => machine ? air.promise : local.promise);
  app.machines = () => [ready(""), ready("air")];
  pages.init(cx, SCOPE);
  await tick();
  local.resolve({ changed: false });
  await tick();
  fresh = true;
  air.resolve({ changed: false });
  await tick();
  assert.deepEqual(pages.rows.map((r) => r.id), ["local", "air"]);
  stale.resolve(page({ limit: 4 }, [prompt("obsolete", 2)]));
  await cx.settle();
  assert.deepEqual(pages.rows.map((r) => r.id), ["local", "air"]);
  assert.equal(calls.filter((c) => c.op === "insights").length, 4);
});

test("show cached history through both refresh stages, plus explicit partial, stale and upgrade notices", async () => {
  const main = Promise.withResolvers(), exports = Promise.withResolvers();
  let name = "cached";
  const { app, cx, pages } = setup((input, machine) => {
    if (machine === "air") return { code: "upgrade", error: "Refresh history" };
    if (machine === "studio") return { error: "Session history is unavailable. Check the private cache and try again." };
    const result = page(input, [prompt(name, 1)]);
    result.coverage.stale = 1;
    result.warnings = ["stale"];
    return result;
  }, ({ stage }) => stage === "main" ? main.promise : exports.promise);
  app.machines = () => [ready(""), ready("air"), ready("studio")];
  pages.init(cx, SCOPE);
  await tick();
  assert.equal(pages.refreshing, true);
  assert.equal(pages.rows[0].name, "cached");
  name = "main";
  main.resolve({ changed: true, more: true });
  await tick();
  assert.equal(pages.rows[0].name, "main");
  assert.equal(pages.refreshing, true);
  name = "exports";
  exports.resolve({ changed: true });
  await cx.settle();
  assert.equal(pages.rows[0].name, "exports");
  assert.equal(pages.refreshing, false);
  assert.equal(pages.known, true);
  assert.equal(pages.coverage.stale, 1);
  assert.equal(pages.counts.sessions, 1);
  assert.match(pages.warnings.join(), /air.*upgrade/i);
  assert.match(pages.warnings.join(), /studio.*Cannot read the saved history/);
  assert.match(pages.warnings.join(), /This Mac.*out of date/);
});

test("a project sends all its folders on each page, and a row of any of them is inside the scope", async () => {
  const data = Array.from({ length: 70 }, (_, i) => ({ ...prompt("p" + i, 100 - i), cwd: i % 2 ? "/a" : "/b" }));
  const { pages, cx, calls } = setup((input) => page(input, data));
  pages.init(cx, SCOPE);
  await cx.settle();
  assert.ok(calls.every((c) => c.op !== "insights" || !c.projects.length));
  pages.page(cx, 1);
  await cx.settle();
  calls.length = 0;
  pages.filter(cx, { machine: "", folders: ["/a", "/b"] });
  await cx.settle();
  assert.equal(pages.pageIndex, 0);
  pages.page(cx, 1);
  pages.filter(cx, { days: 7 });
  await cx.settle();
  const asked = calls.filter((c) => c.op === "insights");
  assert.ok(asked.length > 1 && asked[0].cursor == null);
  for (const c of asked) assert.deepEqual(c.projects, ["/a", "/b"]);
  const now = Date.now() - 60000;
  const { from, to } = asked.at(-1);
  const scope = (time) => pages.outsideScope({ ...prompt("x", time), machine: "", cwd: "/b" });
  assert.deepEqual([scope(from - 1), scope(from), scope(to)], ["dates", "", "dates"]);
  const inside = { ...prompt("x", now), machine: "", cwd: "/b" };
  for (const patch of [{ cwd: "/c" }, { machine: "air" }]) assert.equal(pages.outsideScope({ ...inside, ...patch }), "filters");
  pages.filter(cx, { tool: "claude" });
  assert.deepEqual([pages.outsideScope(inside), pages.outsideScope({ ...inside, time: 0 })], ["filters", "undated"]);
});

const many = (count) => Array.from({ length: count }, (_, i) => prompt(String(i), 100 - i));

test("another filter empties the list at once, and nothing late of the one before comes into it", async () => {
  for (const answer of [{ error: "Late" }, page({ limit: 30, cursor: { offset: 30 } }, many(40))]) {
    const late = Promise.withResolvers();
    const { pages, cx } = setup((input) => input.cursor ? late.promise : page(input, many(input.tool ? 1 : 40)));
    pages.init(cx, SCOPE);
    await cx.settle();
    pages.page(cx, 1);
    await tick();
    pages.filter(cx, { tool: "codex" });
    assert.deepEqual([pages.rows, pages.known, pages.counts.prompts, pages.more], [[], false, 0, false]);
    await tick();
    late.resolve(answer);
    await cx.settle();
    assert.deepEqual([pages.rows.length, pages.pageIndex, pages.loading, pages.warnings], [1, 0, false, []]);
  }
});

test("a step reads only what its page needs, and nothing at the ends or while one is on its way", async () => {
  const { pages, app, cx, calls } = setup((input, machine) => page(input, many(machine ? 10 : 70)));
  app.machines = () => [ready(""), ready("air")];
  pages.init(cx, SCOPE);
  await cx.settle();
  const read = async (delta) => {
    calls.length = 0;
    pages.page(cx, delta);
    pages.page(cx, delta);
    await cx.settle();
    return calls.map(({ machine, cursor }) => `${machine} ${cursor?.offset ?? 0}`);
  };
  assert.deepEqual(await read(-1), []);
  assert.deepEqual([await read(1), await read(1), await read(1)], [[" 30"], [" 60"], []]);
  assert.equal(pages.pageIndex, 2);
  assert.deepEqual([await read(-1), pages.pageIndex], [[" 0", " 30"], 1], "the page starts in the middle of a reply");
});

test("Try again after a failed step reads only that page, checks what is open, and the error is gone meanwhile", async () => {
  let fail = true;
  const { pages, cx, calls, checks } = setup((input) => fail && input.cursor ? { error: "Busy" } : page(input, many(70)));
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.page(cx, 1);
  await cx.settle();
  assert.match(pages.warnings.join(), /Cannot read the saved history/);
  pages.select(pages.rows[0]);
  fail = false;
  calls.length = checks.length = 0;
  pages.retry(cx);
  assert.deepEqual([pages.warnings, checks], [[], [""]]);
  await cx.settle();
  assert.deepEqual(calls.map(({ op, cursor }) => [op, cursor?.offset]), [["insights", 30]]);
  assert.deepEqual([pages.pageIndex, pages.rows[0].id], [1, "30"]);
});

test("the same list or filter again starts nothing, the list closes what is open, and only another period gets a new end", async () => {
  const { pages, cx, calls } = setup((input) => page(input, many(3)));
  pages.init(cx, SCOPE);
  await cx.settle();
  pages.select(pages.rows[0]);
  calls.length = 0;
  pages.filter(cx, { days: 30 });
  assert.equal(pages.selected.id, "0");
  pages.setView(cx, "prompts");
  await cx.settle();
  assert.deepEqual([calls, pages.selected], [[], null]);
  pages.select(pages.rows[0]);
  pages.until = 5;
  pages.filter(cx, { tool: "codex" });
  assert.deepEqual([pages.until, pages.selected], [5, null]);
  pages.filter(cx, { days: 7 });
  assert.ok(pages.until > 5);
  await cx.settle();
  pages.select(pages.rows[0]);
  pages.setView(cx, "sessions");
  assert.equal(pages.selected, null);
  await cx.settle();
  calls.length = 0;
  pages.init(cx, SCOPE);
  assert.deepEqual([pages.view, pages.rows, pages.known], ["prompts", [], false], "an opening from a search starts again");
  await cx.settle();
  assert.deepEqual([pages.rows.length, calls.some(({ op }) => op === "refresh")], [3, true]);
});

test("one refresh of a machine runs at a time, its warnings show until the next one, and a failed one still reads the list", async () => {
  let stage = Promise.withResolvers(), count = 3;
  const { pages, cx, calls } = setup((input) => page(input, many(count), "r" + count), () => stage.promise);
  pages.init(cx, SCOPE);
  pages.refreshAll(cx);
  await tick();
  assert.equal(calls.filter(({ op }) => op === "insights").length, 1, "the list loads already");
  pages.refreshAll(cx);
  await tick();
  assert.equal(calls.filter(({ op }) => op === "refresh").length, 1);
  stage.resolve({ changed: false, warnings: ["A file could not be read."] });
  await cx.settle();
  assert.deepEqual([pages.refreshing, pages.warnings], [false, ["This Mac · A file could not be read."]]);
  stage = Promise.withResolvers();
  count = 4;
  pages.refreshAll(cx);
  assert.deepEqual([pages.refreshing, pages.warnings], [true, []]);
  stage.resolve({ error: "Locked" });
  await cx.settle();
  assert.match(pages.warnings.join(), /Cannot refresh the history/);
  assert.equal(pages.rows.length, 4);
});

test("when a page cannot be read after a machine left, its other rows stay, Next waits and Previous reads from the start", async () => {
  let fail = false;
  const { pages, app, cx } = setup((input, machine) => fail && input.cursor ? { error: "Busy" } : page(input, many(machine ? 40 : 70)));
  app.machines = () => [ready(""), ready("air")];
  pages.init(cx, SCOPE);
  await cx.settle();
  for (let i = 0; i < 2; i++) {
    pages.page(cx, 1);
    await cx.settle();
  }
  assert.deepEqual([pages.pageIndex, pages.more], [2, true]);
  fail = true;
  app.machines = () => [ready("")];
  pages.sync(cx);
  await cx.settle();
  assert.deepEqual([pages.pageIndex, pages.rows.every(({ machine }) => !machine), pages.warnings], [2, true, ["air · This machine is offline.", "This Mac · Cannot read the saved history."]]);
  fail = false;
  pages.page(cx, 1);
  assert.equal(pages.loading, false);
  pages.page(cx, -1);
  await cx.settle();
  assert.deepEqual([pages.pageIndex, pages.rows.map(({ id }) => id)], [1, many(70).slice(30, 60).map(({ id }) => id)]);
});
