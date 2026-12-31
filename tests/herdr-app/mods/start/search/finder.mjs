#!/usr/bin/env node
// The search of the sidebar and the recent sessions: the list, the reader, and what a session can start.
import assert from "node:assert/strict";
import { all, find, picture, text } from "../../../support/herdr.mjs";
import { app, command, open, popupTest } from "../support/host.mjs";

const { returnToSearch } = await import("../../../../../herdr-app/shared/window/insights.js");

const saved = {
  name: "Fix login", key: "one", id: "00000000-0012-0034-0056-000000000001", cwd: "/repo/worktree", profile: "codex-regular",
  tool: "codex", time: 500, count: 3, at: 22, excerpt: "reset the token", role: "user",
};
const savedHit = { ...saved, key: '["","one"]', machine: "", sourceKey: "one" };
const anchored = { sessionRevision: "rev", turn: "t", anchor: "a" };
const searchPage = (rows, more = false) => ({ rows, counts: { all: rows.length, running: 0, completed: 0, blocked: 0 }, more });
const resumed = ["space.new", { machine: "", folder: "/repo/worktree", argv: [command, "--account-helper", saved.profile, "recover", saved.id] }];
const insightsTab = ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }];

/** The helper that searches: `calls` has what it got, and `reply` gives its answers. */
function helper() {
  const fixture = {
    calls: [],
    reply({ op, prompts, cursor }) {
      if (op === "refresh") return {};
      if (op === "query") return searchPage([saved]);
      if (op === "validate") return { row: saved, argv: resumed[1].argv };
      const offset = cursor?.reverse ? 0 : cursor?.offset ?? 15;
      const messages = Array.from({ length: 15 }, (_, i) => ({ role: (i + offset) % 2 ? "assistant" : "user", text: `message ${i + offset}`, at: i + offset }));
      return {
        messages: prompts ? messages.filter((m) => m.role === "user") : messages, offset, more: true,
        prev: offset ? { offset: offset - 1, byte: 0, reverse: true } : null, next: { offset: offset + messages.length, byte: 0, reverse: false },
      };
    },
    /** The next queries find these sessions. */
    finds(rows) {
      const { reply } = fixture;
      fixture.reply = (r) => r.op === "query" ? searchPage(rows) : reply(r);
    },
  };
  app.exec = async (cmd, args) => {
    assert.equal(cmd, `${command}-search`);
    const input = JSON.parse(args[0]);
    fixture.calls.push(input);
    return { code: 0, stdout: JSON.stringify(fixture.reply(input)) };
  };
  return fixture;
}

/** The search popup with what its list shows. */
function search(props = {}) {
  const ui = open({ step: "search", overlay: "find", agents: undefined, ...props });
  return Object.assign(ui, {
    results() {
      const list = ui.get("search-results");
      return { list, rows: list.kids, text: text(list), marked: list.$keys.find((_, i) => list.kids[i].$aria_selected) };
    },
    field: () => ui.view.finder.input,
    pick: (key) => ui.get("search-results").$on_item_click(key, ui.cx),
    menu: (key) => ui.get("search-results").$on_item_secondary_click(key, {}, ui.cx),
    items: () => all(ui.draw()).filter((el) => el.$role === "menu_item").map((el) => el.$accessibility_label),
    item(label) {
      const item = all(ui.draw()).find((el) => el.$role === "menu_item" && el.$accessibility_label === label);
      assert.ok(item, `no item ${label}: ${ui.items().join(" | ")}`);
      item.$on_click({}, ui.cx);
    },
    /** What the reader shows with its cursor at. */
    reached() {
      const el = ui.get("search-transcript");
      return text(el.kids[ui.view.finder.transcript.scroll.at]);
    },
  });
}

const searchTest = (name, run) => popupTest(name, () => run(helper()));

await searchTest("the views stay usable when the search fails, and a stale row runs nothing", async (fixture) => {
  fixture.reply = () => ({ error: "History offline" });
  const ui = search();
  assert.match(ui.text(), /Loading sessions…/);
  await ui.settle();
  assert.match(ui.results().text, /Views Open command palette/);
  assert.match(ui.text(), /Cannot search the sessions History offline Try again/);
  ui.type("usage");
  const stale = ui.results().list;
  assert.match(text(stale), /Accounts: Show usage…/);
  ui.type("unknown");
  stale.$on_item_click("workbench-spaces.accounts", ui.cx);
  assert.deepEqual(app.runs, []);
  // The text can be newer than the list that shows.
  ui.field().set_value("palette");
  ui.key("enter");
  assert.deepEqual(app.runs, []);
  assert.match(ui.results().text, /Open command palette/);
  ui.key("cmd-shift-p");
  assert.deepEqual(app.runs, []);
  ui.key("enter");
  assert.deepEqual([app.runs, app.closed], [[["app.palette"]], ["find"]]);
});

