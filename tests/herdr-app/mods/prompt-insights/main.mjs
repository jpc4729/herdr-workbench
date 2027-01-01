#!/usr/bin/env node
// The history of Insights: its lists, search, filters, and what opens from them.
import assert from "node:assert/strict";
import test from "node:test";
import { all, find, text, untilDraw } from "../../support/herdr.mjs";
import { OPEN, ready, sample, savedHit, setup, tick } from "./support/host.mjs";

const LISTS = ["prompts", "sessions"];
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

test("each list searches after a pause in typing", async () => {
  const s = setup();
  await tick();
  s.resize(420);
  for (const name of LISTS) {
    await list(s, name);
    assert.equal(s.view.history.query.options.placeholder, "Search " + name);
    const field = s.view.history.query, calls = s.app.calls.length;
    field.type("no", s.cx);
    const { timer } = s.app;
    for (const q of ["no bold", "no bold text"]) field.type(q, s.cx);
    timer();
    await tick();
    assert.equal(s.app.calls.length, calls, "nothing before the pause after the last key");
    s.app.timer();
    await tick();
    assert.equal(s.app.calls.length, calls + 1);
    assert.deepEqual([s.app.calls.at(-1).view, s.app.calls.at(-1).q], [name, "no bold text"]);
    s.draw();
    await s.click("query-clear");
    assert.deepEqual([s.app.calls.at(-1).q, s.app.keyboard], ["", field]);
    field.type("bold", s.cx);
    field.emit("submit", s.cx);
    await tick();
    assert.equal(s.app.calls.at(-1).q, "bold", "Enter does not wait");
    s.draw();
    await s.click("query-clear");
  }
});

test("a search goes on in the next list, and its result cannot open before it is there", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  const before = rows(s.draw())[0].$id;
  s.view.history.query.type("bold", s.cx);
  s.draw();
  await s.click(before);
  assert.equal(s.view.pages.selected, null, "a row of the old search");
  await list(s, "sessions");
  assert.equal(s.view.history.query.value(), "bold");
  assert.deepEqual([s.app.calls.at(-1).view, s.app.calls.at(-1).q], ["sessions", "bold"]);
});

const saved = savedHit();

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
    s.tabTo("refresh");
    assert.equal(find(s.press("enter"), "back").$border_color, "#d2fcff", "the keyboard goes on to Back while Refresh is busy");
    await tick();
    const root = s.draw();
    assert.ok(s.app.calls.slice(start).some((c) => c.op === "refresh"), "Refresh must rescan history even after a page failure");
    for (const id of ["reader", "copy-prompt", "results", "refresh"]) assert.ok(!find(root, id), id);
    assert.ok(find(root, "search-again"));
  }
});

test("a saved prompt outside the date range keeps the filters and returns to the popup by keyboard", async () => {
  const hit = { ...saved, terminal: "t1", savedTime: Date.now() - 31 * 86400000 };
  const restore = { query: "bold", scroll: 19 };
  const s = setup(sample, { hit, caller: "popup", restore });
  await tick();
  const root = s.resize(420), { view, app } = s;
  assert.equal(view.pages.view, "prompts");
  assert.deepEqual(view.pages.scope, { days: 30, tool: "", machine: "*", folders: [], q: "" });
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
    assert.equal(s.view.pages.view, "sessions");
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
  for (const patch of [{}, { sourceKey: "live:t1", sessionRevision: undefined }]) {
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
    assert.ok(find(s.draw(), "results"), "the tab shows its list below the search");
  }
});

