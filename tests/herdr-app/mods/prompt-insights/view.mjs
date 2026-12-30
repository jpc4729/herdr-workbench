#!/usr/bin/env node
// The history of Insights: its lists, search, filters, and what opens from them.
import assert from "node:assert/strict";
import test from "node:test";
import { all, find, text } from "../../support/herdr.mjs";
import { ready, sample, setup, tick } from "../../support/insights.mjs";

const LISTS = ["prompts", "sessions", "patterns", "recommendations"];
const WIDTHS = [420, 719, 780, 959, 960, 1040];
/** Choose a list with its tab. */
const list = (s, name) => (s.draw(), s.click(`views-${LISTS.indexOf(name)}`));
const rows = (root) => find(root, "results").kids;
/** Type in the search field, and wait until it runs. */
async function type(s, value) {
  s.view.history.query.type(value, s.cx);
  s.app.timer();
  await tick();
  return s.draw();
}
const NOTHING = { rows: [], warnings: [], next: null, tools: {}, revision: "empty",
  counts: { sessions: 0, prompts: 0, projects: 0 }, coverage: { titleOnly: 0, unordered: 0, stale: 0, withoutReplies: 0 } };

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

test("the history opens Patterns and Recommendations with keyboard access to long evidence at every width", async () => {
  const s = setup(history());
  await tick();
  for (const width of WIDTHS) {
    for (const view of ["patterns", "recommendations"]) {
      s.resize(width, width === 1040 ? 720 : 640, 2);
      const found = await list(s, view), first = rows(found)[0].$id;
      assert.match(text(found), /9 occurrences.*7 sessions.*3 independent/);
      assert.match(text(found), /English/);
      const detail = await s.activate(first);
      assert.equal(s.view.ui.focused, "back");
      assert.equal(!!find(detail, "results"), width >= 960);
      if (width >= 960) assert.equal(find(detail, first).$aria_selected, true);
      const evidence = find(detail, "examples");
      assert.equal(evidence.$overflow_y_scrollbar, true);
      assert.match(text(evidence), /NO bold text/);
      const tip = evidence.kids[0].$tooltip;
      assert.ok(tip.includes("/" + "project".repeat(100)) && tip.includes("Turn 1") && tip.includes("session-0"));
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
  const found = await list(s, "patterns");
  assert.ok(!s.app.calls.some((c) => c.view === "examples"));
  let root = await s.activate(rows(found)[0].$id);
  for (let page = 0; page < 3; page++) {
    const examples = find(root, "examples");
    for (const [i, row] of examples.kids.entries()) {
      const at = 4 * page + i, id = row.$id;
      const detail = await s.activate(id);
      assert.ok(find(detail, "reader") && find(detail, "context"));
      assert.equal(s.view.ui.controls.get("reader").input.selected_range().start, 16);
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
      assert.equal(find(returned, "examples").$track_scroll, examples.$track_scroll);
      assert.equal(s.view.model.examplePage, page);
      s.resize(420);
    }
    if (page < 2) root = await s.activate("next-examples");
  }
  await s.activate("prev-examples");
  assert.equal(s.view.model.examplePage, 1);
  assert.equal(s.app.calls.filter((c) => c.op === "read").length, 9);
});

test("each list searches after a pause in typing, and conflicting guidance keeps links without a rule", async () => {
  const s = setup(history());
  await tick();
  s.resize(420);
  for (const name of LISTS) {
    await list(s, name);
    assert.equal(s.view.history.query.options.placeholder, "Search " + name);
    const field = s.view.history.query, calls = s.app.calls.length;
    for (const q of ["no", "no bold", "no bold text"]) field.type(q, s.cx);
    await tick();
    assert.equal(s.app.calls.length, calls, "nothing before the pause");
    s.app.timer();
    await tick();
    assert.equal(s.app.calls.length, calls + 1);
    assert.deepEqual([s.app.calls.at(-1).view, s.app.calls.at(-1).q], [name, "no bold text"]);
    s.draw();
    await s.click("query-clear");
    assert.equal(s.app.calls.at(-1).q, "");
  }
  const root = await list(s, "patterns");
  s.tabTo(rows(root)[0].$id);
  s.press("down");
  const conflict = await s.activate(s.view.ui.focused);
  assert.match(text(conflict), /Conflicting instructions/);
  assert.ok(find(conflict, "examples"));
  for (const id of ["show-recommendation", "copy-rule", "useful", "dismiss", "restore"]) assert.ok(!find(conflict, id));
});

test("a search goes on in the next list, and its result cannot open before it is there", async () => {
  const s = setup(history());
  await tick();
  s.resize(1040);
  const before = rows(s.draw())[0].$id;
  s.view.history.query.type("bold", s.cx);
  s.draw();
  await s.click(before);
  assert.equal(s.view.model.selected, null, "a row of the old search");
  await list(s, "sessions");
  assert.equal(s.view.history.query.value(), "bold");
  assert.deepEqual([s.app.calls.at(-1).view, s.app.calls.at(-1).q], ["sessions", "bold"]);
});

test("rules support clipboard-only copy and source feedback, and offline evidence disables every action", async () => {
  const s = setup(history()), writes = [];
  s.cx.write_to_clipboard = (value) => writes.push(value);
  await tick();
  s.resize(420);
  await s.activate(rows(await list(s, "recommendations"))[0].$id);
  const calls = s.app.calls.length;
  assert.match(text(await s.activate("copy-rule")), /Rule copied/);
  assert.deepEqual(writes, [rule]);
  assert.equal(s.app.calls.length, calls);
  assert.ok(find(await s.activate("useful"), "useful").$disabled);
  const dismissed = await s.activate("dismiss");
  assert.ok(find(dismissed, "restore") && !find(dismissed, "copy-rule"));
  assert.ok(find(await s.activate("restore"), "copy-rule"));
  assert.deepEqual(s.app.calls.filter((c) => c.op === "insight-feedback").map((c) => c.feedback),
    ["useful", "dismissed", ""]);
  const old = s.view.ui.controls.get("copy-rule");
  s.app.machines[0].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Cannot show this pattern.*This Mac is offline/);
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
  await s.activate(rows(await list(s, "recommendations"))[0].$id);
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
  const detail = await s.activate(rows(await list(s, "recommendations"))[0].$id);
  assert.ok(find(await s.activate(find(detail, "examples").kids[0].$id), "reader"));
  deleted = true;
  const changed = await s.activate("refresh");
  assert.match(text(changed), /evidence changed/i);
  for (const id of ["reader", "copy-prompt", "copy-rule", "useful", "dismiss"]) assert.ok(!find(changed, id));
  assert.equal(s.view.history.detail.row, null);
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
    for (const id of ["reader", "copy-prompt", "results"]) assert.ok(!find(root, id), id);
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
  assert.equal(view.ui.controls.get("reader").input.selected_range().start, 500);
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
    assert.match(text(root), /No date, so it is outside the period/);
    assert.match(text(root), title ? /Only the title was saved/ : /Message 3 of 3.*Assistant/);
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

test("assistant-only history stays readable and says that it has no prompt of the user", async () => {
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
  assert.ok(find(root, "reader") && !find(root, "copy-prompt"));
  assert.match(text(root), /No prompt of yours was saved/);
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
    assert.match(text(root), /Cannot open this result.*Back to the search/);
    await s.activate("search-again");
    assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
  }
});

test("an offline search hit cannot reveal an unverified title", async () => {
  const hit = { ...saved, machine: "offline", key: JSON.stringify(["offline", saved.sourceKey]) };
  const s = setup(sample, { hit, caller: "sidebar", restore: {} });
  await tick();
  const root = s.resize(420);
  assert.match(text(root), /Cannot show this session.*offline is offline/);
  assert.doesNotMatch(text(root), /Saved session/);
  assert.ok(!s.app.calls.some((c) => c.op === "read"));
  s.press("escape");
  assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"]);
});

test("the sections, lists and rows have one Tab stop each, at every width and zoom", async () => {
  const s = setup(), { view, app } = s;
  await tick();
  s.resize(1040);
  const key = (id, name) => { find(s.draw(), id + "-list").$on_key_down({ key: name, keystroke: name }, s.cx); return tick(); };
  for (const width of WIDTHS) {
    const root = s.resize(width, width === 1040 ? 720 : 640, 2);
    assert.equal(!!find(root, "places-list"), width >= 480, "a menu in a very narrow tab");
    assert.equal(text(root).includes("Prompts by tool"), width >= 960);
    s.tabTo("views");
    await key("views", "right");
    assert.equal(view.model.view, "sessions");
    assert.equal(app.keyboard, view.ui.lists.views, "the tabs keep the keyboard");
    await key("views", "left");
    const ids = rows(s.draw()).map((row) => row.$id);
    s.tabTo(ids[0]);
    s.press("down");
    assert.equal(view.ui.focused, ids[1]);
    s.press("tab");
    assert.ok(!ids.includes(view.ui.focused), "arrow keys within the list");
    s.press("escape");
    await tick();
  }
});

test("the keyboard stays on the sections when they turn into a menu, and never comes from another pane", async () => {
  const s = setup(), { view, app } = s;
  await tick();
  s.resize(1040);
  s.tabTo("places");
  assert.equal(app.keyboard, view.ui.lists.places);
  s.resize(400);
  assert.equal(app.keyboard, view.ui.handle);
  await s.pick("places", "Usage");
  assert.equal(view.place, "usage");
  app.keyboard = null;
  s.resize(1040);
  assert.equal(app.keyboard, null);
});

test("a menu closes on Escape, Tab and a press outside, a letter goes to an item, and the button keeps the focus", async () => {
  const s = setup(), { view } = s;
  await tick();
  s.resize(1040);
  const menu = () => find(s.draw(), "popup-menu"), keys = (key) => find(s.draw(), "dropdown").$on_key_down({ key, key_char: key, modifiers: {} }, s.cx);
  for (const close of [() => menu().$on_key_down({ key: "escape", modifiers: {} }, s.cx), () => keys("tab"), () => find(s.draw(), "dropdown").$on_mouse_down_out({}, s.cx)]) {
    await s.activate("tool");
    assert.ok(menu());
    close();
    assert.ok(!menu());
    assert.equal(view.ui.focused, "tool");
    view.picker.left.at = 0;
  }
  await s.activate("tool");
  keys("g");
  menu().$on_key_down({ key: "enter", modifiers: {} }, s.cx);
  assert.equal(view.model.scope.tool, "grok");
  // The press on its button first closes the menu, and then ends as a click.
  await s.activate("tool");
  find(s.draw(), "dropdown").$on_mouse_down_out({}, s.cx);
  s.draw();
  await s.click("tool");
  assert.ok(!menu());
});

test("the one filter button of a narrow tab names the period and counts the others, also beside a prompt", async () => {
  const s = setup();
  await tick();
  s.resize(420);
  assert.equal(text(find(s.draw(), "filters")), "30 days");
  await s.pick("filters", "Codex");
  await s.pick("filters", "All dates");
  assert.equal(text(find(s.draw(), "filters")), "All dates, 1 more");
  await s.activate(rows(s.draw())[0].$id);
  assert.ok(find(s.draw(), "reader") && find(s.draw(), "filters"));
});

test("a click hides the focus ring and the next key shows it on the same control", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  const [{ $id: id }] = rows(s.draw());
  s.tabTo(id);
  const ring = () => find(s.draw(), id).$border_color;
  let redraws = 0;
  s.cx.notify = () => redraws++;
  find(s.draw(), id).$on_mouse_down.left({}, s.cx);
  assert.equal(redraws, 1);
  assert.equal(ring(), "#00000000");
  s.press("shift");
  assert.equal(redraws, 2);
  assert.equal(ring(), "#d2fcff");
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
  assert.ok(text(rows(await type(s, "bold"))[0]).includes("bold"));
});

test("search keeps suffixes visible and the IDs in the tooltip, and Escape empties the field", async () => {
  const s = setup(), { app, view } = s;
  await s.command("prompts");
  s.resize(420);
  s.tabTo("query");
  assert.equal(app.keyboard, view.history.query);
  const phrase = "overuse of bold fonts in the release summary";
  let root = await type(s, phrase);
  s.press("left");
  assert.equal(view.ui.focused, "query");
  assert.equal(app.calls.at(-1).q, phrase);
  const [row, next] = rows(root), first = row.$id;
  assert.match(text(row), /…x+bold-00y+….*repo · Session 0/);
  assert.doesNotMatch(text(row), /Unrated|Turn|id-0|This Mac/);
  assert.match(row.$tooltip, /Turn 1 · Codex · This Mac.*id-0/s);
  assert.match(text(next), /bold-01/);
  assert.ok(find(await s.activate(first), "reader"));
  assert.equal(view.ui.focused, "back");
  assert.equal(view.model.selected.id, "id-0");
  assert.equal(find(s.resize(1040, 720), first).$aria_selected, true);
  s.resize(420);
  root = s.press("escape");
  assert.equal(view.ui.focused, first);
  s.tabTo("query");
  s.press("escape");
  await tick();
  assert.equal(view.history.query.value(), "");
  assert.equal(app.calls.at(-1).q, "");
  assert.equal(view.ui.focused, "query");
  assert.ok(!find(s.draw(), "query-clear"), "nothing to clear");
});

test("a project belongs to one machine, even when the same path exists on two", async () => {
  const s = setup(), { model, picker } = s.view;
  s.app.machines.push(ready("studio"));
  s.app.spaces = [{ machine: null, folder: "/repo" }, { machine: "studio", folder: "/repo" }];
  await s.command("prompts");
  s.resize(420);
  const root = await s.activate("filters");
  assert.equal(s.app.keyboard, picker.input);
  assert.match(text(find(root, "popup-menu")), /Period.*Tool.*Machine.*Project.*repo · This Mac.*repo · studio/);
  const path = "/outside/the/current/page";
  picker.input.type(path, s.cx);
  assert.doesNotMatch(text(find(s.draw(), "popup-menu")), /Period|All projects/);
  find(s.draw(), "dropdown").$on_key_down({ key: "down", modifiers: {} }, s.cx);
  s.draw();
  picker.input.emit("submit", s.cx);
  await tick();
  s.draw();
  assert.deepEqual([model.scope.project, model.scope.machine], [path, "studio"]);
  assert.deepEqual(s.app.calls.filter((c) => c.project === path).map((c) => c.on), ["studio"]);
  await s.pick("filters", "All projects");
  assert.deepEqual([model.scope.project, model.scope.machine], ["", "*"], "the machine from before");
  await s.activate("filters");
  picker.input.type("nowhere", s.cx);
  assert.match(text(s.draw()), /Nothing here has “nowhere”\./);
  find(s.draw(), "dropdown").$on_key_down({ key: "escape", modifiers: {} }, s.cx);
  assert.ok(!find(s.draw(), "dropdown"));
  assert.equal(s.view.ui.focused, "filters");
});

test("Enter chooses from the text in the field, also before the list with it is drawn", async () => {
  const s = setup(), { model, picker } = s.view;
  await s.command("prompts");
  s.resize(1040);
  await s.activate("project");
  picker.input.type("/one", s.cx);
  s.draw();
  picker.input.type("/two", s.cx);
  picker.input.emit("submit", s.cx);
  assert.equal(model.scope.project, "/two");
  assert.ok(!find(s.draw(), "machine"), "this Mac is the only one");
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
  const [remote] = find(second, "results").kids;
  assert.equal(view.model.counts.sessions, 31);
  assert.equal(view.model.pageIndex, 1);
  await s.activate(remote.$id);
  assert.equal(view.model.selected.machine, "studio");
  app.machines[1].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Cannot show this session.*studio is offline/);
  assert.equal(view.model.counts.sessions, 30);
  assert.equal(view.ui.focused, "back");
  assert.ok(!find(offline, "reader"));
  assert.equal(view.history.detail.row, null, "disconnect cancels pending reader work before Back");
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
  const row = find(s.draw(), "results").kids[0].$id;
  await s.activate(row);
  for (const [zoom, width, height] of [[1, 1040, 760], [2, 584, 384], [1, 1040, 760]]) {
    const root = s.resize(width, height, zoom);
    assert.deepEqual([root.$w, root.$h], [undefined, undefined]);
    assert.ok(find(root, "back") && find(root, "reader"));
    assert.equal(s.view.model.selected.id, "id-0");
    assert.equal(s.view.ui.focused, "back");
    if (height < 400) {
      assert.ok(root.$overflow_y_scrollbar);
      s.tabTo("reader");
      assert.ok(root.$track_scroll?.at > 0, "focus reveals the body on short screens");
      s.tabTo("back");
      assert.equal(root.$track_scroll.at, 0);
    }
  }
});