await searchTest("the list says why it is empty, with the word that found nothing, and Esc clears before it closes", async (fixture) => {
  fixture.finds([]);
  const ui = search();
  await ui.settle();
  assert.match(ui.text(), /No sessions yet.*Esc close/);
  ui.type("zebra ");
  await ui.settle();
  assert.match(ui.text(), /Nothing here has “zebra”\.(?!.*⌃S sort).*Esc clear/);
  ui.key("escape");
  assert.deepEqual([ui.field().value(), app.closed], ["", []]);
  assert.ok(app.keyboard === ui.field());
  ui.type("zebra");
  ui.click("search-field-clear");
  assert.equal(ui.field().value(), "");
  ui.key("escape");
  assert.deepEqual(app.closed, ["find"]);
});

await searchTest("a query pastes its filters, sorts, and reads the match before an explicit Resume", async ({ calls }) => {
  const ui = search();
  await ui.settle();
  ui.type('repo:worktree "reset the token"');
  await ui.settle();
  assert.equal(calls.at(-1).q, 'repo:worktree "reset the token"');
  assert.match(ui.results().text, /Fix login 3 matches Codex · regular · .*worktree.* You · reset the token/);
  for (const sort of ["recent", "oldest", "name", "best"]) {
    ui.click("search-sort");
    await ui.settle();
    assert.equal(calls.at(-1).sort, sort);
  }
  ui.key("enter");
  assert.match(ui.text(), /Loading messages…/);
  await ui.settle();
  assert.deepEqual([calls.at(-1).key, calls.at(-1).at], ["one", 22]);
  assert.match(ui.text(), /Assistant.*Match.*message 22.*Resume/);
  assert.match(ui.reached(), /You · 23 · Match message 22/);
  const { at } = ui.view.finder.transcript.scroll;
  ui.key("down");
  assert.ok(ui.view.finder.transcript.scroll.at > at);
  assert.match(ui.reached(), /Assistant · 24 message 23/);
  ui.key("enter");
  ui.key("cmd-enter", true);
  assert.deepEqual(app.runs, []);
  ui.click("search-later");
  await ui.settle();
  assert.deepEqual(calls.at(-1).cursor, { offset: 30, byte: 0, reverse: false });
  ui.click("search-earlier");
  await ui.settle();
  assert.deepEqual(calls.at(-1).cursor, { offset: 29, byte: 0, reverse: true });
  ui.get("search-show-1").$on_change(true, ui.cx);
  await ui.settle();
  assert.equal(calls.at(-1).prompts, true);
  assert.doesNotMatch(ui.text(), /Assistant/);
  ui.key("escape");
  assert.equal(ui.results().marked, savedHit.key);
  assert.ok(app.keyboard === ui.field());
  assert.deepEqual([ui.field().value(), app.closed], ['repo:worktree "reset the token"', []]);
  ui.key("enter");
  await ui.settle();
  ui.key("cmd-enter");
  await ui.settle();
  assert.deepEqual([app.runs, app.closed], [[resumed], ["find"]]);
});

await searchTest("the prompts page by keyboard, keep the selected one, and keep the scroll after a read with the pointer", async (fixture) => {
  const { reply, calls } = fixture, rows = Array.from({ length: 30 }, (_, i) => ({ ...saved, key: `s${i}`, time: 20 + i }));
  fixture.reply = (r) => r.op !== "query" ? reply(r) : r.offset ? searchPage([saved]) : searchPage(rows, true);
  const ui = search();
  await ui.settle();
  ui.get("search-scope-1").$on_change(true, ui.cx);
  await ui.settle();
  assert.equal(calls.at(-1).q.trim(), "you:");
  assert.doesNotMatch(ui.results().text, /Open command palette/);
  ui.key("up");
  assert.match(ui.text(), /Load more .*↵ load more/);
  ui.key("enter");
  await ui.settle();
  assert.equal(calls.at(-1).offset, 30);
  assert.equal(ui.results().marked, savedHit.key);
  ui.pick('["","s17"]');
  await ui.settle();
  assert.deepEqual([calls.at(-1).key, calls.at(-1).prompts], ["s17", true]);
  const { at } = ui.view.finder.scroll;
  ui.click("dialog-back");
  assert.equal(ui.results().marked, '["","s17"]');
  assert.equal(ui.view.finder.scroll.at, at);
});

