#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Keep GPUI builders as a tree so tests can check actual control order, scroll
// boundaries and focus rings in the same render as the data being inspected.
const host = `
  export class View {}
  export const div = () => new Proxy({ nodes: [], styles: {}, then: undefined }, {
    get: (target, key, self) => key in target ? target[key] : (...args) => {
      if (key === "child") target.nodes.push(args[0]);
      else if (key === "children") target.nodes.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](self); }
      else target.styles[key] = args.at(-1) ?? true;
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div, Input = {new: div}, Editor = Input;
  export const InputState = {new: (opts) => ({
    text: opts?.value ?? "", on(event, fn) { this[event + "Event"] = fn; },
    set_value(value) { this.text = value; }, value() { return this.text; },
    set_selected_range(range) { this.range = range; },
    focus() { globalThis.app.focus = this; }, blur() {}, release() {},
  })}, EditorState = InputState;
  export const ScrollHandle = {new: () => ({scroll_to_item(i) { this.index = i; }, release() {}})};
  export const checking = () => false, shared = key => globalThis.app.shared[key] ?? null,
    setShared = (key, value) => { globalThis.app.shared[key] = value; },
    theme = () => ({ accent: "#d2fcff", ...globalThis.app.colors }), settings = () => ({zoom: globalThis.app.zoom}),
    machines = () => globalThis.app.machines, spaces = () => globalThis.app.spaces,
    nextCommand = () => new Promise(resolve => globalThis.app.command = resolve),
    appHome = () => "/fixture/herdr-app",
    exec = (...a) => globalThis.app.exec(...a), agents = () => [], terminals = agents, panes = () => globalThis.app.panes ?? [],
    openOverlay = spec => globalThis.app.actions.push(spec),
    run = (cmd, args) => globalThis.app.actions.push(args ? [cmd, args] : cmd);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: "data:text/javascript," + encodeURIComponent(host), shortCircuit: true } : next(name, ctx),
});
const { default: PromptInsights } = await import("../herdr-app/mods/prompt-insights/main.js");
const { openInsights } = await import("../herdr-app/mods/repo-spaces/insights.js");
const tick = () => new Promise((resolve) => setImmediate(resolve));

const OPEN = "workbench-prompt-insights.open";
const NONE = { requests: 0, input: 0, cache_read: 0, cache_write: 0, output: 0, calls: 0, failed: 0, sessions: 0, turns: 0,
  interruptions: 0, compactions: 0, corrections: 0, features: 0, fixed: 0 };
const noUsage = ([op]) => op === "refresh" ? { through: "2026-12-25", unread: 0 } : { version: 1, refreshed: null, unread: 0, first_day: null,
  period: { from: "2026-11-26", to: "2026-12-25", days: 30 }, previous: { from: "2026-10-27", to: "2026-11-25", days: 30 },
  filter: { project: null, tool: null }, projects: [], folders: {}, total: NONE, previous_total: NONE, days: [],
  by: { tool: [], project: [], model: [], effort: [], role: [] }, sessions: [] };
const ready = (name) => ({ name, layout: "ready" });
function sample(input, machine) {
  const { op, view, limit, cursor, at = 0 } = input;
  if (op === "refresh") return { changed: false };
  if (op === "read") {
    const text = "x".repeat(500) + "bold-00";
    return { key: input.key, sessionRevision: "rev", promptCount: 1, messageCount: 1, offset: at,
      messages: [{ role: "user", at, text, turn: "u", anchor: "a", start: 0, end: text.length, total: text.length }],
      ordered: true, stale: false };
  }
  const size = machine ? 1 : 30, start = cursor?.offset ?? 0;
  const rows = Array.from({ length: Math.min(size - start, limit) }, (_, i) => ({
    key: "k" + i, tool: "codex", id: "id-" + i, cwd: "/repo", profile: "codex", name: "Session " + i,
    sessionRevision: "rev", prompts: 1, messages: 1, matched: 1, ordered: true, stale: false, time: machine ? 1 : 100 - i,
    ...(view === "prompts" ? { role: "user", at: 0, turn: "u", anchor: "a", byte: 500, excerptAt: 81,
      excerpt: "…" + "x".repeat(80) + "bold-" + String(i).padStart(2, "0") + "y".repeat(131) + "…" } : {}),
  }));
  const offset = start + rows.length, counts = { prompts: size, sessions: size };
  return { revision: "r", rows, counts: { ...counts, projects: 1 }, tools: { codex: counts },
    next: offset < size ? { revision: "r", scope: "s", offset } : null, warnings: [],
    coverage: { titleOnly: 0, stale: 0, unordered: 0, withoutReplies: size } };
}

// `opening` is what openInsights shares. Without a search hit, each test starts in Prompts.
// `helper` answers workbench-insights.py and `limits` workbench --list accounts.
function setup(read = sample, opening = null, machines = [ready(null)], { helper = noUsage, limits = "", start = "prompts" } = {}) {
  const app = globalThis.app = {
    machines, spaces: [], calls: [], zoom: 1, shared: opening ? { [OPEN]: { ...opening, at: 1 } } : {}, actions: [],
    timeouts: [], helper: [], shells: [],
    async exec(cmd, args, { on, timeout } = {}) {
      if (cmd === "python3") {
        app.helper.push(args.slice(2));
        assert.deepEqual(args.slice(0, 2), ["-I", "/fixture/bin/workbench-insights.py"]);
        const reply = await helper(args.slice(2));
        return reply.stderr === undefined ? { code: 0, stdout: JSON.stringify(reply), stderr: "" } : { code: 1, stdout: "", ...reply };
      }
      if (cmd === "/fixture/bin/workbench") {
        app.shells.push(args);
        return { code: limits === null ? 1 : 0, stdout: limits ?? "", stderr: "" };
      }
      const input = JSON.parse(args[0]);
      app.timeouts.push([input.op, timeout]);
      app.calls.push({ ...input, on });
      return { code: 0, stdout: JSON.stringify(await read(input, on)) };
    },
  };
  globalThis.window = { viewport_size: () => ({ width: 2112, height: 1472 }) };
  const cx = {
    notify() {}, stop_propagation() {}, spawn(fn) { void fn(cx); },
    focus_handle: () => ({ focus() { app.focus = this; } }),
    timer: { after(_delay, fn) { app.timer = () => fn(cx); } },
  };
  const view = new PromptInsights();
  view.init(undefined, cx);
  let root;
  function draw() {
    root = view.render(cx);
    return root;
  }
  function resize(width, height = 640, zoom = 1) {
    app.zoom = zoom;
    draw().styles.on_size_change({ width: width * zoom, height: height * zoom }, cx);
    return draw();
  }
  async function command(value) {
    app.command(value);
    await tick();
    return draw();
  }
  function press(key, shift = false) {
    root.styles.on_key_down({ key, modifiers: { shift } }, cx);
    return draw();
  }
  function tabTo(id) {
    const visited = new Set();
    while (view.ui.focused !== id) {
      assert.ok(!visited.has(view.ui.focused), "could not reach " + id + " with Tab");
      visited.add(view.ui.focused);
      press("tab");
    }
    assert.equal(find(root, id).styles.border_color, "#d2fcff", "visible focus on " + id);
  }
  async function activate(id) {
    tabTo(id);
    press("enter");
    await tick();
    return draw();
  }
  // Choose a list of Prompts by its tab, or by the menu of a narrow tab.
  async function list(name) {
    if (!find(draw(), "views")) return activate("view-" + name);
    await activate("views");
    return activate("choice-" + ["prompts", "sessions", "patterns", "recommendations"].indexOf(name));
  }
  if (!opening && start !== "overview") find(draw(), "tab-" + start).styles.on_click({}, cx);
  return { app, view, cx, draw, resize, command, press, tabTo, activate, list };
}

function tree(node) {
  return typeof node === "string" ? [node] : [node, ...node.nodes.flatMap(tree)];
}
function find(node, id) {
  return tree(node).find((el) => el.styles?.id === id);
}
const text = (node) => tree(node).filter((el) => typeof el === "string").join(" ");

const result = { kind: "prompt", score: 75, coverage: 4, model: "sample", rubric: "v1",
  criteria: [{ name: "clarity", score: 7, reason: "Unclear", at: 0, quote: "bold-00" }],
  improvementCriterion: "clarity", cannotAssess: ["consistency", "efficiency"],
  improvement: "Name the headings.", rewrite: "Keep the headings plain.".repeat(600), assumptions: "Keep the structure." };
function reviewData(overrides = {}) {
  const expires = Date.now() + 600000;
  return (input, on) => {
    if (overrides[input.op]) return overrides[input.op](input);
    if (input.op === "assess-result") return { result: null };
    if (input.op === "assess-prepare") return {
      reference: "one", expires, recipient: "Recipient", provider: "Provider", model: "sample",
      organization: "org", account: "Personal · " + "default".repeat(150) + " ••••3821", billing: "test route",
      usage: "Test usage", allowed: true, included: 5, omitted: 1, omittedAt: 5, gaps: "One omitted for size",
      input: input.cursor ? "second part" : "secret\n  exact text", next: input.cursor ? null : "page2",
      inputBytes: 180, bodyBytes: 20, instructionBytes: 100, framingBytes: 60, outputLimit: 2048,
    };
    if (input.op === "assess-consent") return { authorized: true };
    if (input.op === "assess-run") return { result };
    if (input.op === "assess-cancel") return { cancelled: true };
    if (input.op === "assess-lease") return { active: true };
    return sample(input, on);
  };
}

async function reviewCase(overrides, width = 420, remote = false) {
  const s = setup(reviewData(overrides), null, remote ? [ready("studio")] : undefined);
  await tick();
  s.resize(width, 640);
  const list = await s.list("prompts");
  await s.activate(find(list, "results").nodes[0].styles.id);
  return s;
}

test("review pages keep exact text and destination, focus Cancel, and never send on Back", async () => {
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    const s = await reviewCase({}, width);
    const page = await s.activate("review");
    assert.equal(s.view.ui.focused, "cancel-review");
    assert.match(text(page), /secrets/i);
    assert.match(text(page), /omitted/i);
    assert.ok(tree(page).some((label) => typeof label === "string" && label.length < 100 && label.includes("3821")));
    const editor = () => s.view.ui.controls.get("review-text").input.value();
    assert.equal(editor(), "secret\n  exact text");
    await s.activate("next-preview");
    assert.equal(editor(), "second part");
    await s.activate("previous-preview");
    assert.equal(editor(), "secret\n  exact text");
    await s.activate("destination");
    assert.match(editor(), /3821/);
    assert.match(editor(), /test route/);
    s.press("escape");
    await tick();
    assert.equal(s.view.ui.focused, "review");
    assert.ok(find(s.draw(), "reader"));
    const calls = s.app.calls.filter((r) => r.op.startsWith("assess-"));
    assert.equal(calls.at(-1).op, "assess-cancel");
    assert.ok(!calls.some((r) => ["assess-consent", "assess-run"].includes(r.op)));
    assert.doesNotMatch(JSON.stringify(calls), /secret|3821|bold-00/);
  }
});

test("a pending export refresh suspends review controls without cancelling an unchanged target", async () => {
  for (const stage of ["preview", "running"]) {
    const exports = Promise.withResolvers(), check = Promise.withResolvers(), run = Promise.withResolvers();
    let checking = false;
    const s = await reviewCase({
      refresh: (r) => r.stage === "main" ? { more: true } : exports.promise,
      read: (r) => checking ? check.promise : sample(r),
      "assess-run": () => run.promise,
    });
    await s.activate("review");
    if (stage === "running") await s.activate("send-review");
    checking = true;
    exports.resolve({ changed: true });
    await tick();
    const pending = s.draw();
    assert.equal(s.view.review.stage, stage);
    assert.ok(!find(pending, "send-review"));
    assert.ok(find(pending, stage === "running" ? "stop-review" : "cancel-review"));
    check.resolve(sample(s.app.calls.filter((r) => r.op === "read").at(-1)));
    await tick();
    s.draw();
    assert.equal(s.view.review.stage, stage);
    assert.ok(!s.app.calls.some((r) => r.op === "assess-cancel"));
    if (stage === "preview") assert.ok(s.view.review.sendable);
    else { run.resolve({ result }); await tick(); assert.equal(s.view.review.stage, "result"); }
  }
});

test("review blocks remote, stale, unverified and expired destinations", async () => {
  const remote = await reviewCase({}, 420, true);
  assert.ok(!remote.view.ui.controls.has("review"));
  assert.ok(remote.app.calls.every((r) => !r.op.startsWith("assess-") && !r.ratings));
  const stale = await reviewCase({ read: (r) => ({ ...sample(r), stale: true }) });
  assert.ok(!stale.view.ui.controls.has("review"));
  for (const patch of [{ account: "" }, { billing: "" }, { allowed: false, reason: "Account unknown" }, { expires: 1 }]) {
    const s = await reviewCase({ "assess-prepare": (r) => ({ ...reviewData()(r), ...patch }) });
    await s.activate("review");
    assert.ok(!s.view.ui.controls.has("send-review"));
    s.view.close();
    await tick();
    assert.ok(!s.app.calls.some((r) => r.op === "assess-run"));
  }
});

test("only explicit consent runs once, rating is a versioned estimate and a rewrite copies as inert text", async () => {
  const s = await reviewCase({});
  await s.activate("review");
  const send = s.view.ui.controls.get("send-review");
  send.action(s.cx);
  send.action(s.cx);
  await tick();
  const output = s.draw();
  assert.match(text(output), /7.5.*4.*10/);
  assert.match(text(output), /sample.*v1/);
  assert.deepEqual(s.app.calls.filter((r) => ["assess-consent", "assess-run"].includes(r.op)).map((r) => r.op),
    ["assess-consent", "assess-run"]);
  assert.deepEqual(s.app.timeouts.filter(([op]) => op.startsWith("assess-") && op !== "assess-run").map(([,t]) => t).filter((t) => t > 30000), []);
  assert.ok(s.app.timeouts.some(([op, t]) => op === "assess-run" && t === 120000));
  const writes = [];
  s.cx.write_to_clipboard = (v) => writes.push(v);
  await s.activate("copy-rewrite");
  assert.deepEqual(writes, [result.rewrite]);
  assert.deepEqual(s.app.actions, []);
  assert.ok(s.view.review.text.value().includes("clarity"));
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /bold-00/);
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /Cannot assess.*consistency.*efficiency/s);
});

test("session feedback identifies the supported action and pages citations before jumping", async () => {
  const citations = Array.from({ length: 20 }, (_, at) => ({ at, quote: "Quote " + at }));
  const feedback = { kind: "session", model: "sample", rubric: "1", action: "List headings", actionObservation: 0,
    observations: [{ text: "The headings changed", citations }] };
  const s = setup(reviewData({
    read: (r) => ({ ...sample({ ...r, at: r.offset }), messageCount: 20 }),
    "assess-result": (r) => { assert.equal(r.kind, "session"); return { result: feedback }; },
  }));
  await tick();
  s.resize(420);
  const list = await s.list("sessions");
  await s.activate(find(list, "results").nodes[0].styles.id);
  assert.doesNotMatch(text(await s.activate("review")), /overall|criteria/);
  assert.match(s.view.review.text.value(), /observation 1/i);
  await s.activate("next-feedback");
  assert.ok([...s.view.ui.controls.keys()].filter((id) => id.startsWith("cite-")).length <= 2);
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /Quote 2/);
  await s.activate("cite-1");
  assert.equal(s.view.detail.page.message.at, 3);
  assert.deepEqual(s.app.calls.filter((r) => r.op.startsWith("assess-")).map((r) => r.op), ["assess-result"]);
});

test("a direct edit detected during review refreshes the local index before showing cached ratings", async () => {
  const s = await reviewCase({ "assess-prepare": () => ({ error: "ignored", code: "changed" }) });
  const start = s.app.calls.length;
  assert.match(text(await s.activate("review")), /changed/);
  assert.ok(s.app.calls.slice(start).some((r) => r.op === "refresh" && !r.on));
});

test("only local, rated samples have a median, split by model and rubric", async () => {
  const data = (r, on) => ({ ...sample(r, on), ratings: on ? [{ model: "remote", rubric: "1", rated: 1, median: 100 }] :
    [{ model: "v2", rubric: "1", rated: 4, median: 75 }, { model: "v3", rubric: "1", rated: 0, median: null },
      { model: "v2", rubric: "2", rated: 1, median: 80 }] });
  const s = setup(data, null, [ready(null), ready("studio")]);
  await tick();
  const summary = text(s.resize(420));
  assert.match(summary, /v2.*1.*7\.5.*4 of 30.*v2.*2.*8\.0.*1 of 30/);
  assert.doesNotMatch(summary, /remote|v3|NaN/);
});

test("Stop, close, lease loss and timeout suppress late output and never retry a send", async () => {
  for (const end of ["stop", "close", "lease", "timeout"]) {
    const late = Promise.withResolvers();
    const s = await reviewCase({ "assess-run": () => late.promise, "assess-lease": () => ({ active: false }) });
    await s.activate("review");
    await s.activate("send-review");
    assert.equal(s.view.ui.focused, "stop-review");
    if (end === "stop") await s.activate("stop-review");
    if (end === "close") s.view.close();
    if (end === "lease") { s.app.timer(); await tick(); }
    late.resolve(end === "timeout" ? { error: "hidden", code: "timeout" } : { result });
    await tick();
    if (end !== "close") {
      const status = text(s.draw());
      assert.doesNotMatch(status, /7\.5|hidden/);
      assert.match(status, /usage|quota/i);
      await s.activate("retry-review");
      assert.equal(s.app.calls.filter((r) => r.op === "assess-prepare").length, 2);
    }
    assert.equal(s.app.calls.filter((r) => r.op === "assess-run").length, 1);
    assert.ok(s.app.calls.some((r) => r.op === "assess-cancel"));
  }
});

const rule = "No bold text.";
function history() {
  let feedback = "", revision = "r";
  const examples = Array.from({ length: 9 }, (_, i) => ({
    ...sample({ view: "prompts", limit: 1 }).rows[0],
    key: "source-" + (i % 7), id: "session-" + (i % 7), name: "a".repeat(220) + " " + i,
    cwd: "/" + "project".repeat(100), profile: "profile".repeat(100),
    excerpt: "Use plain text. NO bold text.", at: i, anchor: "a" + i, turn: "u" + i, byte: 16,
    messages: 10, prompts: 2,
  }));
  return (input, machine) => {
    if (input.op === "read") {
      const row = examples[input.at], text = row.excerpt;
      return { key: row.key, sessionRevision: "rev", promptCount: 2, messageCount: 10, offset: row.at,
        messages: [{ ...row, text, start: 0, end: text.length, total: text.length }], ordered: true, stale: false };
    }
    if (input.op === "insight-feedback") {
      feedback = input.feedback;
      return { feedback, revision: revision += "x" };
    }
    const data = sample(input, machine);
    if (!["patterns", "recommendations", "examples"].includes(input.view)) return data;
    data.revision = revision;
    data.counts = { prompts: 9, sessions: 7, projects: 1 };
    if (input.view === "examples") {
      const offset = input.cursor?.offset ?? 0;
      data.rows = examples.slice(offset, offset + 4);
      data.next = offset + 4 < examples.length ? { revision, offset: offset + 4, scope: "s" } : null;
    } else {
      const p = { key: "bold", version: "v1", name: "No bold text", rule, feedback,
        occurrences: 9, sessions: 7, independent: 3, reason: "" };
      data.rows = [p];
      if (input.view === "patterns") data.rows.push({ ...p, key: "conflict", name: "Run tests",
        rule: "", feedback: "", reason: "Conflicting instructions" });
      data.counts.patterns = data.rows.length;
    }
    return data;
  };
}

test("Prompts opens Patterns and Recommendations with keyboard access to long evidence at every width", async () => {
  const s = setup(history());
  await tick();
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    for (const view of ["patterns", "recommendations"]) {
      s.resize(width, width === 1040 ? 720 : 640, 2);
      const list = await s.list(view);
      const first = find(list, "results").nodes[0].styles.id;
      assert.match(text(list), /9 occurrences.*7 sessions.*3 independent/);
      assert.match(text(list), /English/);
      const detail = await s.activate(first);
      assert.equal(s.view.ui.focused, "back");
      assert.equal(!!find(detail, "results"), width >= 960);
      if (width >= 960) assert.equal(find(detail, first).styles.aria_selected, true);
      const evidence = find(detail, "examples");
      assert.equal(evidence.styles.overflow_y_scrollbar, true);
      assert.match(text(evidence), /NO bold text.*Turn 1.*ssion-0/);
      assert.ok(evidence.nodes[0].styles.tooltip.includes("/" + "project".repeat(100)));
      const action = view === "patterns" ? "show-recommendation" : "show-pattern";
      await s.activate(action);
      if (view === "patterns") s.tabTo("copy-rule");
      s.press("escape");
      assert.equal(s.view.ui.focused, action);
      s.press("escape");
      assert.equal(s.view.ui.focused, first);
      s.press("escape");
      await tick();
    }
  }
});

test("nine examples open their exact prompts and Back preserves the evidence page, scroll and focus", async () => {
  const s = setup(history());
  await tick();
  s.resize(420);
  const list = await s.list("patterns");
  assert.ok(!s.app.calls.some((c) => c.view === "examples"));
  let root = await s.activate(find(list, "results").nodes[0].styles.id);
  for (let page = 0; page < 3; page++) {
    const examples = find(root, "examples");
    for (const [i, row] of examples.nodes.entries()) {
      const at = 4 * page + i, id = row.styles.id;
      const detail = await s.activate(id);
      assert.ok(find(detail, "reader") && find(detail, "context"));
      assert.equal(s.view.ui.controls.get("reader").input.range.start, 16);
      assert.deepEqual(s.app.calls.at(-1), {
        op: "read", key: "source-" + (at % 7), sessionRevision: "rev", role: "user", at,
        turn: "u" + at, anchor: "a" + at, byte: 16, single: true, limit: 1, on: null,
      });
      if (!at) {
        await s.activate("context");
        assert.ok(find(s.press("escape"), "context"));
      }
      s.resize(1040);
      const returned = s.press("escape");
      assert.equal(s.view.ui.focused, id);
      assert.equal(find(returned, "examples").styles.track_scroll, examples.styles.track_scroll);
      assert.equal(s.view.model.examplePage, page);
      s.resize(420);
    }
    if (page < 2) root = await s.activate("next-examples");
  }
  await s.activate("prev-examples");
  assert.equal(s.view.model.examplePage, 1);
  assert.equal(s.app.calls.filter((c) => c.op === "read").length, 9);
});

test("pattern filters run only on submit or Clear, and conflicting guidance keeps links without a rule", async () => {
  const s = setup(history());
  await tick();
  s.resize(420);
  await s.list("patterns");
  const calls = s.app.calls.length;
  for (const q of ["no", "no bold", "no bold text"]) {
    s.view.query.set_value(q);
    s.view.query.changeEvent({}, s.cx);
    s.app.timer?.();
    await tick();
    s.draw();
  }
  assert.equal(s.app.calls.length, calls);
  await s.activate("search-patterns");
  assert.equal(s.app.calls.at(-1).q, "no bold text");
  const root = await s.activate("clear");
  assert.equal(s.app.calls.at(-1).q, "");
  s.tabTo(find(root, "results").nodes[0].styles.id);
  s.press("down");
  const conflict = await s.activate(s.view.ui.focused);
  assert.match(text(conflict), /Conflicting instructions/);
  assert.ok(find(conflict, "examples"));
  for (const id of ["show-recommendation", "copy-rule", "useful", "dismiss", "restore"]) assert.ok(!find(conflict, id));
});

test("rules support clipboard-only copy and source feedback, and offline evidence disables every action", async () => {
  const s = setup(history()), writes = [];
  s.cx.write_to_clipboard = (value) => writes.push(value);
  await tick();
  s.resize(420);
  const list = await s.list("recommendations");
  await s.activate(find(list, "results").nodes[0].styles.id);
  const calls = s.app.calls.length;
  assert.match(text(await s.activate("copy-rule")), /Rule copied/);
  assert.deepEqual(writes, [rule]);
  assert.equal(s.app.calls.length, calls);
  assert.match(text(await s.activate("useful")), /✓ Useful/);
  const dismissed = await s.activate("dismiss");
  assert.ok(find(dismissed, "restore") && !find(dismissed, "copy-rule"));
  assert.ok(find(await s.activate("restore"), "copy-rule"));
  assert.deepEqual(s.app.calls.filter((c) => c.op === "insight-feedback").map((c) => c.feedback),
    ["useful", "dismissed", ""]);
  const old = s.view.ui.controls.get("copy-rule");
  s.app.machines[0].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Pattern unavailable.*This Mac/);
  assert.equal(s.view.ui.focused, "back");
  assert.ok(!find(offline, "copy-rule") && !find(offline, "useful") && !find(offline, "examples"));
  old.action(s.cx);
  assert.deepEqual(writes, [rule]);
  s.press("escape");
  assert.equal(s.view.model.pattern, null);
  assert.equal(s.view.ui.focused, "views");
  assert.deepEqual(s.app.actions, []);
});

test("pending or changed evidence withholds rule actions", async () => {
  const read = history(), late = Promise.withResolvers();
  const s = setup((input, machine) => input.view === "examples" ? late.promise : read(input, machine));
  await tick();
  s.resize(420);
  const list = await s.list("recommendations");
  await s.activate(find(list, "results").nodes[0].styles.id);
  assert.ok(!s.view.ui.controls.has("copy-rule") && !s.view.ui.controls.has("dismiss"));
  late.resolve({ error: "Changed", code: "changed" });
  await tick();
  assert.match(text(s.draw()), /changed/i);
  assert.ok(!s.view.ui.controls.has("copy-rule") && !s.view.ui.controls.has("useful"));
});

test("refreshing a deleted source removes its open reader and rule actions", async () => {
  const read = history();
  let deleted = false;
  const s = setup((input, machine) => {
    const data = read(input, machine);
    if (!deleted || input.view !== "recommendations") return data;
    return { ...data, revision: "after", rows: [], counts: { ...data.counts, patterns: 0 } };
  });
  await tick();
  s.resize(420);
  const list = await s.list("recommendations");
  const detail = await s.activate(find(list, "results").nodes[0].styles.id);
  assert.ok(find(await s.activate(find(detail, "examples").nodes[0].styles.id), "reader"));
  deleted = true;
  const changed = await s.activate("refresh");
  assert.match(text(changed), /evidence changed/i);
  for (const id of ["reader", "copy-prompt", "copy-rule", "useful", "dismiss"]) assert.ok(!find(changed, id));
  assert.equal(s.view.detail.row, null);
  assert.ok(!find(s.press("escape"), "results"));
});

const saved = {
  machine: "", sourceKey: "codex:fixture", key: JSON.stringify(["", "codex:fixture"]),
  id: "fixture", name: "Saved session", tool: "codex", profile: "codex", cwd: "/repo", sessionRevision: "rev",
  role: "user", at: 0, count: 1, anchor: "a", turn: "u", byte: 500, time: Date.now() - 60000,
};

test("Refresh rechecks a saved hit when another search already committed the change", async () => {
  for (const scenario of ["deletion", "replacement", "failed page"]) {
    const change = scenario === "deletion" ? { error: "Deleted." } : { sessionRevision: "replacement" };
    let changed = false;
    const s = setup((input, machine) => {
      const reply = sample(input, machine);
      if (!changed && scenario === "failed page" && input.op === "insights") return { error: "Retry.", code: "changed" };
      return changed && input.op === "read" ? { ...reply, ...change } : reply;
    }, { hit: saved, caller: "popup", restore: {} });
    await tick();
    assert.ok(find(s.draw(), "reader"));
    changed = true;
    const start = s.app.calls.length;
    const root = await s.activate("refresh");
    assert.ok(s.app.calls.slice(start).some((c) => c.op === "refresh"), "Refresh must rescan history even after a page failure");
    for (const id of ["reader", "copy-prompt", "review", "results"]) assert.ok(!find(root, id), id);
    assert.ok(find(root, "search-again"));
  }
});

test("a saved prompt outside the date range keeps the filters and returns to the popup by keyboard", async () => {
  const hit = { ...saved, terminal: "t1", savedTime: Date.now() - 31 * 86400000 };
  const restore = { query: "bold", scroll: 19 };
  const s = setup(sample, { hit, caller: "popup", restore });
  await tick();
  const root = s.resize(420), { view, app } = s;
  assert.equal(view.model.view, "prompts");
  assert.deepEqual(view.model.scope, { machine: "*", tool: "", q: "", project: "", days: 30 });
  assert.match(text(root), /Outside.*30 days/i);
  assert.equal(view.ui.focused, "back");
  assert.equal(view.ui.controls.get("reader").input.range.start, 500);
  const read = {
    op: "read", key: "codex:fixture", sessionRevision: "rev", at: 0, role: "user", turn: "u", anchor: "a",
    byte: 500, single: true, limit: 1, on: null,
  };
  assert.deepEqual(app.calls.filter((c) => c.op === "read"), [read, read], "open and recheck after refresh");
  assert.ok(app.calls.every((c) => ["refresh", "read", "insights"].includes(c.op)));
  assert.ok(find(s.resize(1040), "results"));
  await s.activate("context");
  s.press("escape");
  assert.deepEqual(app.actions, [], "Escape first returns from context to the prompt");
  s.press("escape");
  assert.equal(app.actions.length, 1);
  const [spec] = app.actions;
  assert.equal(spec.mod, "workbench-start");
  assert.equal(spec.props.step, "search");
  assert.deepEqual(spec.props.restore, restore);
});

test("assistant and title hits open Sessions, including an undated title-only session", async () => {
  for (const role of ["assistant", "name"]) {
    const title = role === "name";
    const hit = { ...saved, role, time: 0, at: title ? 0 : 2, byte: undefined,
      turn: title ? undefined : "a2", anchor: title ? undefined : "b" };
    const s = setup((input, on) => {
      if (input.op !== "read") return sample(input, on);
      return { key: "codex:fixture", sessionRevision: "rev", ordered: true, stale: false,
        messageCount: title ? 0 : 3, promptCount: title ? 0 : 1, offset: hit.at,
        messages: title ? [] : [{ at: 2, role: "assistant", turn: "a2", anchor: "b", text: "OK", start: 0, end: 2, total: 2 }] };
    }, { hit, caller: "sidebar", restore: {} });
    await tick();
    const root = s.resize(420);
    assert.equal(s.view.model.view, "sessions");
    assert.match(text(root), /Undated.*Outside/i);
    assert.match(text(root), title ? /Title only/ : /Message 3 of 3.*Assistant/);
    const read = s.app.calls.find((c) => c.op === "read");
    assert.equal(read.sessionRevision, "rev");
    assert.equal(read.at, title ? undefined : 2);
    assert.equal(read.role, title ? undefined : "assistant");
    assert.equal(read.turn, hit.turn);
    s.press("shift");
    await s.activate("back");
    assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
  }
});

test("assistant-only history stays readable and explains why session review is unavailable", async () => {
  const hit = { ...saved, role: "assistant", byte: 0 };
  const s = setup((input, machine) => {
    const data = sample(input, machine);
    if (input.op === "read") {
      data.promptCount = 0;
      data.messages[0].role = "assistant";
    }
    return data;
  }, { hit, caller: "popup", restore: {} });
  await tick();
  const root = s.resize(420);
  assert.ok(find(root, "reader"));
  assert.match(text(root), /No indexed user prompt/i);
  assert.ok(!s.view.ui.controls.has("review"));
  s.view.review.open(s.cx);
  assert.ok(!s.app.calls.some((c) => c.op.startsWith("assess-")));
});

test("a changed or unverified hit never exposes the old reader or results and offers a fresh search", async () => {
  for (const patch of [{}, { sourceKey: "live:t1" }, { sessionRevision: undefined }, { turn: undefined }, { anchor: "" }]) {
    const s = setup((input, on) => input.op === "read" ? { ...sample(input, on), sessionRevision: "new" } : sample(input, on),
      { hit: { ...saved, ...patch }, caller: "sidebar", restore: {} });
    await tick();
    const root = s.draw();
    assert.equal(s.app.calls.filter((c) => c.op === "read").length, Object.keys(patch).length ? 0 : 2);
    assert.doesNotMatch(text(root), /Saved session/);
    assert.ok(!find(root, "reader") && !find(root, "results"));
    assert.match(text(root), /Search again/);
    await s.activate("search-again");
    assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
  }
});

test("an offline search hit cannot reveal an unverified title", async () => {
  const hit = { ...saved, machine: "offline", key: JSON.stringify(["offline", saved.sourceKey]) };
  const s = setup(sample, { hit, caller: "sidebar", restore: {} });
  await tick();
  const root = s.resize(420);
  assert.match(text(root), /Session unavailable.*offline/);
  assert.doesNotMatch(text(root), /Saved session/);
  assert.ok(!s.app.calls.some((c) => c.op === "read"));
  s.press("escape");
  assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
});

test("a copy failure from search hides obsolete text and preserves its reason", async () => {
  const s = setup((input, on) => {
    const reply = sample(input, on);
    if (input.op === "read" && input.byte === 0) reply.sessionRevision = "changed";
    return reply;
  }, { hit: saved, caller: "sidebar", restore: {} });
  await tick();
  s.resize(420);
  const result = await s.activate("copy-prompt");
  assert.match(text(result), /saved session changed.*Search again/i);
  assert.ok(!find(result, "reader"));
  assert.equal(s.view.ui.focused, "back");
  s.press("escape");
  assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
});

test("return or disconnection cancels an in-flight copy even if the machine reconnects", async () => {
  for (const disconnect of [true, false]) {
    const late = Promise.withResolvers(), writes = [];
    const s = setup((input, on) => input.op === "read" && input.byte === 0 ? late.promise : sample(input, on),
      { hit: saved, caller: "sidebar", restore: {} });
    s.cx.write_to_clipboard = (value) => writes.push(value);
    await tick();
    s.resize(420);
    const pending = await s.activate("copy-prompt");
    assert.match(text(pending), /Cancel copy/);
    if (disconnect) {
      s.app.machines.length = 0;
      assert.match(text(s.draw()), /Session unavailable/);
      s.app.machines.push(ready(null));
      assert.match(text(s.draw()), /Session unavailable/);
      assert.equal(s.view.ui.focused, "back");
    } else s.press("escape");
    late.resolve(sample({ op: "read", key: "codex:fixture" }));
    await tick();
    assert.deepEqual(writes, []);
    if (disconnect) s.press("escape");
    assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
  }
});

test("all 30 rows stay within a bounded list between its title and pager, even beside a detail", async () => {
  const s = setup();
  await s.command("prompts");
  for (const [width, height] of [[1040, 720], [420, 640]]) {
    const root = s.resize(width, height), list = find(root, "results");
    assert.equal(list.nodes.length, 30);
    assert.equal(list.styles.overflow_y_scrollbar, true);
    const column = tree(root).find((el) => el.nodes?.includes(list));
    const split = tree(root).find((el) => el.nodes?.includes(column));
    const frame = tree(root).find((el) => el.nodes?.includes(split));
    assert.ok(frame.styles.h > 0 && frame.styles.h < height);
    assert.equal(split.styles.items_stretch, true, "the list and detail must fill the same bounded height");
    assert.equal(split.styles.overflow_hidden, true, "tall rows cannot escape over the toolbar or footer");
    assert.ok(find(column, "next-page"));
    assert.ok(find(column, "prev-page"));
  }
});

test("view menu, filters and row keyboard focus follow the measured width and zoom", async () => {
  const s = setup();
  const { view, app } = s;
  await tick();
  assert.equal(app.focus, view.ui.handle);
  s.resize(1040);
  assert.equal(find(s.draw(), "tab-prompts").styles.border_color, "#00000000", "no ring before a key press");
  s.press("tab");
  s.press("tab", true);
  s.tabTo("tab-prompts");
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    const root = s.resize(width, width === 1040 ? 720 : 640, 2);
    assert.equal(!!find(root, "views"), width < 960);
    assert.equal(!!find(root, "view-prompts"), width >= 960);
    assert.doesNotMatch(text(root), /median|typical rating/i);
    if (width >= 960) assert.match(text(root), /Prompts by tool/);
    if (width < 960) {
      await s.activate("views");
      s.press("down");
      assert.equal(view.ui.focused, "choice-1");
      s.press("escape");
      assert.equal(view.ui.focused, "views");
    } else {
      s.tabTo("view-prompts");
      s.press("right");
      assert.equal(view.ui.focused, "view-sessions");
    }
    const prompts = await s.list("prompts");
    const ids = find(prompts, "results").nodes.map((row) => row.styles.id);
    s.tabTo(ids[0]);
    s.press("down");
    assert.equal(view.ui.focused, ids[1]);
    s.press("tab");
    assert.equal(view.ui.focused, find(prompts, "places") ? "places" : "tab-overview", "one Tab stop for the list, arrow keys within it");
    s.press("escape");
    await tick();
    s.draw();
    await s.list("sessions");
    assert.equal(view.model.view, "sessions");
    s.press("escape");
    await tick();
    s.draw();
  }
});

test("a click hides the focus ring and the next key shows it on the same control", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  s.tabTo("view-prompts");
  const ring = () => find(s.draw(), "view-prompts").styles.border_color;
  let redraws = 0;
  s.cx.notify = () => redraws++;
  // Disabled Clear leaves the focus where it was.
  for (const id of ["view-prompts", "clear"]) {
    redraws = 0;
    find(s.draw(), id).styles.on_mouse_down({}, s.cx);
    assert.equal(redraws, 1);
    assert.equal(ring(), "#00000000");
    s.press("shift");
    assert.equal(redraws, 2);
    assert.equal(ring(), "#d2fcff");
  }
});

test("the tabs stay first in a wide window and Back appears only for an open row", async () => {
  const s = setup();
  await s.command("prompts");
  const root = s.resize(1040);
  assert.ok(!find(root, "back"));
  const open = await s.activate(find(root, "results").nodes[0].styles.id);
  const ids = tree(open).map((el) => el.styles?.id).filter(Boolean);
  assert.ok(ids.indexOf("back") > ids.indexOf("view-recommendations"));
});

test("limits of the history are muted and explained, and only problems use the warning color", async () => {
  let limits = {};
  const s = setup((input, on) => {
    const page = sample(input, on);
    if (input.op === "read") return { ...page, ...limits };
    if (page.coverage) Object.assign(page.coverage, { unordered: 2, titleOnly: 1, stale: input.tool ? 1 : 0 });
    return page;
  });
  const colors = { muted: "#muted", blocked: "#blocked" };
  Object.assign(globalThis.app, { colors });
  await tick();
  const color = (root, label) => tree(root).find((el) => el.nodes?.some((node) => typeof node === "string" && node.includes(label)))?.styles.text_color;
  const page = () => s.resize(1040);
  assert.match(text(page()), /30 sessions without replies · 1 session with only a title/);
  assert.equal(color(page(), "uncertain order"), colors.muted);
  const list = await s.command("prompts");
  for (const stale of [false, true]) {
    limits = { ordered: false, stale };
    const open = await s.activate(find(list, "results").nodes[0].styles.id);
    assert.equal(color(open, "Order unknown"), colors.muted);
    assert.equal(color(open, "Stale history"), stale ? colors.blocked : undefined);
    s.press("escape");
  }
  assert.match(text(await s.activate("status")), /cannot support a recommendation/);
  s.press("escape");
  s.view.model.filter(s.cx, { tool: "codex" });
  await tick();
  assert.equal(color(page(), "1 session with stale data"), colors.blocked);
  assert.equal(color(page(), "uncertain order"), colors.muted, "a problem does not turn the limits red");
});

test("the preview shows what the request leaves out in gray", async () => {
  const s = await reviewCase({}, 1040);
  Object.assign(globalThis.app, { colors: { muted: "#muted", blocked: "#blocked" } });
  const gap = tree(await s.activate("review")).find((el) => el.nodes?.includes("One omitted for size"));
  assert.equal(gap.styles.text_color, "#muted");
});

test("an original leading ellipsis never hides the actual match", async () => {
  const s = setup((q, on) => {
    const page = sample(q, on);
    if (q.view === "prompts") for (const row of page.rows) {
      Object.assign(row, { byte: 4, excerptAt: 2, excerpt: "… bold " + "x".repeat(200) });
    }
    return page;
  });
  await s.command("prompts");
  s.resize(420);
  s.view.query.set_value("bold");
  s.view.search(s.cx);
  await tick();
  assert.ok(text(find(s.draw(), "results").nodes[0]).includes("bold"));
});

test("search keeps suffixes and identity visible, and Clear empties the input", async () => {
  const s = setup();
  const { app, view } = s;
  await s.command("prompts");
  s.resize(420);
  s.tabTo("query");
  assert.equal(app.focus, view.query);
  for (const phrase of ["of bold fonts in the release", "overuse of bold fonts in the release summary"]) {
    view.query.set_value(phrase);
    view.query.changeEvent({}, s.cx);
    s.press("left");
    s.press("right");
    assert.equal(view.ui.focused, "query");
    app.timer();
    await tick();
  }
  const root = s.draw(), list = find(root, "results");
  assert.equal(app.calls.at(-1).q, "overuse of bold fonts in the release summary");
  assert.match(text(list.nodes[0]), /…x+bold-00y+….*Unrated.*Turn 1.*id-0/);
  assert.match(text(list.nodes[1]), /bold-01/);
  const first = list.nodes[0].styles.id;
  const detail = await s.activate(first);
  assert.ok(find(detail, "reader"));
  assert.equal(view.ui.focused, "back");
  assert.equal(view.model.selected.id, "id-0");
  const expanded = s.resize(1040, 720);
  assert.equal(find(expanded, first).styles.aria_selected, true);
  s.resize(420);
  const returned = s.press("escape");
  assert.equal(view.ui.focused, first);
  assert.match(text(find(returned, first)), /bold-00/);
  await s.activate("clear");
  assert.equal(view.query.value(), "");
  assert.equal(app.calls.at(-1).q, "");
  assert.equal(view.ui.focused, "query");
});

test("a project belongs to one machine, even when the same path exists on two", async () => {
  const s = setup();
  s.app.machines.push(ready("studio"));
  s.app.spaces = [{ machine: null, folder: "/repo" }, { machine: "studio", folder: "/repo" }];
  await s.command("prompts");
  s.resize(420);
  await s.activate("filters");
  const picker = await s.activate("project");
  assert.match(text(picker), /This Mac.*\/repo.*studio.*\/repo/);
  const path = "/outside/the/current/page";
  s.view.path.set_value(path);
  s.view.path.changeEvent({}, s.cx);
  s.draw();
  s.press("down");
  s.press("down");
  s.press("enter");
  await tick();
  s.draw();
  assert.equal(s.view.model.scope.project, path);
  assert.equal(s.view.model.scope.machine, "studio");
  assert.deepEqual(s.app.calls.filter((c) => c.project === path).map((c) => c.on), ["studio"]);
  await s.activate("machine");
  await s.activate("choice-0");
  assert.equal(s.view.model.scope.project, "");
  s.press("escape");
  assert.equal(s.view.ui.focused, "filters");
});

test("going offline on page two keeps Back, drops totals and never selects a replacement", async () => {
  const late = Promise.withResolvers();
  const s = setup((input, on) => input.op === "read" ? late.promise : sample(input, on));
  const { app, view } = s;
  app.machines.push(ready("studio"));
  await s.command("sessions");
  await tick();
  s.resize(420);
  const second = await s.activate("next-page");
  const [remote] = find(second, "results").nodes;
  assert.equal(view.model.counts.sessions, 31);
  assert.equal(view.model.pageIndex, 1);
  await s.activate(remote.styles.id);
  assert.equal(view.model.selected.machine, "studio");
  app.machines[1].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Session unavailable.*studio/);
  assert.equal(view.model.counts.sessions, 30);
  assert.equal(view.ui.focused, "back");
  assert.ok(!find(offline, "reader"));
  assert.equal(view.detail.row, null, "disconnect cancels pending reader work before Back");
  await s.activate("back");
  assert.equal(view.model.selected, null);
  assert.equal(view.model.pageIndex, 0);
  assert.equal(view.ui.focused, "views");
  app.machines[1].layout = "ready";
  s.draw();
  late.resolve(sample({ op: "read", key: "k0" }));
  await tick();
  const connected = s.draw();
  assert.equal(view.model.counts.sessions, 31);
  assert.equal(view.model.selected, null);
  assert.equal(view.ui.focused, "views");
  assert.ok(!find(connected, "reader"));
});

test("the tab gives the size when zoom changes and again when there is room", async () => {
  const s = setup();
  await tick();
  await s.command("sessions");
  const row = find(s.draw(), "results").nodes[0].styles.id;
  await s.activate(row);
  for (const [zoom, width, height] of [[1, 1040, 760], [2, 584, 384], [1, 1040, 760]]) {
    const root = s.resize(width, height, zoom);
    assert.deepEqual([root.styles.w, root.styles.h], [undefined, undefined]);
    assert.ok(find(root, "back") && find(root, "reader"));
    assert.equal(s.view.model.selected.id, "id-0");
    assert.equal(s.view.ui.focused, "back");
    if (height < 400) {
      assert.ok(root.styles.overflow_y_scrollbar);
      s.tabTo("reader");
      assert.ok(root.styles.track_scroll?.index > 0, "focus reveals the body on short screens");
      s.tabTo("back");
      assert.equal(root.styles.track_scroll.index, 0);
    }
  }
});

test("All dates in an empty list also changes the reports", async () => {
  const calls = [], s = reports({ start: "prompts", helper: (args) => { calls.push(args); return usage()(args); } }, null, (input) => input.op === "refresh" ? { changed: false } : { rows: [], warnings: [], next: null, tools: {}, revision: "empty",
    counts: { sessions: 0, prompts: 0, projects: 0 }, coverage: { titleOnly: 0, unordered: 0, stale: 0, withoutReplies: 0 } });
  await tick();
  await s.activate("all-dates");
  await tick();
  assert.equal(s.view.usage.filter.days, 0);
  assert.equal(flag(calls.at(-1), "--from"), REPORT.first_day);
});

test("with all dates, a session that the index lacks does not page through all of it", async () => {
  const pages = [], { SessionLinks } = await import("../herdr-app/mods/prompt-insights/usage.js");
  const s = reports({}, null, indexed(REPORT.sessions[0], pages));
  await tick();
  const last = new Date(Date.now() - 9.5 * 86400_000).toISOString();
  await new SessionLinks().find([{ ...REPORT.sessions[0], last }], 0, () => true);
  assert.equal(pages[0].q, "after:12d");
  s.view.close?.();
});

test("no recent history, no saved history, no matches and unavailable totals are distinct", async () => {
  const s = setup((input) => {
    if (input.op === "refresh") return { changed: false };
    if (input.q === "upgrade") return { code: "upgrade", error: "old history" };
    return { rows: [], warnings: [], next: null, tools: {}, revision: "empty",
      counts: { sessions: 0, prompts: 0, projects: 0 }, coverage: { titleOnly: 0, unordered: 0, stale: 0, withoutReplies: 0 } };
  });
  assert.match(text(s.draw()), /Loading/);
  await tick();
  assert.match(text(s.draw()), /No recent history/);
  assert.match(text(await s.activate("all-dates")), /No saved history/);
  s.tabTo("query");
  for (const value of ["absent", "upgrade"]) {
    s.view.query.set_value(value);
    s.view.query.submitEvent({}, s.cx);
    await tick();
    const root = s.draw();
    if (value === "absent") assert.match(text(root), /No matches/);
    else {
      assert.match(text(root), /upgrade required/);
      assert.match(text(root), /— prompts/);
      assert.ok(find(root, "retry"));
    }
  }
});

test("history without a qualifying rule does not look like a failed search", async () => {
  const s = setup((input, on) => {
    const page = sample(input, on);
    return input.view === "recommendations" ? { ...page, rows: [], next: null, counts: { ...page.counts, patterns: 0 } } : page;
  });
  await s.command("recommendations");
  const shown = text(s.resize(1040));
  assert.match(shown, /No recommendations yet/);
  assert.doesNotMatch(shown, /No matches|Select an item/);
});

test("only controls stop the opening press", async () => {
  const s = setup();
  await tick();
  const root = s.resize(420);
  const filters = find(root, "filters");
  let stopped = false;
  filters.styles.on_mouse_down("left", { ...s.cx, stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(root.styles.on_mouse_down, undefined);
});

// Overview, Usage and Work show the numbers of workbench-insights.py. These are literal
// replies in the form of its docstring.
const numbers = (values) => ({ ...NONE, ...values });
const row = (name, values, previous = {}) => ({ name, ...numbers(values), previous: numbers(previous) });
const day = (i) => new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10);
const look = (tool, profile, id, title, reasons) => ({ tool, profile, id, title, project: "me/aspen", last: "2026-12-20T12:00:00.000Z", reasons });
const REPORT = {
  version: 1, refreshed: Math.floor(Date.now() / 1000) - 7200, unread: 0, first_day: "2026-09-01",
  period: { from: "2026-11-26", to: "2026-12-25", days: 30 }, previous: { from: "2026-10-27", to: "2026-11-25", days: 30 },
  filter: { project: null, tool: null }, projects: ["me/aspen", ".dotfiles"],
  folders: { "me/aspen": ["/src/me/aspen/main", "/src/me/aspen/fix"], ".dotfiles": ["/home/.dotfiles"] },
  total: numbers({ requests: 900, input: 100e6, cache_read: 910e6, cache_write: 90e6, output: 140e6, calls: 1000, failed: 40, sessions: 100, turns: 500,
    interruptions: 20, compactions: 50, corrections: 42, features: 31, fixed: 7 }),
  previous_total: numbers({ cache_read: 1000e6, output: 50e6 }),
  days: Array.from({ length: 30 }, (_, i) => ({ day: day(i), ...numbers({ output: i === 29 ? 0 : i * 1e6, sessions: 90 }) })),
  by: {
    tool: [row("claude", { output: 900e6, turns: 300, corrections: 42, calls: 600, failed: 30, features: 31, fixed: 7 }, { output: 700e6, turns: 100, corrections: 18 }),
      row("codex", { output: 340e6, turns: 200, calls: 400, failed: 10 }, { output: 350e6 })],
    project: [row("me/aspen", { output: 800e6, calls: 400, failed: 36, turns: 100, interruptions: 14, sessions: 20, compactions: 32, features: 12, fixed: 4 }, { output: 400e6 }),
      row(".dotfiles", { output: 440e6, calls: 600, failed: 4, turns: 400, interruptions: 6, sessions: 80, compactions: 18, features: 19, fixed: 3 }, { output: 650e6 })],
    model: [row("claude-opus-5-6", { output: 900e6, calls: 600, failed: 30, turns: 300, sessions: 60 }, { output: 850e6 }),
      row("gpt-6.3-astra", { output: 340e6, calls: 400, failed: 10, turns: 200, sessions: 40 }, { output: 200e6 })],
    effort: [row("xhigh", { output: 930e6 }), row("high", { output: 310e6 })],
    role: [row("subagent", { output: 793.6e6 }, { output: 525e6 }), row("you", { output: 446.4e6 }, { output: 525e6 })],
  },
  sessions: [
    look("claude", "claude-regular", "11111111-1111-4111-8111-111111111111", "Backtest keeps timing out", [{ kind: "failed", count: 22 }, { kind: "interruptions", count: 1 }]),
    look("codex", "codex", "22222222-2222-4222-8222-222222222222", null, [{ kind: "compactions", count: 5 }]),
    ...Array.from({ length: 5 }, (_, i) => look("codex", "codex", "33333333-3333-4333-8333-33333333333" + i, null, [{ kind: "corrections", count: 3 }])),
  ],
};
const usage = (patch = {}) => ([op]) => op === "refresh" ? { through: "2026-12-25", unread: 0 } : { ...REPORT, ...patch };
/** @param {object} [options] */
const reports = (options = {}, opening = null, read = sample) => setup(read, opening, options.machines, { helper: usage(), start: "overview", ...options });
const labels = (root) => tree(root).map((el) => el.styles?.accessibility_label).filter(Boolean);
const flag = (args, name) => args[args.indexOf(name) + 1];

test("a new hit opens in the tab that is already there, and Back returns to its search", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  await s.activate("tab-work");
  s.app.panes = [{ mod: "workbench-prompt-insights", tab: 7, pane: 9 }];
  openInsights({ hit: saved, caller: "popup", restore: { query: "bold" } });
  assert.deepEqual(s.app.actions.splice(0), [["tab.select", { id: 7 }], ["pane.focus", { pane: 9 }]]);
  s.draw();
  await tick();
  assert.equal(s.app.shared[OPEN], null);
  assert.ok(find(s.draw(), "reader"));
  s.press("escape");
  assert.equal(s.app.actions.length, 1);
  assert.deepEqual([s.app.actions[0].mod, s.app.actions[0].props], ["workbench-start", { step: "search", restore: { query: "bold" } }]);
  assert.ok(find(s.draw(), "tab-prompts"), "the tab stays open");
  for (let i = 0; i < 3; i++) s.press("escape");
  assert.equal(s.app.actions.length, 1, "the hit is not opened again");
});

test("the saved numbers show at once, and only an opening or Refresh starts a refresh", async () => {
  const slow = Promise.withResolvers();
  let refreshes = 0;
  const s = reports({ helper: (args) => args[0] === "refresh" ? (refreshes++, slow.promise) : REPORT });
  await tick();
  assert.match(text(s.resize(1040)), /1\.24B.*tokens in 30 days/);
  assert.match(text(find(s.draw(), "footer-status")), /Updating….*Claude and Codex on this Mac/);
  assert.equal(refreshes, 1);
  slow.resolve({ through: "2026-12-25", unread: 0 });
  await tick();
  assert.match(text(find(s.draw(), "footer-status")), /^Updated 2 h ago · Claude and Codex on this Mac$/);
  for (const place of ["usage", "work", "prompts", "overview"]) await s.activate("tab-" + place);
  await s.activate("days");
  await s.activate("choice-0");
  assert.equal(refreshes, 1);
  await s.activate("refresh");
  assert.equal(refreshes, 2);
  s.app.panes = [{ mod: "workbench-prompt-insights", tab: 7, pane: 9 }];
  openInsights();
  s.draw();
  await tick();
  assert.equal(refreshes, 3);
  assert.deepEqual([...new Set(s.app.helper.map(([op]) => op))], ["report", "refresh"]);
});

test("a failed refresh keeps the numbers and shows its reason", async () => {
  const s = reports({ helper: ([op]) => op === "refresh" ? { stderr: "The Workbench usage report is unavailable.\n" } : REPORT });
  await tick();
  const root = s.resize(1040);
  assert.match(text(root), /Could not update\. The Workbench usage report is unavailable\./);
  assert.match(text(root), /last update, 2 h ago.*1\.24B/);
  assert.ok(!s.view.ui.controls.get("refresh").disabled);
});

test("the first run, no use, an empty period, a failed read and a wrong version have their own text", async () => {
  const slow = Promise.withResolvers();
  const first = reports({ helper: (args) => args[0] === "refresh" ? slow.promise : noUsage(args) });
  assert.match(text(first.draw()), /Loading usage…/);
  await tick();
  assert.match(text(first.draw()), /for the first time….*half a minute/);
  for (const [helper, expected] of [
    [usage({ refreshed: 1, first_day: null, total: NONE }), /No usage yet/],
    [usage({ total: NONE }), /Nothing in this period/],
    [() => ({ stderr: "The saved totals are damaged." }), /Usage is unavailable.*The saved totals are damaged\./],
    [usage({ version: 2 }), /different versions\. Update both with the Workbench installer\./],
  ]) {
    const s = reports({ helper });
    await tick();
    for (const place of ["overview", "usage", "work"]) {
      await s.command(place);
      assert.match(text(s.draw()), expected);
      assert.doesNotMatch(text(s.draw()), /NaN|undefined|null|Infinity/);
    }
  }
});

test("period, project and tool stay the same in the four sections", async () => {
  const s = reports({}, null);
  await tick();
  s.resize(1040);
  await s.activate("project");
  assert.match(text(s.draw()), /All projects.*me\/aspen.*\.dotfiles/);
  await s.activate("choice-1");
  await s.activate("days");
  await s.activate("choice-0");
  await s.activate("tool");
  await s.activate("choice-1");
  assert.deepEqual(s.app.helper.at(-1), ["report", "--days", "7", "--tool", "claude", "--project=me/aspen"]);
  for (const place of ["overview", "usage", "work", "prompts"]) {
    const root = await s.activate("tab-" + place);
    assert.deepEqual(["days", "project", "tool"].map((id) => text(find(root, id)).trim()), ["Last 7 days", "me/aspen", "Claude Code"], place);
  }
  // The prompt index gets all folders of the project, and one for an older helper.
  const query = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([query.projects, query.project, query.tool, query.to - query.from],
    [["/src/me/aspen/main", "/src/me/aspen/fix"], "/src/me/aspen/main", "claude", 7 * 86400000]);
  assert.equal(query.on, null);
  await s.activate("project");
  await s.activate("choice-0");
  const all = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([all.projects, all.project], [undefined, ""]);
  assert.equal(s.view.model.scope.machine, "*", "the machine filter comes back");
  assert.ok(!s.app.helper.at(-1).some((arg) => arg.startsWith("--project")));
});

test("a project without a known folder shows a reason and no prompts of other projects", async () => {
  // The index gives nothing for a folder that it does not have.
  const s = reports({ helper: usage({ folders: undefined }) }, null, (input, on) => {
    const reply = sample(input, on);
    return input.project ? { ...reply, rows: [], next: null, counts: { prompts: 0, sessions: 0, projects: 0 }, tools: {} } : reply;
  });
  await tick();
  s.resize(1040);
  await s.activate("project");
  await s.activate("choice-2");
  const root = await s.activate("tab-prompts");
  assert.match(text(root), /No prompts to show.*The folder of \.dotfiles is not known/);
  const query = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([query.project, query.projects], [".dotfiles", undefined]);
  await s.activate("all-projects");
  assert.equal(s.view.model.scope.project, "");
});

test("a folder chosen in Prompts gives the usage of its project, or says why there is none", async () => {
  const s = reports({ machines: [ready(null), ready("studio")] });
  await tick();
  s.resize(1040);
  await s.activate("tab-prompts");
  const choose = async (path, choice) => {
    await s.activate("project");
    s.view.path.set_value(path);
    s.view.path.changeEvent({}, s.cx);
    s.draw();
    await s.activate("choice-" + choice);
    return s.activate("tab-usage");
  };
  assert.match(text(await choose("/src/me/aspen/fix", 1)), /on this Mac, all folders of me\/aspen/);
  assert.equal(s.app.helper.at(-1).at(-1), "--project=me/aspen");
  await s.activate("tab-prompts");
  assert.match(text(await choose("/elsewhere", 1)), /No usage is saved for this folder/);
  await s.activate("tab-prompts");
  await s.activate("machine");
  await s.activate("choice-0");
  assert.match(text(await choose("/src/me/aspen/fix", 2)), /This project is on studio\. Usage is saved for this Mac only/);
});

test("Grok and all dates give plain usage states and valid helper arguments", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  await s.activate("days");
  await s.activate("choice-3");
  const args = s.app.helper.at(-1);
  assert.equal(flag(args, "--from"), "2026-09-01");
  assert.equal(flag(args, "--to"), REPORT.period.to, "the last day of the helper, not of this Mac");
  assert.doesNotMatch(text(s.draw()), /days before/);
  const count = s.app.helper.length;
  await s.activate("tool");
  assert.match(text(await s.activate("choice-3")), /saved for Claude and Codex only/);
  assert.equal(s.app.helper.length, count);
});

test("Overview shows the total, its change, each day and the largest changes, with links", async () => {
  const s = reports();
  await tick();
  const root = s.resize(1040), chart = find(root, "daily");
  assert.match(text(root), /1\.24B.*tokens in 30 days.*18% more than the 30 days before/);
  assert.equal(chart.nodes.length, 30);
  assert.match(chart.styles.accessibility_label, /26 Nov, 0\. 27 Nov, 1M\..*24 Dec, 28M\. 25 Dec, 0/);
  assert.match(chart.nodes[28].styles.tooltip, /24 Dec\n28M tokens/);
  assert.match(text(root), /What changed.*\+100%.*me\/aspen used 400M more tokens.*−32%.*\.dotfiles used 210M fewer tokens.*\+70%.*gpt-6\.3-astra used 140M more/);
  assert.match(text(root), /64%.*of tokens come from subagents, before 50%/);
  assert.match(text(root), /9 in 100.*tool calls fail in me\/aspen\. Your average is 4/);
  assert.match(text(await s.activate("finding-4")), /Where agents get stuck/);
  const first = reports({ helper: usage({ previous_total: NONE }) });
  await tick();
  assert.match(text(first.resize(1040)), /No usage is saved for the 30 days before.*What stands out/);
  const late = reports({ helper: usage({ first_day: "2026-11-09" }) });
  await tick();
  assert.match(text(late.resize(1040)), /18% more than the 30 days before, which have data from 9 Nov only/);
});

test("limits are the saved ones, without a refresh, and only for windows that exist", async () => {
  const now = Date.now() / 1000;
  const line = (tool, id, pool, five, fiveReset, week, weekReset, saved, shares = "") =>
    [tool, id, pool, "/home/x", "ok", "private@example.com", "Max", five, fiveReset, week, weekReset, saved, "", shares].join("\t");
  const limits = [
    line("claude", "claude-default", "", 42, now + 2.25 * 3600, 71, now + 4 * 86400, now - 120, "claude-copy"),
    line("claude", "claude-copy", "", 42, now + 2.25 * 3600, 71, now + 4 * 86400, now - 120, "claude-default"),
    line("codex", "codex-regular", "", "", "", 8, now + 5 * 86400, now - 7200),
    line("agy", "agy-default", "Gemini", "", "", "", "", ""),
  ].join("\n");
  const s = reports({ limits });
  await tick();
  const root = s.resize(1040), shown = labels(root).filter((label) => label.includes("% used"));
  assert.deepEqual(s.app.shells, [["--list", "accounts"]]);
  assert.equal(shown.length, 3);
  assert.match(shown[0], /^Claude, 5 hours, 42% used, Room left\. Resets in 2h 1\dm$/);
  assert.match(shown[1], /^Claude, week, 71% used, Runs out in about \d+ h\. Resets \w{3} \d\d:\d\d$/);
  assert.match(shown[2], /^Codex regular, week, 8% used, Room left\. Resets .*\. Checked 2 h ago$/);
  assert.match(text(root), /Limits.*Checked 2 min ago.*Where even use would be now/);
  assert.doesNotMatch(text(root), /Antigravity|Grok|private@/);
  for (const [limits, expected] of [["", /No limits are saved/], [null, /Could not read the saved limits/]]) {
    const s = reports({ limits });
    await tick();
    assert.match(text(s.resize(1040)), expected);
  }
});

test("Usage groups by project, model, tool and day, and shows roles, efforts and the cache", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  let root = await s.activate("tab-usage");
  assert.match(text(root), /1\.24B tokens.*Claude and Codex on this Mac/);
  assert.ok(labels(root).includes("me/aspen, 800M tokens, 65%, change +100%"));
  assert.match(text(root), /You and subagents.*Subagents 64%.*You 36%.*Effort.*Extra high 75%.*High 25%/);
  assert.match(text(root), /83% of all input came from the cache/);
  assert.ok(labels(root).includes("Effort. Extra high 75%, High 25%"));
  root = await s.activate("by-model");
  assert.ok(labels(root).includes("gpt-6.3-astra, 340M tokens, 27%, change +70%"));
  root = await s.activate("by-tool");
  assert.ok(labels(root).includes("Codex, 340M tokens, 27%, change −3%"));
  root = await s.activate("by-day");
  assert.match(text(root), /24 Dec.*28M/);
  assert.ok(!labels(root).some((label) => label.startsWith("26 Nov,")));
  root = await s.activate("more-by-day");
  assert.ok(labels(root).includes("26 Nov, 0 tokens, 0%"), "every day has a text row");
});

test("Work gives rates by project and model, and names the tools that each part covers", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  Object.assign(s.app, { colors: { blocked: "#blocked" } });
  let root = await s.activate("tab-work");
  assert.ok(labels(root).includes("me/aspen, 9 in 100 tool calls failed, high, 14 in 100 turns interrupted, high, 1.6 compactions a session, high"));
  assert.ok(labels(root).includes(".dotfiles, 0.7 in 100 tool calls failed, 1.5 in 100 turns interrupted, 0.2 compactions a session"));
  assert.match(text(root), /Claude and Codex only\..*Work that did not hold.*Claude only/);
  assert.match(text(root), /Claude only\s+14 in 100\s+prompts correct the last answer\. It was 18 in the 30 days before/, "only turns to Claude count");
  assert.match(text(root), /7 of 31.*features needed a fix within 48 hours.*me\/aspen.*4 of 12.*\.dotfiles.*3 of 19/);
  root = await s.activate("work-model");
  assert.ok(labels(root).includes("claude-opus-5-6, 5 in 100 tool calls failed, 0 in 100 turns interrupted, 0 compactions a session"));
  const codex = reports({ helper: usage({ by: { ...REPORT.by, tool: REPORT.by.tool.slice(1) } }) });
  await tick();
  await codex.command("work");
  assert.match(text(codex.draw()), /No Claude work with these filters/);
});

function indexed(wanted, pages = []) {
  return (input, on) => {
    if (input.op !== "query") return input.op === "read" ? { ...sample({ ...input, at: input.offset ?? 0 }, on), key: input.key } : sample(input, on);
    pages.push(input);
    // The match is on the second page, between sessions with the same ID in another profile.
    const base = { cwd: "/repo", name: "From the index", time: 5, sessionRevision: "rev", role: "name", excerpt: "" };
    const { tool, profile, id } = wanted;
    const other = { ...base, key: tool + "-other:" + id, tool, profile: tool + "-other", id };
    return input.offset ? { rows: [{ ...base, key: profile + ":" + id, tool, profile, id }, other], more: false, revision: "q", counts: {} }
      : { rows: [other], more: true, revision: "q", counts: {} };
  };
}

test("a session worth a look opens by its exact ID, and Back returns to it", async () => {
  const pages = [];
  const s = reports({}, null, indexed(REPORT.sessions[0], pages));
  await tick();
  s.resize(1040);
  assert.equal(pages.length, 0, "only Work looks in the index");
  const root = await s.activate("tab-work"), id = "look-claude-regular:" + REPORT.sessions[0].id;
  assert.deepEqual(pages.map(({ q, offset }) => [q, offset]), [["after:32d", 0], ["after:32d", 1]]);
  assert.match(text(find(root, id)), /Backtest keeps timing out.*22 failed calls, 1 interruption.*me\/aspen · Claude · 20 Dec/);
  assert.deepEqual([...s.view.ui.controls.keys()].filter((key) => key.startsWith("look-")), [id]);
  assert.match(text(root), /Codex session 2222222.*5 compactions.*Not in the search index/);
  assert.equal(text(root).match(/Codex session/g).length, 4, "a short list");
  assert.equal(text(await s.activate("more-sessions")).match(/Codex session/g).length, 6);
  const open = await s.activate(id);
  assert.ok(find(open, "reader"));
  const read = s.app.calls.filter((c) => c.op === "read").at(-1);
  assert.deepEqual([read.key, read.sessionRevision, read.on], ["claude-regular:" + REPORT.sessions[0].id, "rev", null]);
  s.press("escape");
  await tick();
  assert.ok(find(s.draw(), "more-sessions"));
  assert.equal(s.view.ui.focused, id);
  assert.deepEqual(s.app.actions, []);
  const failed = reports({}, null, (input, on) => input.op === "query" ? { error: "gone" } : sample(input, on));
  await tick();
  await failed.command("work");
  assert.match(text(failed.draw()), /search index is unavailable/);
});

test("every section fits its tab at any width and zoom, and the keyboard reaches each control", async () => {
  const s = reports({}, null, indexed(REPORT.sessions[0]));
  await tick();
  for (const [width, zoom] of [[200, 2], [320, 1], [400, 1], [400, 2], [592, 2], [900, 1], [960, 1], [1186, 1]]) {
    for (const place of ["overview", "usage", "work", "prompts"]) {
      await s.command(place);
      const root = s.resize(width, 640, zoom);
      s.press("tab"); // the focus ring shows from the first key
      assert.equal(root.styles.size_full, true);
      assert.ok(!tree(root).some((el) => el.styles?.overflow_x_scroll || Number(el.styles?.w) > width), place + " at " + width);
      assert.ok(!tree(root).some((el) => Number(el.styles?.line_height) > 3), "a number is a factor of the text size");
      if (place !== "prompts") {
        const area = find(root, "report");
        assert.equal(area.styles.overflow_y_scrollbar, true);
        assert.equal(!!find(root, "report-side"), width >= 900);
        // One Tab stop for each control. Each one in a scroll area reveals its block.
        for (const [id, control] of [...s.view.ui.controls]) if (!control.disabled) s.tabTo(id);
        for (const [id, control] of [...s.view.ui.controls]) {
          if (find(area, id)) assert.ok(control.reveal, id);
        }
      }
      assert.ok(find(root, width < 360 ? "places" : "tab-" + place));
    }
  }
  s.resize(320);
  s.press("tab");
  await s.activate("places");
  assert.match(text(await s.activate("choice-1")), /1\.24B tokens/);
});

test("the reports use theme colors only", async () => {
  const colors = Object.fromEntries(["foreground", "muted", "border", "raised", "selected", "accent", "blocked", "background", "input", "hover"].map((name) => [name, "theme-" + name]));
  const s = reports({}, null, indexed(REPORT.sessions[0]));
  Object.assign(s.app, { colors });
  await tick();
  for (const place of ["overview", "usage", "work", "prompts"]) {
    await s.command(place);
    for (const el of tree(s.resize(1040))) for (const name of ["bg", "text_color", "border_color"]) {
      const color = el.styles?.[name];
      assert.ok(color === undefined || color === "#00000000" || Object.values(colors).includes(color), name + " " + color);
    }
  }
});