test("while Herdr checks the mod, it draws each part and starts nothing", async () => {
  const { app, draw } = setup(sample, null, undefined, { start: "overview", checking: true });
  assert.match(text(draw()), /Loading usage…/);
  await tick();
  assert.deepEqual([app.calls, app.helper, app.shells, app.keyboard], [[], [], [], null]);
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
    assert.equal(view.pages.view, "sessions");
    assert.equal(app.keyboard, view.ui.lists.views, "the tabs keep the keyboard");
    await key("views", "left");
    const ids = rows(s.draw()).map((row) => row.$id);
    s.tabTo(ids[0]);
    assert.equal(rows(s.draw()).findIndex((row) => row.$aria_active_descendant), 0);
    s.press("down");
    assert.deepEqual([view.ui.focused, view.history.scroll.at], [ids[1], 1]);
    s.press("up");
    s.press("up");
    assert.equal(view.ui.focused, ids.at(-1), "from the first row to the last");
    s.press("down");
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
  const menu = await s.activate("places"), item = (label) => all(menu).find((el) => el.$accessibility_label === label);
  assert.ok(item("History, chosen"));
  await s.click(item("Usage").$id);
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
  assert.equal(view.pages.scope.tool, "grok");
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
  const prompt = await s.activate(rows(s.draw())[0].$id);
  assert.ok(find(prompt, "reader") && find(prompt, "filters") && !find(prompt, "query"));
});

test("a click hides the focus ring and the next key shows it on the same control", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  const [{ $id: id }] = rows(s.draw());
  s.tabTo(id);
  const ring = () => find(s.draw(), id).$border_color;
  let redraws = 0;
  const { notify } = s.cx;
  s.cx.notify = () => { redraws++; notify(); };
  find(s.draw(), id).$on_mouse_down.left({}, s.cx);
  assert.equal(redraws, 1);
  assert.equal(ring(), "#00000000");
  s.press("shift");
  s.press("shift");
  assert.equal(redraws, 2, "the second key changes nothing");
  assert.equal(ring(), "#d2fcff");
  const page = s.draw().kids.at(-2);
  page.$on_mouse_down.left({}, s.cx);
  assert.deepEqual([ring(), s.view.ui.focused], ["#00000000", id], "also beside the controls");
  find(s.draw(), "query").$on_mouse_down.left({}, s.cx);
  assert.equal(s.app.keyboard, s.view.history.query, "the frame of a field is a part of it");
});

test("a click in the search moves the path of the keyboard there, and its frame shows as long as it has the keyboard", async () => {
  const s = setup(), frame = () => find(s.draw(), "query").$border_color;
  await tick();
  s.resize(1040);
  s.tabTo("places");
  assert.notEqual(frame(), "#d2fcff");
  s.view.history.query.focus();
  assert.equal(frame(), "#d2fcff");
  assert.equal(s.view.ui.focused, "query");
  s.app.keyboard.blur(); // a click in a terminal
  assert.notEqual(frame(), "#d2fcff");
  s.press("tab");
  assert.equal(s.view.ui.focused, rows(s.draw())[0].$id);
});

test("a refresh shows by itself that it checks the open message, and why it failed", async () => {
  const stages = { main: Promise.withResolvers(), exports: Promise.withResolvers() }, later = Promise.withResolvers();
  let fresh = false;
  const s = setup(async (input, machine) => {
    if (input.op === "refresh") return stages[input.stage].promise;
    if (fresh) await later.promise;
    return sample(input, machine);
  });
  await tick();
  s.resize(1040);
  await s.activate(rows(s.draw())[0].$id);
  fresh = true;
  stages.main.resolve({ changed: true, more: true });
  await untilDraw(s.view);
  assert.match(text(s.draw()), /Checking the saved message….*Updating…/);
  later.resolve();
  await tick();
  assert.ok(find(s.draw(), "reader"));
  stages.exports.resolve({ error: "The index is locked." });
  await untilDraw(s.view);
  assert.match(text(s.draw()), /Cannot refresh the history, so it may be out of date/);
  assert.doesNotMatch(text(s.draw()), /Updating…/);
});