await searchTest("Insights closes the search first, and gives its query, mode, sort, page, selection, scroll and focus back", async (fixture) => {
  const { reply, calls } = fixture, rows = Array.from({ length: 31 }, (_, i) => ({ ...saved, key: `s${i}`, time: 40 - i, ...anchored, byte: 65540 }));
  fixture.reply = (r) => r.op === "query" ? searchPage(rows.slice(r.offset, r.offset + 30), !r.offset) : reply(r);
  const ui = search();
  await ui.settle();
  ui.type('tool:codex "bold');
  ui.key("ctrl-p");
  ui.key("ctrl-s");
  await ui.settle();
  ui.key("up");
  ui.results();
  ui.key("enter");
  await ui.settle();
  ui.results();
  app.scrolled = 24 + 26 * 62;
  ui.key("enter");
  await ui.settle();
  assert.match(ui.get("search-insights").$accessibility_label, /Open Insights/);
  ui.key("ctrl-shift-i", true);
  assert.deepEqual(app.shared, {});
  ui.key("ctrl-shift-i");
  const props = app.shared["workbench-prompt-insights.open"];
  assert.deepEqual([app.closed, props.caller], [["find"], "popup"]);
  assert.deepEqual([props.hit.sourceKey, props.hit.byte], ["s30", 65540]);
  assert.doesNotMatch(JSON.stringify(props), /reset the token|message 22/);
  assert.deepEqual(app.runs, [insightsTab]);
  assert.ok(calls.every((c) => ["query", "read", "refresh"].includes(c.op)));
  returnToSearch(props.caller, props.restore);
  const again = app.overlays.at(-1);
  assert.deepEqual([again.mod, again.props], ["workbench-start", { step: "search", restore: props.restore }]);
  rows[30].excerpt = "fresh match";
  app.machines = [{ name: null, layout: "ready" }, { name: "studio", layout: "loading" }];
  const restored = search(again.props);
  assert.doesNotMatch(restored.text(), /reset the token/);
  await restored.settle();
  const { rows: shown, text: words } = restored.results();
  assert.deepEqual([calls.at(-1).q, calls.at(-1).sort, calls.at(-1).offset], ['tool:codex "bold" you:', "recent", 30]);
  assert.match(words, /Prompts.*fresh match/);
  assert.equal(shown[31].$aria_selected, true);
  assert.equal(restored.view.finder.scroll.at, 27);
  assert.equal(restored.field().value(), 'tool:codex "bold');
  assert.ok(app.keyboard === restored.field());
  assert.deepEqual(app.runs, [insightsTab]);
});

const RECENT = { recent: true };
await searchTest("the recent sessions are only those that are not open, the last closed first, and Enter or a click resumes one", async (fixture) => {
  const now = Date.now(), hour = 60 * 60_000, { reply, calls } = fixture;
  fixture.finds([
    { ...saved, role: "name", closed: now - 2 * hour, time: now - 60 * hour },
    { ...saved, role: "name", key: "two", name: "Ship it", tool: "grok", profile: "grok-default", time: now - 3 * hour },
    { ...saved, role: "name", key: "three", name: "", time: now - 49 * hour, gone: true },
  ]);
  const ui = search(RECENT);
  await ui.settle();
  assert.deepEqual([calls[0].q.trim(), calls[0].sort, calls[0].closed], ["is:saved", "closed", {}]);
  const { text: words, rows } = ui.results();
  assert.doesNotMatch(words, /Views|Open command palette|Saved/);
  assert.match(words, /Recent sessions · 3.*Fix login 3 matches 2h .*Ship it 3 matches 3h Grok · default.*Untitled session 3 matches folder removed/);
  assert.match(rows[1].$accessibility_label, /Closed 2 h ago/);
  assert.match(rows[2].$accessibility_label, /Last message 3 h ago/);
  assert.match(rows[3].$accessibility_label, new RegExp(`ID ${saved.id}`), "a session with no name says its ID");
  assert.match(ui.text(), /↵ resume ⌃O read ⇧F10 more ⌃S sort Esc close/);
  // A removed folder cannot resume, so the session opens to read, with no Resume.
  ui.pick('["","three"]');
  await ui.settle();
  assert.equal(calls.at(-1).op, "read");
  assert.equal(ui.shows("search-act"), false);
  ui.key("cmd-enter");
  ui.key("escape");
  assert.match(ui.text(), /↵ read ⇧F10 more/);
  ui.key("ctrl-o");
  await ui.settle();
  assert.equal(calls.at(-1).op, "read");
  ui.key("escape");
  for (const sort of ["best", "name", "closed"]) {
    ui.key("ctrl-s");
    await ui.settle();
    assert.equal(calls.at(-1).sort, sort);
  }
  ui.type('"reset the');
  await ui.settle();
  assert.equal(calls.at(-1).q, '"reset the" is:saved');
  ui.results();
  const { reply: found } = fixture;
  fixture.reply = (r) => r.op === "validate" ? { error: "It may already be open." } : found(r);
  ui.key("enter");
  assert.match(ui.text(), /Opening…/);
  await ui.settle();
  assert.match(ui.text(), /Cannot resume this session It may already be open\./);
  assert.deepEqual([app.runs, app.closed], [[], []]);
  ui.key("down");
  assert.doesNotMatch(ui.text(), /It may already be open/);
  ui.key("up");
  ui.results();
  fixture.reply = reply;
  ui.key("enter");
  await ui.settle();
  assert.deepEqual([app.runs, app.closed], [[resumed], ["find"]]);
});