test("an empty list says why, and has the one action that changes it", async () => {
  const loading = Promise.withResolvers();
  const s = setup((input) => input.op === "refresh" ? { changed: false } : input.q === "upgrade" ? { code: "upgrade", error: "old history" } : loading.promise);
  await tick();
  s.resize(1040);
  assert.match(text(s.draw()), /Loading prompts…/);
  assert.doesNotMatch(text(s.draw()), /Select a prompt|↑↓|Prompts by tool/);
  loading.resolve(NOTHING);
  await tick();
  assert.match(text(s.draw()), /No prompts in the last 30 days/);
  assert.doesNotMatch(text(s.draw()), /Select a prompt|↑↓/);
  assert.match(text(await s.activate("all-dates")), /No prompts yet/);
  assert.equal(s.view.usage.filter.days, 0, "the reports change too");
  assert.match(text(await type(s, "absent")), /Nothing here has “absent”\./);
  await s.activate("clear-search");
  assert.equal(s.app.calls.at(-1).q, "");
  await s.pick("tool", "Codex");
  assert.match(text(s.draw()), /No prompts with these filters/);
  await s.activate("clear-filters");
  assert.equal(s.view.model.scope.tool, "");
  const root = await type(s, "upgrade");
  assert.match(text(root), /Cannot read the history/);
  assert.ok(find(root, "empty-retry") && !find(root, "retry"), "it says so once");
});

test("the foot counts incomplete sessions and explains them, and only a problem gets a row", async () => {
  const coverage = { titleOnly: 2, unordered: 3, stale: 0, withoutReplies: 5 };
  let failed = false;
  const s = setup((input, on) => input.op === "refresh" && failed ? { error: "x", code: "x" } : { ...sample(input, on), coverage });
  await tick();
  const root = s.resize(420);
  assert.ok(!find(root, "problems"));
  assert.equal(text(find(root, "incomplete")), "Up to 10 sessions are incomplete");
  const page = await s.activate("incomplete");
  assert.match(text(page), /What is missing.*3 sessions with an uncertain order.*5 sessions without replies.*2 sessions with only a title/);
  s.press("escape");
  assert.equal(s.view.ui.focused, "incomplete");
  failed = true;
  assert.ok(find(await s.activate("refresh"), "problems"));
  await s.activate("missing");
  s.press("escape");
  assert.equal(s.view.ui.focused, "missing");
});

test("only controls stop the opening press", async () => {
  const s = setup();
  await tick();
  const root = s.resize(420);
  const filters = find(root, "filters");
  let stopped = false;
  filters.$on_mouse_down.left({}, { ...s.cx, stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(root.$on_mouse_down, undefined);
});