test("an original leading ellipsis never hides the actual match", async () => {
  const s = setup((q, on) => {
    const page = sample(q, on);
    if (q.view === "prompts") page.rows.forEach((row, i) => Object.assign(row, { byte: 4 }, i ? { excerptAt: 15, excerpt: "A short text is bold" } : { excerptAt: 2, excerpt: "… bold " + "x".repeat(200) }));
    return page;
  });
  await s.command("prompts");
  s.resize(420);
  const [long, short] = rows(await type(s, "bold")).map(text);
  assert.ok(long.includes("bold"));
  assert.match(short, /^A short text is bold/);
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
  assert.match(row.$tooltip, /^Session 0\n…x+bold-00y+…\nTurn 1 · Codex · This Mac.*id-0/s);
  assert.match(text(next), /bold-01/);
  assert.ok(find(await s.activate(first), "reader"));
  assert.equal(view.ui.focused, "back");
  assert.equal(view.pages.selected.id, "id-0");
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
  const s = setup(), { pages, picker } = s.view;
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
  assert.deepEqual([pages.scope.folders, pages.scope.machine], [[path], "studio"]);
  assert.deepEqual(s.app.calls.filter((c) => c.projects?.[0] === path).map((c) => c.on), ["studio"]);
  await s.pick("filters", "All projects");
  assert.deepEqual([pages.scope.folders, pages.scope.machine], [[], "*"], "the machine from before");
  await s.activate("filters");
  picker.input.type("nowhere", s.cx);
  assert.match(text(s.draw()), /Nothing here has “nowhere”\./);
  find(s.draw(), "dropdown").$on_key_down({ key: "escape", modifiers: {} }, s.cx);
  assert.ok(!find(s.draw(), "dropdown"));
  assert.equal(s.view.ui.focused, "filters");
});

test("Enter chooses from the text in the field, also before the list with it is drawn", async () => {
  const s = setup(), { pages, picker } = s.view;
  await s.command("prompts");
  s.resize(1040);
  await s.activate("project");
  picker.input.type("/one", s.cx);
  s.draw();
  picker.input.type("/two", s.cx);
  picker.input.emit("submit", s.cx);
  assert.deepEqual(pages.scope.folders, ["/two"]);
  assert.ok(!find(s.draw(), "machine"), "this Mac is the only one");
});