const KNOWN = [
  { key: "claude", run: ["claude"], icon: "icons/claude.svg", tint: false }, { key: "codex", run: ["codex", "--no-daemon"], icon: "icons/codex.svg", tint: false },
  { key: "antigravity", run: ["agy"], icon: "icons/antigravity.svg", tint: false }, { key: "grok", run: ["grok"], icon: "icons/grok.svg", tint: true },
];
const pictures = (ui) => all(ui.results().list).map(picture).filter(Boolean);
await searchTest("the recent sessions show the logo of each tool, at once with the tools that the sidebar knows", async (fixture) => {
  fixture.finds(["claude", "codex", "agy", "grok"].map((tool, i) => ({ ...saved, role: "name", time: 500 - i, key: tool, tool, profile: `${tool}-default` })));
  app.known = async () => KNOWN;
  const ui = search(RECENT);
  await ui.settle();
  assert.deepEqual(pictures(ui), KNOWN.map((a) => a.icon));
  app.known = async () => { throw Error("The shell gave no answer"); };
  const known = search({ ...RECENT, agents: KNOWN });
  await known.settle();
  assert.deepEqual(pictures(known), KNOWN.map((a) => a.icon), "without a second check, which can fail");
});

await searchTest("the menu of a recent session offers what its tool, machine and folder allow, and each action starts from that session", async (fixture) => {
  const { id, cwd } = saved, transcript = `/t/${id}.jsonl`, claude = { ...saved, role: "name", tool: "claude", profile: "claude-work" }, codex = { ...saved, role: "name", key: "codex", time: 2 };
  const { reply, calls } = fixture;
  fixture.reply = (r) => r.op === "query" ? searchPage([{ ...claude, key: "claude", time: 3 }, codex, { ...claude, key: "gone", time: 1, gone: true }]) : r.op === "validate" ? { ...reply(r), row: codex } : reply(r);
  const { exec } = app, listed = [];
  let sessions = "";
  app.exec = async (cmd, args, options) => {
    if (cmd !== command) return exec(cmd, args, options);
    listed.push(args);
    return { code: 0, stdout: sessions, stderr: "" };
  };
  const menu = async (name) => {
    Object.assign(app, { overlays: [], closed: [] });
    const ui = search(RECENT);
    await ui.settle();
    ui.menu(`["","${name}"]`);
    return ui;
  };
  const RESUME = "Resume in a new space", READ = "Read session", CONTINUE = "Continue in another account…", FORK = "Fork session…", SUMMARY = "New session from a summary…", COPY = "Copy session ID";
  const first = await menu("claude");
  assert.deepEqual(first.items(), [RESUME, READ, CONTINUE, FORK, SUMMARY, COPY]);
  assert.match(first.text(), /Fix login/, "the title says which session");
  first.get("popup-menu").$on_key_down({ key: "escape" }, first.cx);
  assert.ok(first.results());
  assert.deepEqual(app.closed, [], "Esc goes back to the list");
  assert.deepEqual((await menu("gone")).items(), [READ, COPY]);
  const other = await menu("codex");
  assert.deepEqual(other.items(), [RESUME, READ, FORK, SUMMARY, COPY], "only Claude Code continues in another account");
  other.get("popup-menu").$on_key_down({ key: "down" }, other.cx);
  other.get("popup-menu").$on_key_down({ key: "enter" }, other.cx);
  await other.settle();
  assert.deepEqual([calls.at(-1).op, calls.at(-1).key], ["read", "codex"]);
  (await menu("codex")).item(COPY);
  assert.deepEqual([app.copied, app.closed, app.notices.at(-1).title], [[id], [], "Session ID copied"]);
  for (const [step, label] of [["fork", FORK], ["summary", SUMMARY]]) {
    (await menu("codex")).item(label);
    assert.deepEqual([app.closed, app.overlays[0].props], [["find"], { step, folder: cwd, session: { id, profile: saved.profile, title: saved.name }, agents: [] }]);
  }
  const old = await menu("claude");
  old.item(CONTINUE);
  await old.settle();
  assert.match(old.text(), /Cannot continue this session Only the 30 latest sessions .* Fork this one\./);
  assert.deepEqual([listed, app.overlays], [[["--sessions-batch", cwd]], []]);
  sessions = `r\t${transcript}\tclaude\tclaude-other\t1h\t${cwd}\tCopy\nr\t${transcript}\tclaude\tclaude-work\t1h\t${cwd}\tFix login\n`;
  const recent = await menu("claude");
  recent.item(CONTINUE);
  await recent.settle();
  assert.deepEqual(app.overlays[0].props, { step: "continue", folder: cwd, session: { target: transcript, title: saved.name, profile: "claude-work" }, agents: [] });
  const keys = search(RECENT);
  await keys.settle();
  keys.results();
  keys.key("down");
  keys.key("shift-f10");
  assert.equal(keys.items().length, 5, "the keyboard opens the menu, too");
  keys.get("popup-menu").$on_key_down({ key: "enter" }, keys.cx);
  await keys.settle();
  assert.equal(app.runs.at(-1)[0], "space.new");
});

await searchTest("the recent sessions of a folder open with its filter in the field, ready for more words, and without it show all", async (fixture) => {
  fixture.finds([]);
  const ui = search({ ...RECENT, query: "repo:kit/aspen/main/ " });
  await ui.settle();
  assert.equal(fixture.calls[0].q, "repo:kit/aspen/main/  is:saved");
  assert.deepEqual([ui.field().value(), ui.field().selected_range()], ["repo:kit/aspen/main/ ", { start: 21, end: 21 }]);
  assert.match(ui.text(), /No recent sessions here Clear the field to see those of other folders\..*Esc close/);
  ui.type("");
  await ui.settle();
  assert.equal(fixture.calls.at(-1).q, " is:saved");
  // The folder is where the popup started, so Esc goes on to close it.
  ui.type("repo:kit/aspen/main/ ");
  ui.key("escape");
  assert.deepEqual(app.closed, ["find"]);
});

await searchTest("Insights returns to the recent sessions, still without views and in their order", async (fixture) => {
  fixture.finds([{ ...saved, ...anchored }]);
  const agents = [{ key: "codex", run: ["codex"], icon: "icons/of-the-sidebar.svg", tint: false }], ui = search({ ...RECENT, agents });
  await ui.settle();
  ui.results();
  ui.key("ctrl-o");
  await ui.settle();
  ui.key("ctrl-shift-i");
  const { caller, restore } = app.shared["workbench-prompt-insights.open"];
  assert.equal(caller, "popup");
  fixture.calls.length = 0;
  const again = search({ restore });
  await again.settle();
  const [{ q, sort, closed }] = fixture.calls;
  assert.deepEqual([q.trim(), sort, closed], ["is:saved", "closed", {}]);
  assert.doesNotMatch(again.results().text, /Views/);
  assert.deepEqual(pictures(again), [agents[0].icon], "with the logos that the sidebar knows");
});

await searchTest("a verified hit of the sidebar opens Insights by pointer and returns to the sidebar, with no focus or resume", async () => {
  const ui = search({ hit: { ...savedHit, ...anchored, terminal: "t1", savedTime: 0 } });
  await ui.settle();
  const button = ui.get("search-insights");
  button.$on_click({}, ui.cx);
  button.$on_click({}, ui.cx);
  const { caller, hit, restore } = app.shared["workbench-prompt-insights.open"];
  assert.deepEqual([caller, hit.savedTime, app.closed], ["sidebar", 0, ["find"]]);
  returnToSearch(caller, restore);
  assert.deepEqual(app.runs.map(([name]) => name), ["workbench-spaces.remember-search", "tab.new", "workbench-spaces.return-search"]);
});