test("going offline on page two keeps Back, drops totals and never selects a replacement", async () => {
  const late = Promise.withResolvers();
  const s = setup((input, on) => input.op === "read" ? late.promise : sample(input, on), null, [ready(null), ready("studio")]), { app, view } = s;
  await tick();
  await s.command("sessions");
  assert.match(text(s.resize(420)), /31 sessions.*Previous 1–30 of 31 Next/);
  assert.ok(!view.ui.controls.has("prev-page"));
  const second = await s.activate("next-page");
  assert.match(text(second), /31–31 of 31/);
  const [remote] = find(second, "results").kids;
  assert.equal(view.pages.counts.sessions, 31);
  assert.equal(view.pages.pageIndex, 1);
  await s.activate(remote.$id);
  assert.equal(view.pages.selected.machine, "studio");
  app.machines[1].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Cannot show this session.*studio is offline/);
  assert.equal(view.pages.counts.sessions, 30);
  assert.equal(view.ui.focused, "back");
  assert.ok(!find(offline, "reader"));
  assert.equal(view.history.detail.row, null, "disconnect cancels pending reader work before Back");
  await s.activate("back");
  assert.equal(view.pages.selected, null);
  assert.equal(view.pages.pageIndex, 0);
  assert.equal(view.ui.focused, "views");
  app.machines[1].layout = "ready";
  s.draw();
  late.resolve(sample({ op: "read", key: "k0" }));
  await tick();
  const connected = s.draw();
  assert.equal(view.pages.counts.sessions, 31);
  assert.equal(view.pages.selected, null);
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
    assert.equal(s.view.pages.selected.id, "id-0");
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
  assert.equal(s.view.pages.scope.tool, "");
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
  assert.ok(!find(page, "incomplete") && !find(page, "gaps-retry"));
  s.press("escape");
  assert.equal(s.view.ui.focused, "incomplete");
  failed = true;
  assert.ok(find(await s.activate("refresh"), "problems"));
  const why = await s.activate("missing");
  assert.match(text(why), /What is missing.*This Mac · Cannot refresh the history.*Try again.*3 sessions/);
  assert.ok(!find(why, "problems"));
  s.press("escape");
  assert.equal(s.view.ui.focused, "missing");
  assert.ok(!find(await s.command("usage"), "incomplete"));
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

test("a list, its next page, a search, a filter and another section start at the top, and the same section stays", async () => {
  const s = setup(), { history, reports } = s.view, both = [reports.main, reports.side];
  s.app.machines.push(ready("studio"));
  await s.command("prompts");
  s.resize(1040);
  const after = async (act, scrolls) => {
    for (const scroll of scrolls) scroll.at = 9;
    await act();
    return scrolls.map(({ at }) => at);
  };
  for (const act of [() => list(s, "sessions"), () => s.click("next-page"), () => type(s, "bold"), () => s.pick("tool", "Codex")]) assert.deepEqual(await after(act, [history.scroll]), [0]);
  assert.deepEqual(await after(() => s.command("usage"), both), [0, 0]);
  assert.deepEqual(await after(() => s.command("usage"), both), [9, 9]);
  assert.deepEqual(await after(() => s.pick("days", "Last 7 days"), both), [0, 0]);
});

test("a command goes back, brings the keyboard or opens a list or a section, and another word does nothing", async () => {
  const s = setup(), { view, app } = s;
  await tick();
  s.resize(1040);
  await s.activate(rows(s.draw())[0].$id);
  await s.command("back");
  assert.equal(view.pages.selected, null);
  for (const [name, place, list] of [["sessions", "prompts", "sessions"], ["nothing", "prompts", "sessions"], ["work", "work", "sessions"]]) {
    if (name !== "nothing") assert.ok(find(await s.activate("tool"), "popup-menu"));
    assert.ok(!find(await s.command(name), "popup-menu"), "a menu closes");
    assert.deepEqual([view.place, view.pages.view], [place, list]);
  }
  s.tabTo("refresh");
  app.keyboard = null;
  view.ui.keyboard = false;
  assert.equal(find(await s.command("focus"), "refresh").$border_color, "#d2fcff");
  assert.equal(app.keyboard, view.ui.handle);
});

test("a key that the tab uses goes no further, and Escape is one step for each press, in the History only", async () => {
  const s = setup(), { view } = s;
  await tick();
  s.resize(1040);
  const stops = (key, more = {}) => {
    let stopped = false;
    s.draw().$on_key_down({ key, modifiers: {}, ...more }, { ...s.cx, stop_propagation() { stopped = true; } });
    s.draw();
    return stopped;
  };
  assert.deepEqual([stops("tab"), stops("x"), stops("escape")], [true, false, true]);
  for (const id of ["query", "views"]) {
    s.tabTo(id);
    assert.equal(stops("enter"), false, `${id} takes its own keys`);
  }
  const [{ $id: first }] = rows(s.draw());
  s.tabTo(first);
  stops("enter", { is_held: true });
  assert.equal(view.pages.selected, null, "a held key opens nothing");
  s.app.keyboard = null;
  stops("enter");
  assert.equal(view.pages.selected, null, "a button of Herdr presses itself");
  view.ui.handle.focus();
  await s.activate(first);
  assert.equal(stops("escape", { is_held: true }), true);
  assert.ok(find(s.draw(), "reader"), "a held key does not go on");
  await s.activate("tool");
  await s.command("back");
  assert.ok(!find(s.draw(), "popup-menu") && find(s.draw(), "reader"), "first the menu");
  await s.click("places-0");
  stops("escape");
  await s.click("places-3");
  assert.ok(find(s.draw(), "reader"), "the prompt stays open behind another section");
  assert.equal(view.ui.focused, "places");
});

test("the foot says from which machines the list is, whether it changes now, and which keys there are", async () => {
  const slow = Promise.withResolvers();
  const s = setup(async (input, on) => {
    if (input.op === "refresh") await slow.promise;
    return { ...sample(input, on), ...(input.op === "insights" ? { coverage: { titleOnly: 0, unordered: 0, stale: 0, withoutReplies: 0 } } : {}) };
  });
  const foot = () => text(s.draw().kids.at(-1)), canRefresh = () => s.view.ui.controls.has("refresh");
  s.view.place = "prompts";
  assert.equal(foot(), "", "the list says that it loads");
  await tick();
  s.resize(1040);
  assert.equal(foot(), "Updating… · This Mac ↑↓ select ↵ open", "and nothing is missing");
  assert.equal(canRefresh(), false);
  slow.resolve();
  await tick();
  s.draw();
  assert.equal(canRefresh(), true);
  s.app.machines.push({ name: "studio", layout: "unavailable" });
  s.draw();
  await tick();
  assert.equal(foot(), "1 of 2 machines ↑↓ select ↵ open");
  await s.activate(rows(s.draw())[0].$id);
  assert.equal(foot(), "1 of 2 machines Esc back");
  s.resize(400);
  assert.equal(foot(), "1 of 2 machines");
});

test("an opening from a search takes the place of all that was open", async () => {
  const open = { gaps: (s) => s.activate("incomplete"), prompt: (s) => s.click(rows(s.draw())[1].$id), menu: (s) => s.activate("tool") };
  for (const [name, before] of Object.entries(open)) for (const hit of [saved, { ...saved, sessionRevision: undefined }]) {
    const s = setup();
    await tick();
    s.resize(1040);
    await before(s);
    s.app.shared[OPEN] = { hit, caller: "sidebar", restore: {} };
    s.cx.notify();
    s.draw();
    await tick();
    const root = s.draw();
    assert.equal(Boolean(find(root, "reader")), hit === saved, name);
    assert.match(text(root), hit === saved ? /Saved session/ : /Cannot open this result/, name);
    assert.ok(!find(root, "gaps") && !find(root, "popup-menu"), name);
    assert.ok(!find(s.press("escape"), "reader"), name);
    assert.deepEqual(s.app.actions, ["workbench-spaces.return-search"], name);
  }
});

test("the keyboard goes on from a field that is gone, but never comes from a terminal", async () => {
  for (const typing of [true, false]) {
    const s = setup(), { app, view } = s;
    app.machines.push(ready("studio"));
    s.resize(1040);
    await tick();
    s.draw();
    await s.activate("next-page");
    await s.activate(rows(s.draw())[0].$id);
    view.history.query.focus();
    s.draw();
    if (!typing) app.keyboard.blur();
    app.machines[1].layout = "unavailable";
    assert.ok(!find(s.draw(), "query"));
    assert.equal(view.ui.focused, "back");
    assert.equal(app.keyboard, typing ? view.ui.handle : null);
  }
});

test("the next message takes the keyboard from the text that it replaces", async () => {
  const later = Promise.withResolvers();
  const s = setup(async (input, on) => {
    if (input.op !== "read") return sample(input, on);
    if (input.offset) await later.promise;
    return { ...sample({ ...input, at: input.offset ?? 0 }, on), messageCount: 2, promptCount: 2 };
  }), { ui } = s.view, reader = () => ui.controls.get("reader").input;
  await tick();
  s.resize(1040);
  await list(s, "sessions");
  await s.activate(rows(s.draw())[0].$id);
  await s.activate("next");
  const first = reader();
  first.focus();
  later.resolve();
  await tick();
  s.draw();
  assert.notEqual(reader(), first);
  assert.equal(s.app.keyboard, reader());
});

test("View session puts the keyboard in the field for a number", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  await s.activate(rows(s.draw())[0].$id);
  await s.activate("context");
  assert.equal(s.app.keyboard, s.view.ui.controls.get("jump").input);
});

test("a short tab shows the part with the keyboard once, and the user can scroll it then", async () => {
  const s = setup();
  await tick();
  const scroll = s.resize(584, 384).$track_scroll;
  s.tabTo(rows(s.draw())[0].$id);
  assert.ok(scroll.at > 0);
  scroll.at = 0;
  s.cx.notify();
  s.draw();
  assert.equal(scroll.at, 0);
});