await searchTest("a stale, unverified or live-only hit cannot open Insights, by button or key", async (fixture) => {
  for (const hit of [savedHit, { ...savedHit, role: "name", sourceKey: "live:t1", terminal: "t1", id: "" }, { ...savedHit, ...anchored }]) {
    if (hit.anchor) fixture.reply = () => ({ error: "The session changed. Search again." });
    const ui = search({ hit });
    await ui.settle();
    assert.equal(ui.shows("search-insights"), false);
    ui.key("ctrl-shift-i");
    assert.deepEqual(app.shared, {});
  }
  assert.deepEqual(app.runs, []);
});

await searchTest("a hit of the sidebar fits a narrow window, reads again after a failure, and Esc closes it without a search", async (fixture) => {
  const { viewport_size } = window;
  window.viewport_size = () => ({ width: 240, height: 200 });
  try {
    const { reply } = fixture;
    fixture.reply = () => ({ error: "History offline" });
    const ui = search({ hit: savedHit });
    await ui.settle();
    const frame = ui.draw();
    assert.ok(frame.$max_w <= 224 && frame.$max_h <= 184);
    assert.match(text(frame), /Cannot read this session History offline/);
    assert.equal(ui.shows("dialog-back"), false, "there is no list behind it");
    ui.key("cmd-enter");
    assert.deepEqual(app.runs, []);
    fixture.reply = reply;
    ui.click("try-again");
    await ui.settle();
    assert.match(ui.text(), /Match/);
    ui.key("escape");
    assert.deepEqual([app.closed, fixture.calls.map((r) => r.op)], [["find"], ["read", "read"]]);
  } finally {
    window.viewport_size = viewport_size;
  }
});

await searchTest("a session with no saved messages opens a preview and waits for an explicit Show session", async (fixture) => {
  app.terminals = [{ address: "t1", state: "live", program: { key: "codex", agent: true }, name: "Live thread" }];
  fixture.reply = ({ op }) => op === "refresh" ? {} : searchPage([{ ...saved, id: "", profile: "", key: "live:t1", name: "Live thread", terminal: "t1", role: "name", state: "running" }]);
  const ui = search();
  await ui.settle();
  ui.pick('["","live:t1"]');
  await ui.settle();
  assert.match(ui.text(), /Live thread.*No saved messages.*Show session/);
  assert.deepEqual(app.runs, []);
  ui.click("search-act");
  await ui.settle();
  assert.deepEqual(app.runs, [["terminal.peek", { terminal: "t1" }]]);
});

await searchTest("a long reply opens at its first text, and the row keeps the checkout in view", async (fixture) => {
  const cwd = "/Users/owner/.local/src/group/aspen/checkout", { reply } = fixture;
  const long = `Start of reply ${"long context ".repeat(1000)}last word`;
  fixture.reply = (r) => r.op === "read" ? { offset: 22, messages: [{ at: 22, role: "assistant", text: long }], more: false }
    : r.op === "query" ? searchPage([{ ...saved, cwd, role: "assistant", count: 1 }]) : reply(r);
  const ui = search();
  await ui.settle();
  const { rows, list } = ui.results(), row = rows[list.$keys.indexOf(savedHit.key)];
  assert.match(text(row), /1 match .*aspen › checkout/);
  assert.ok(row.$tooltip.includes(cwd));
  ui.pick(savedHit.key);
  await ui.settle();
  assert.match(ui.reached(), /Assistant.*Match.*Start of reply/);
  assert.doesNotMatch(ui.reached(), /last word/);
  ui.key("down");
  assert.ok(ui.view.finder.transcript.scroll.at > 0, "the arrows can read more of the same reply");
  assert.match(text(ui.get("search-transcript")), /last word/);
});

await searchTest("why a session cannot resume stays above its messages", async (fixture) => {
  const { reply } = fixture;
  fixture.reply = (r) => r.op === "validate" ? { error: "Folder removed" } : reply(r);
  const ui = search({ hit: savedHit });
  await ui.settle();
  ui.key("cmd-enter");
  await ui.settle();
  const root = ui.draw();
  assert.deepEqual(app.runs, []);
  assert.match(text(root), /Cannot resume this session Folder removed/);
  assert.doesNotMatch(text(find(root, "search-transcript")), /Folder removed/);
  assert.deepEqual([ui.shows("try-again"), ui.shows("search-act")], [true, false]);
});
