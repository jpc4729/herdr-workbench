#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { choices } from "../../../../herdr-app/shared/sharpen-model.js";
import {
  choose, exactly, label, otherChoice, pickerRows, preview, threadsOf, titleOf, when, withChoice,
} from "../../../../herdr-app/mods/sharpen/model.js";
import { all, drawsAsHerdr, element, fakeHerdr, find, focusHandle, text, until } from "../../support/herdr.mjs";

// Drive the panel through its composer, its buttons and a fake helper.
const app = {};
/** What the Markdown of `exactly` shows. */
const seen = (markdown) => markdown.replace(/\\\n/g, "\n").replace(/\\([!-/:-@[-`{-~])|&#(\d+);/g, (_all, mark, code) => mark ?? String.fromCodePoint(code));
fakeHerdr(app, {
  TextView: { markdown: (id, markdown) => element(id).child(seen(markdown)) },
  layout: () => app.layout, appHome: () => "/private root/herdr-app", focused: () => app.focused,
  run: (...args) => { app.commands.push(args); if (args[0] === "pane.focus" && !app.stuck) app.focused = app.panes.find((p) => p.pane === args[1].pane); },
});
const { default: Sharpen } = await import("../../../../herdr-app/mods/sharpen/main.js");
drawsAsHerdr(Sharpen);
const { openPanel } = await import("../../../../herdr-app/shared/panels.js");
const { beforeEnter } = await import("../../../../herdr-app/shared/message.js");

const OPUS = { tool: "claude", model: "opus", name: "Opus 5.6", effort: "low" };
const GROUPS = [
  { tool: "claude", name: "Claude Code", models: [{ id: "opus", name: "Opus 5.6", efforts: ["low", "medium", "high"] }, { id: "haiku", name: "Haiku 5.5", efforts: ["low", "high"] }] },
  { tool: "codex", name: "Codex", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "high"] }] },
  { tool: "agy", name: "Antigravity", models: [{ id: "neon-low", name: "Neon (Low)", efforts: [] }] },
];
const starting = (tree, start) => all(tree).filter((node) => String(node.$id).startsWith(start));
const cx = {
  notify() { app.redraws++; }, bind_keys(keys) { app.keys = keys; }, propagate() { app.propagated++; }, stop_propagation() { app.stopped = true; }, focus_handle: () => focusHandle(app),
  async sleep(ms) { app.sleeps.push(ms); await tick(); await app.pause; },
  timer: { after(_ms, fn) { setImmediate(() => fn(cx)); } },
  write_to_clipboard(value) { app.clipboard = value; },
  spawn(fn) { const { tasks } = app; tasks.add(fn); Promise.resolve(fn(cx)).finally(() => tasks.delete(fn)); },
};

/** The panel, with the history and the runs of a fake helper. */
async function panel(entries = [], more = {}) {
  Object.assign(app, {
    checking: false, shared: {}, commands: [], notices: [], calls: [], files: {}, sleeps: [], redraws: 0, tasks: new Set(), clipboard: null, keyboard: null, stuck: false, pause: null, view: { width: 400, height: 5000 },
    entries, layout: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files", children: [{ id: "files" }, { id: "sharpen" }] }] }, groups: GROUPS, broken: null, focused: null, stopped: false,
    spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true, name: "Sidebar speed", named: true }] }],
    panes: [{ pane: "p", terminal: "x", tab: "t", cwd: "/repo", focused: true, title: "claude", name: null }],
    terminals: [], agents: [], live: {}, unread: {}, looks: [], repos: {},
    exec: async (command, args, options) => {
      if (command === "/private root/bin/workbench-search") {
        const { op, live } = JSON.parse(args[0]);
        app.looks.push(op);
        return { code: 0, stdout: JSON.stringify({ live: live.map((l) => ({ ...l, profile: "", id: "", ...app.live[l.terminal] })) }), stderr: "" };
      }
      if (command === "git") {
        const [root, path] = app.repos[args[1]] ?? [];
        return root ? { code: 0, stdout: `${root}\n${path}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "not a git repository" };
      }
      app.calls.push([command, ...args, options]);
      const [action, id] = args.slice(2);
      if (app.broken === action) return { code: 1, stdout: "", stderr: "Trace\nIt broke" };
      const folder = "/private root/state/workbench/sharpen";
      if (action === "run") app.entries.push({ ...JSON.parse(app.files[`${folder}/${id}.json`]), id, at: Number(id.split("-")[0]), state: "running" });
      if (action === "clear") app.entries = app.entries.filter((e) => e.state === "running" || !args.slice(3).includes(e.id));
      const reply = { list: { folder, entries: app.entries }, models: { groups: app.groups }, session: { readable: !app.unread[id], reason: app.unread[id] ?? "", last: app.unread[id] ? "" : `prompt of ${args[4]?.[0]}` } }[action];
      return { code: 0, stdout: reply ? JSON.stringify(reply) : "", stderr: "" };
    },
    write: async (path, value, expected) => {
      assert.equal(expected, null, "the request file is created, never replaced");
      app.files[path] = value;
    },
    ...more,
  });
  const view = new Sharpen();
  view.init({}, cx);
  view.repo.now(cx);
  await idle();
  return view;
}
/** Only the wait for a command can still run. */
const idle = () => until(() => app.tasks.size <= 1, "the panel is idle");
const ID = (n) => `${n}`.repeat(8) + "-0000-4000-8000-000000000001";
const ORDERS = { profile: "claude-team", id: ID("a"), name: "Sidebar speed" };
const SHOP = { path: "/src/shop/.git", root: "/src/shop/main", name: "shop" };
/** What the panel does at once has happened. */
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
/** A terminal with a program in the shown tab, and the session that the search helper finds in it. */
const agent = (key = "claude", more = {}, live = { profile: ORDERS.profile, id: ORDERS.id }) => ({
  panes: [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", focused: true, title: "✳ Orders", name: null, status: "idle", program: { key, name: { claude: "Claude Code", codex: "Codex", grok: "Grok" }[key] ?? key, shell: false, agent: key !== "nvim" }, ...more }],
  terminals: [{ address: "t1", foreground: { pid: 7 } }], agents: [{ address: "t1", since: 1 }], live: { t1: live },
});
/** The panel after it found the session of the shown terminal. */
async function withSession(...args) {
  const view = await panel([], agent(...args));
  view.render(cx);
  await idle();
  view.render(cx);
  return view;
}
const enter = (view, value) => { view.draft.input.type(value, cx); view.draft.input.emit("submit", cx, {}); };
/** What the new prompt reads, and in full what Enter sends. */
const reads = (view) => text(find(view.render(cx), "sharpen-reads"));
const sends = (view) => find(view.render(cx), "sharpen-reads").$accessibility_label;
const rows = (view) => starting(view.render(cx), "row-").map((row) => row.$id.slice(4));
const field = (view, id) => view.open.get(id).input;
/** Go on in an open thread. */
const goOn = (view, id, value) => { field(view, id).type(value, cx); field(view, id).emit("submit", cx, {}); };
const requests = () => Object.values(app.files).map((file) => JSON.parse(file));
const actions = () => app.calls.map((call) => call[3]);
const click = (view, id) => {
  const node = find(view.render(cx), id);
  assert(node?.$on_click, `${id} is a button`);
  node.$on_click({}, cx);
};
const entry = (n, more = {}) => ({ id: `${1_700_000_000_000 + n}-0000000a`, at: 1_700_000_000_000 + n, state: "done", prompt: `rough ${n}`, result: `Sharp ${n}.\n`, note: "", ...OPUS, ...more });
test("Enter sharpens and Shift Enter adds a line", async () => {
  const view = await panel();
  view.draft.input.type("line one\n", cx);
  view.draft.input.emit("submit", cx, { shift: true });
  assert.deepEqual([actions().includes("run"), view.draft.input.value()], [false, "line one\n"]);
  view.draft.input.type("line one\n\nline twoSECRET", cx);
  // The native text area can put a line break at the cursor before it reports Enter.
  view.draft.input.type("line one\n\nline\n twoSECRET", cx, 15);
  view.draft.input.emit("submit", cx, { shift: false });
  assert.equal(view.draft.input.value(), "");
  await until(() => actions().includes("run"), "the run starts");
  const [[path, request]] = Object.entries(app.files);
  const id = path.match(/^\/private root\/state\/workbench\/sharpen\/(\d{13}-[0-9a-f]{8})\.json$/)[1];
  assert.deepEqual(JSON.parse(request), { state: "queued", prompt: "line one\n\nline twoSECRET", tool: "claude", model: "opus", name: "Opus 5.6", effort: "low", session: null, repo: null, thread: null });
  // The command gets the ID, not the prompt.
  const call = app.calls.find((c) => c[3] === "run");
  assert.deepEqual(call.slice(0, 5), ["python3", "-I", "/private root/bin/workbench-sharpen.py", "run", id]);
  assert(!JSON.stringify(app.calls).includes("SECRET"));
  view.close();
});

test("Enter with selected text sends that text too", async () => {
  const view = await panel();
  view.draft.input.type("fix the login bug", cx);
  // The native text area puts the line break in place of "login ".
  view.draft.input.type("fix the \nbug", cx, 9);
  view.draft.input.emit("submit", cx, {});
  await until(() => requests().length, "the run starts");
  assert.equal(requests()[0].prompt, "fix the login bug");
  await until(() => app.entries.length, "the run is in the history");
  app.entries[0].state = "failed";
  await idle();
});

test("an empty prompt does nothing, and one that is too long stays in the composer", async () => {
  const view = await panel();
  view.draft.input.type(" \n", cx);
  view.draft.input.emit("submit", cx, {});
  view.draft.input.type("x".repeat(50_001), cx);
  view.draft.input.emit("submit", cx, {});
  assert.deepEqual([app.files, view.draft.input.value().length], [{}, 50_001]);
  assert.match(text(view.render(cx)), /Shorten the prompt to 50,000 characters/);
});

test("the panel polls only during a run and then shows the result", async () => {
  const view = await panel();
  assert.deepEqual(app.sleeps, [], "no run, no poll");
  view.draft.input.type("fix it", cx);
  view.draft.input.emit("submit", cx, {});
  let tree = view.render(cx);
  assert.match(text(tree), /fix it sharpening… › fix it • Opus 5\.6 is sharpening….*Stop$/);
  await until(() => app.sleeps.length > 2, "the panel polls");
  assert(app.sleeps.every((ms) => ms === 1000));
  const redraws = app.redraws;
  await until(() => app.sleeps.length > 6, "more polls");
  assert.equal(app.redraws, redraws, "a poll with no news does not redraw");
  Object.assign(app.entries[0], { state: "done", result: "Find the cause.\n\n", note: "Assumed: this repo." });
  await idle();
  const polls = app.sleeps.length;
  await tick();
  assert.equal(app.sleeps.length, polls, "the poll ends with the run");
  tree = view.render(cx);
  assert.match(text(tree), /▾ Find the cause\. Now › fix it • Find the cause\. Assumed: this repo\. Paste into Sidebar speed Copy Reads only your text Delete$/);
});

test("a new panel finds the run that a closed one started", async () => {
  const first = await panel();
  first.draft.input.type("long run", cx);
  first.draft.input.emit("submit", cx, {});
  await until(() => app.entries.length, "the run starts");
  first.close();
  await idle();
  assert(!actions().includes("stop"), "a closed panel does not stop the run");
  const { entries } = app;
  Object.assign(entries[0], { state: "done", result: "Done well." });
  const second = await panel(entries);
  assert.match(text(second.render(cx)), /› long run • Done well\./);
});

test("Stop asks the helper once", async () => {
  const running = entry(1, { state: "queued" });
  const view = await panel();
  view.entries = [running];
  view.show(running.id);
  app.entries = [running];
  click(view, `sharpen-stop-${running.id}`);
  assert.match(text(find(view.render(cx), `sharpen-stop-${running.id}`)), /Stopping…/);
  click(view, `sharpen-stop-${running.id}`);
  await idle();
  assert.equal(actions().filter((a) => a === "stop").length, 1);
});

test("Stop waits until the run has started", async () => {
  const wait = Promise.withResolvers();
  const view = await panel([], { write: async (path, value) => { await wait.promise; app.files[path] = value; } });
  view.draft.input.type("fix it", cx);
  view.draft.input.emit("submit", cx, {});
  const [button] = starting(view.render(cx), "sharpen-stop-");
  click(view, button.$id);
  await tick();
  assert(!actions().includes("stop"));
  wait.resolve();
  await until(() => actions().includes("stop"), "the run stops");
  assert(actions().indexOf("run") < actions().indexOf("stop"));
  app.entries[0].state = "failed";
  await idle();
});

test("a late older list does not hide a new run", async () => {
  const view = await panel(), { exec } = app, wait = Promise.withResolvers();
  let first = true;
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1][2] === "list" && first) { first = false; await wait.promise; }
    return reply;
  };
  view.refresh(cx);
  view.draft.input.type("fix it", cx);
  view.draft.input.emit("submit", cx, {});
  await until(() => view.entries.length, "the new run shows");
  wait.resolve();
  await tick();
  assert.equal(starting(view.render(cx), "sharpen-stop-").length, 1);
  app.entries[0].state = "done";
  await idle();
});

test("a thread is one line that opens by itself, and only the newest is open at first", async () => {
  const view = await panel([entry(1), entry(2, { result: "w ".repeat(200), title: "Fix the totals", repo: SHOP }), entry(3, { note: "Assumed: x." })]);
  const [one, two, three] = [1, 2, 3].map((n) => entry(n).id), open = () => rows(view).filter((id) => find(view.render(cx), `row-${id}`).$accessibility_label.endsWith("Open."));
  assert.deepEqual([rows(view), open()], [[three, two, one], [three]], "the last one first");
  assert.deepEqual([two, one].map((id) => text(find(view.render(cx), `row-${id}`))), ["▸ Fix the totals shop 14 Nov 2023", "▸ Sharp 1. 14 Nov 2023"]);
  click(view, `row-${one}`);
  assert.deepEqual(open(), [three, one], "the others stay as they are");
  click(view, `sharpen-copy-${one}`);
  assert.deepEqual([app.clipboard, app.notices.length, app.notices[0].level], ["Sharp 1.", 1, "success"]);
  assert(!JSON.stringify(app.notices).includes("Sharp 1."), "a prompt can be private");
  // A text that waits in the field stays when the thread closes.
  field(view, one).type("shorter", cx);
  const closed = view.open.get(one);
  click(view, `row-${one}`);
  assert.deepEqual([open(), closed.input.released], [[three], true]);
  click(view, `row-${one}`);
  assert.equal(field(view, one).value(), "shorter");
  // A new one, such as of “Sharpen what I typed”, opens. The others stay as they are.
  click(view, `row-${three}`);
  app.entries.push(entry(4));
  app.shared["workbench-sharpen.changed"] = "new";
  view.render(cx);
  await tick();
  await idle();
  assert.deepEqual([rows(view).length, open()], [4, [entry(4).id, one]]);
});

test("each prompt is a conversation of its own, and a new text goes only there", async () => {
  const view = await panel([entry(1, { session: ORDERS, repo: SHOP, title: "Fix the totals" }), entry(2, { repo: SHOP }), entry(3)]), [one, two, three] = [1, 2, 3].map((n) => entry(n).id);
  click(view, `row-${one}`);
  assert.equal(text(find(view.render(cx), `reads-${one}`)), "Reads the session “Sidebar speed”");
  assert.equal(find(view.render(cx), `reads-${one}`).$accessibility_label, "Enter sends the session “Sidebar speed”, this thread and your text to Claude. No other thread goes with it.");
  view.draft.input.type("another one", cx);
  field(view, three).type("not this", cx);
  goOn(view, one, "shorter");
  await until(() => actions().includes("run"), "the run starts");
  const [request] = requests();
  assert.deepEqual([request.prompt, request.thread, request.session, request.repo], ["shorter", one, ORDERS, SHOP], "the helper adds the earlier turns, by the ID");
  assert.deepEqual([field(view, one).value(), view.draft.input.value(), field(view, three).value()], ["", "another one", "not this"]);
  assert.deepEqual(rows(view), [one, three, two], "the thread that the user works in is the first one");
  // Not two at once in one thread: the second would not get the first result.
  goOn(view, one, "and in French");
  assert.deepEqual([requests().length, field(view, one).value()], [1, "and in French"]);
  assert.match(text(find(view.render(cx), "sharpen-problem")), /Wait for the result of this prompt first/);
  Object.assign(app.entries.at(-1), { state: "done", result: "Shorter.", title: "Other title" });
  await idle();
  assert.match(text(view.render(cx)), /▾ Fix the totals shop Now › rough 1 • Sharp 1\. Paste into Sidebar speed Copy › shorter • Shorter\. Paste into Sidebar speed Copy Reads the session “Sidebar speed” × Delete/);
  // Without the session, for this thread from now on.
  click(view, `reads-${one}-leave`);
  assert.equal(text(find(view.render(cx), `reads-${one}`)), "Reads the repo shop");
  click(view, `reads-${one}-use`);
  click(view, `reads-${one}-leave`);
  field(view, one).emit("submit", cx, {});
  await until(() => requests().length === 2, "the next run");
  assert.deepEqual([requests()[1].session, requests()[1].repo, requests()[1].thread], [null, SHOP, one]);
  app.entries.at(-1).state = "failed";
  await idle();
  click(view, `sharpen-again-${app.entries.at(-1).id}`);
  await until(() => requests().length === 3, "another try");
  assert.equal(requests()[2].session, null);
  app.entries.at(-1).state = "failed";
  await idle();
});

test("a new result comes into view", async () => {
  const view = await panel([entry(1), entry(2)]), top = () => { view.render(cx); return view.lines.shown; };
  click(view, `row-${entry(1).id}`);
  enter(view, "new");
  assert.equal(top(), 0, "the new thread");
  await until(() => app.entries.length === 3, "the run starts");
  Object.assign(app.entries[2], { state: "done", result: "x" });
  await idle();
  assert.equal(top(), 1, "its result, under its row");
  goOn(view, entry(1).id, "shorter");
  assert.equal(top(), 3, "the field of the thread, after its two turns");
  await until(() => app.entries.length === 4, "the next run starts");
  Object.assign(app.entries[3], { state: "done", result: "y" });
  await idle();
  assert.equal(top(), 2, "the second turn");
  view.lines.shown = -1;
  app.entries.push(entry(9, { state: "running", result: undefined }));
  view.refresh(cx);
  await until(() => view.entries.length === 5, "the run of another window");
  top();
  Object.assign(app.entries[4], { state: "done", result: "z" });
  await idle();
  assert.equal(top(), -1, "a run from elsewhere does not move the list");
});

test("search finds a thread by all of its texts", async () => {
  const view = await panel([entry(1, { prompt: "zebra", repo: SHOP }), entry(2, { thread: entry(1).id, prompt: "Only for ADMINS" }), entry(3, { session: ORDERS, title: "Invoices" }), entry(4)]);
  const look = (words) => { view.filter.input.type(words, cx); return rows(view); };
  assert.deepEqual([look("admins zebra"), look("shop"), look("sidebar invoices"), look("sharp 4")], [[entry(1).id], [entry(1).id], [entry(3).id], [entry(4).id]]);
  assert.deepEqual([look("nowhere"), text(find(view.render(cx), "sharpen-none"))], [[], "Nothing here has “nowhere”."]);
  // Down and Enter go to the results, Escape clears the words, and the next one goes to the terminal.
  view.filter.input.focus();
  look("s");
  const key = (name) => view.render(cx).$on_key_down({ key: name }, cx);
  key("down"); // the field of the open thread
  key("down");
  assert.equal(view.lines.chosen, `row-${entry(3).id}`);
  view.filter.input.emit("submit", cx, {});
  assert(view.open.has(entry(3).id));
  key("escape");
  assert.deepEqual([view.filter.query(), rows(view).length, Boolean(find(view.render(cx), "filter")), app.commands], ["", 3, true, []]);
  key("escape");
  assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }]]);
  // A new prompt shows, also if it does not have the words.
  look("zebra");
  enter(view, "new");
  assert.equal(rows(view).length, 4);
  await until(() => app.entries.length === 5, "the run starts");
  app.entries.at(-1).state = "failed";
  await idle();
});

test("Paste copies, focuses the terminal and pastes, with no Enter", async () => {
  const view = await panel([entry(1, { result: "One.\n\nTwo.\n\n" })]);
  const id = `sharpen-paste-${entry(1).id}`;
  click(view, id);
  await idle();
  assert.equal(app.clipboard, "One.\n\nTwo.");
  assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }], ["terminal.paste"]]);
  // On a file's tab, it is the space's last terminal.
  app.commands = [];
  app.focused = null;
  app.spaces[0].tabs = [{ id: "t", name: "2", named: false }, { id: "f", active: true, name: "a.js", named: true }];
  app.panes.push({ pane: "e", mod: "workbench-editor", tab: "f", focused: true, name: "local/repo/a.js" });
  assert.match(text(view.render(cx)), /Paste into claude/);
  click(view, id);
  await idle();
  assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }], ["terminal.paste"]]);
  // The paste goes nowhere if the terminal does not get the keyboard.
  Object.assign(app, { commands: [], stuck: true, focused: null });
  click(view, id);
  await idle();
  assert.deepEqual([app.commands, app.notices.length], [[["pane.focus", { pane: "p" }]], 1]);
  assert(!JSON.stringify(app.notices).includes("One."));
  // With no terminal, only Copy works.
  app.panes = [];
  const tree = view.render(cx);
  assert.deepEqual([find(tree, id), Boolean(find(tree, `sharpen-copy-${entry(1).id}`))], [undefined, true]);
});

test("a new prompt reads the session, and says so before Enter", async () => {
  for (const [tool, live] of [["claude", ORDERS], ["codex", { profile: "codex-default", id: ID("b") }]]) {
    const view = await panel([], agent(tool, {}, { profile: live.profile, id: live.id }));
    assert.equal(reads(view), "Looking at this terminal…");
    enter(view, "too early");
    assert.deepEqual([app.files, view.draft.input.value()], [{}, "too early"]);
    await idle();
    assert.deepEqual([reads(view), sends(view)], ["Reads the session “Sidebar speed”", "Enter sends the session “Sidebar speed” and your text to Claude. Its last prompt: “prompt of " + live.id[0] + "”"]);
    view.setChoice({ tool: "codex", model: "gpt-6.2-sol", name: "GPT-6.2-Sol", effort: "low" }, cx);
    assert.match(sends(view), /to Codex\. Its/);
    enter(view, "do the next step");
    await until(() => actions().includes("run"), "the run starts");
    const [request] = requests();
    // The history gets the identity of the session and nothing else of it.
    assert.deepEqual(request.session, { profile: live.profile, id: live.id, name: "Sidebar speed" });
    assert.deepEqual(Object.keys(request).sort(), ["effort", "model", "name", "prompt", "repo", "session", "state", "thread", "tool"]);
    assert.equal(view.draft.input.value(), "");
    Object.assign(app.entries[0], { state: "done", result: "Next." });
    await idle();
    assert.match(text(view.render(cx)), /Next\. Now › do the next step • Next\. Paste into Sidebar speed/);
    // Only questions to the helpers: nothing went to the terminal.
    assert.deepEqual([app.commands, [...new Set(app.looks)]], [[], ["identify"]]);
  }
});

test("a click leaves out the session of the next prompt, and only of that one", async () => {
  const view = await withSession();
  click(view, "sharpen-reads-leave");
  assert.deepEqual([reads(view), sends(view)], ["Reads only your text", "Enter sends only your text to Claude."]);
  click(view, "sharpen-reads-use");
  assert.equal(reads(view), "Reads the session “Sidebar speed”");
  click(view, "sharpen-reads-leave");
  // Another terminal has another session, which nobody left out.
  app.panes[0].terminal = "t2";
  app.live.t2 = { profile: "claude-default", id: ID("c") };
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads the session “Sidebar speed”");
  app.panes[0].terminal = "t1";
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads only your text");
  enter(view, "write a parser");
  await until(() => actions().includes("run"), "the run starts");
  assert.equal(requests()[0].session, null);
  Object.assign(app.entries[0], { state: "done", result: "Do it." });
  await idle();
  assert.equal(reads(view), "Reads the session “Sidebar speed”");
  assert.equal(text(find(view.render(cx), `reads-${app.entries[0].id}`)), "Reads only your text", "the thread goes on as it began");
});

test("a session that Sharpen cannot read gives the reason, and the prompt still goes", async () => {
  for (const [args, reason] of [
    [["grok"], "Sharpen cannot read Grok sessions, only those of Claude Code and Codex."],
    [["claude", { terminal: "box/t1" }], "This session is on box. Sharpen reads only sessions on this Mac."],
    [["claude", {}, {}], "Sharpen cannot tell which session this terminal has."],
  ]) {
    const view = await withSession(...args);
    assert.deepEqual([reads(view), sends(view)], [`Reads only your text. ${reason}`, "Enter sends only your text to Claude."]);
    assert.equal(find(view.render(cx), "sharpen-reads-leave"), undefined);
    enter(view, "next step");
    await until(() => actions().includes("run"), "the run starts");
    assert.equal(requests()[0].session, null);
    app.entries[0].state = "failed";
    await idle();
  }
});

test("with no session, a prompt reads the repo of the terminal", async () => {
  const view = await panel([], { ...agent("zsh", { program: { key: "zsh", name: "zsh", shell: true } }), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/tree": ["/src/shop/feat", "/src/shop/.git"] } });
  assert.deepEqual([reads(view), sends(view)], ["Reads the repo shop", "Enter sends the instructions, README and file names of shop and your text to Claude."]);
  enter(view, "add dark mode");
  await until(() => actions().includes("run"), "the run starts");
  assert.deepEqual([requests()[0].session, requests()[0].repo], [null, SHOP]);
  Object.assign(app.entries[0], { state: "failed", error: "No." });
  await idle();
  assert.equal(starting(view.render(cx), "sharpen-again-")[0].$accessibility_label, "Try again with Opus 5.6 · low, and send the instructions, README and file names of shop to Claude");
  app.panes[0].cwd = "/tree";
  assert.equal(reads(view), "Looking at this terminal…");
  enter(view, "too early");
  assert.deepEqual([Object.keys(app.files).length, view.draft.input.value()], [1, "too early"]);
  await idle();
  assert.equal(reads(view), "Reads the repo shop");
  // A folder with no repo, or on another machine.
  app.panes[0].cwd = "/elsewhere";
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads only your text");
  app.spaces[0].machine = "box";
  assert.equal(reads(view), "Reads only your text");
  await idle();
});

test("a prompt for a session also belongs to its repo", async () => {
  const view = await panel([], { ...agent(), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } });
  view.render(cx);
  await idle();
  view.render(cx);
  enter(view, "next step");
  await until(() => actions().includes("run"), "the run starts");
  assert.deepEqual([requests()[0].session, requests()[0].repo], [ORDERS, SHOP]);
  app.entries[0].state = "failed";
  await idle();
});

test("a refused prompt is never lost without a message", async () => {
  const view = await withSession();
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
  enter(view, "next step");
  view.draft.input.type("n", cx); // so the text cannot go back
  await idle();
  view.render(cx);
  await idle();
  assert.deepEqual([app.files, view.draft.input.value()], [{}, "n"]);
  assert.match(text(view.render(cx)), /› next step ✗ Sharpen could not start: This terminal has another session now\..* This prompt is not saved\. Copy it before you close Sharpen\./);
});

test("a run whose history cannot be read is not called unsent", async () => {
  const view = await panel(), { exec } = app;
  app.exec = async (...args) => { const reply = await exec(...args); if (args[1][2] === "run") app.broken = "list"; return reply; };
  enter(view, "do it");
  await idle();
  assert.match(text(view.render(cx)), /It broke Read again .*do it .*is sharpening…/);
  assert(!/not sent|could not start/.test(text(view.render(cx))));
  app.broken = null;
  Object.assign(app.entries[0], { state: "done", result: "Done." });
  click(view, "sharpen-retry");
  await idle();
  assert.match(text(view.render(cx)), /› do it • Done\./);
  assert.equal(view.threads().length, 1);
});

test("the repo is the one of the shown terminal, as it is now", async () => {
  const view = await panel([], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/two": ["/src/two", "/src/two/.git"] } });
  assert.equal(reads(view), "Reads the repo shop");
  // The keyboard is in the panel, and the user chose another tab.
  app.focused = { pane: "p" };
  app.panes.push({ pane: "q", terminal: "y", tab: "u", cwd: "/two", focused: true, title: "zsh", name: null });
  app.spaces[0].tabs = [{ id: "t", name: "1", named: false }, { id: "u", active: true, name: "2", named: false }];
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads the repo two");
  // A new repo in the same folder shows at the next opening.
  app.repos["/two"] = ["/two", "/two/.git"];
  view.repo.forget();
  view.render(cx);
  await idle();
  assert.equal(view.repo.found.repo.path, "/two/.git");
});

test("each space keeps its own text", async () => {
  const view = await panel();
  view.render(cx);
  await tick();
  view.draft.input.type("for the first", cx);
  const go = async (id) => { app.spaces = [{ id, active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }]; view.render(cx); await tick(); };
  await go("s2");
  assert.equal(view.draft.input.value(), "");
  view.draft.input.type("for the second", cx);
  await go("s");
  assert.equal(view.draft.input.value(), "for the first");
  // Enter before the next frame sends nothing to the other space.
  app.spaces = [{ id: "s2", active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }];
  view.draft.input.emit("submit", cx, {});
  assert.deepEqual([app.files, view.draft.input.value()], [{}, "for the second"]);
  assert.match(text(view.render(cx)), /The terminal changed, so nothing was sent/);
  await go("s");
  assert.equal(view.draft.input.value(), "for the first");
  // A text that could not be saved goes back to its own space.
  const wait = Promise.withResolvers();
  app.write = async () => wait.promise;
  view.draft.input.emit("submit", cx, {});
  await go("s2");
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(view.draft.input.value(), "for the second");
  await go("s");
  assert.equal(view.draft.input.value(), "for the first");
});

test("a session that starts is found a moment later", async () => {
  const next = Promise.withResolvers(), view = await panel([], agent("claude", {}, {}));
  app.pause = next.promise;
  view.render(cx);
  await until(() => app.sleeps.length, "the wait for another look");
  assert.match(reads(view), /cannot tell/);
  app.live.t1 = { profile: ORDERS.profile, id: ORDERS.id };
  next.resolve();
  await idle();
  assert.match(reads(view), /“Sidebar speed”/);
  assert(app.sleeps.every((ms) => ms === 2000));
  // It does not look forever.
  const other = await withSession("claude", {}, {});
  assert.equal(app.looks.length, 6);
  other.close();
});

test("a session with no reply yet is read after its first reply", async () => {
  for (const args of [["nvim"], ["zsh", { program: { key: "zsh", name: "zsh", shell: true } }]]) {
    const view = await withSession(...args);
    assert.deepEqual([reads(view), app.looks], ["Reads only your text", []]);
  }
  const view = await panel([], { ...agent(), unread: { [ORDERS.profile]: "This session has no reply to continue yet." } });
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads only your text. This session has no reply to continue yet.");
  // Its first reply changes the status, and then Sharpen can read it.
  app.unread = {};
  app.agents = [{ address: "t1", since: 2 }];
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Reads the session “Sidebar speed”");
});

test("Enter sends nothing if the terminal has another session than the one on screen", async () => {
  const view = await withSession();
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
  enter(view, "next step");
  await idle();
  assert.deepEqual([app.files, view.draft.input.value(), view.threads(), view.open.size], [{}, "next step", [], 0]);
  assert.match(text(view.render(cx)), /“next step” was not sent\. This terminal has another session now/);
  await idle();
  // The tab has a name of its own, so only the last prompt tells the two sessions apart.
  assert.match(sends(view), /“Sidebar speed”.*“prompt of d”/);
  view.draft.input.emit("submit", cx, {});
  await until(() => actions().includes("run"), "the run starts");
  assert.equal(requests()[0].session.id, ID("d"));
  app.entries[0].state = "failed";
  await idle();
});

test("Enter sends nothing if the terminal changed after the line was drawn", async () => {
  const view = await withSession();
  assert.match(reads(view), /“Sidebar speed”/);
  app.panes[0].program = { key: "zsh", name: "zsh", shell: true }; // the agent ended, with no new frame yet
  enter(view, "next step");
  await idle();
  assert.deepEqual([app.files, view.draft.input.value()], [{}, "next step"]);
  assert.match(text(view.render(cx)), /The terminal changed, so nothing was sent/);
});

test("a retry of a request that never started checks the session again", async () => {
  const view = await panel([], { ...agent(), write: async () => { throw Error("disk full"); } });
  view.render(cx);
  await idle();
  view.render(cx);
  enter(view, "next step");
  view.draft.input.type("n", cx); // so the text cannot go back
  await idle();
  app.write = async (path, value) => { app.files[path] = value; };
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") };
  click(view, starting(view.render(cx), "sharpen-again-")[0].$id);
  await idle();
  assert.deepEqual(app.files, {});
  assert.match(text(view.render(cx)), /next step ✗ Sharpen could not start: This terminal has another session now/);
  assert.equal(rows(view).length, 1, "the new try takes the place of the one that was not saved");
  await idle();
  assert.match(sends(view), /“prompt of d”/);
});

test("the result of a session goes only to that session, with no Enter", async () => {
  const view = await panel([entry(1, { result: "One.", session: ORDERS })], agent("claude", {}, { profile: ORDERS.profile, id: ID("e") }));
  const id = `sharpen-paste-${entry(1).id}`, other = { ...app.panes[0], pane: "q", terminal: "t9", tab: "u", focused: false };
  // It moved to another tab, and the shown terminal has another session.
  app.panes.push(other);
  app.terminals.push({ address: "t9", foreground: { pid: 9 } });
  app.live.t9 = { profile: ORDERS.profile, id: ORDERS.id };
  click(view, id);
  await idle();
  assert.deepEqual([app.commands, app.clipboard], [[["pane.focus", { pane: "q" }], ["terminal.paste"]], "One."]);
  // No terminal has it: the text is only copied.
  Object.assign(app, { commands: [], clipboard: null });
  delete app.live.t9;
  click(view, id);
  await idle();
  assert.deepEqual([app.commands, app.clipboard, app.notices.length], [[], "One.", 1]);
  assert.match(app.notices[0].body, /No open terminal has the session “Sidebar speed” now/);
});

test("a failed run keeps its prompt, and another try takes its place", async () => {
  const failed = entry(1, { state: "failed", error: "This Claude account is at its limit.", result: undefined, session: ORDERS });
  const view = await panel([failed]);
  assert.match(text(view.render(cx)), /✗ rough 1 14 Nov 2023 › rough 1 ✗ This Claude account is at its limit\. Try again Use GPT-6\.2-Sol Reads the session “Sidebar speed” × Delete$/);
  assert.equal(find(view.render(cx), `sharpen-again-${failed.id}`).$accessibility_label, "Try again with Opus 5.6 · low, and send the session “Sidebar speed” to Claude");
  click(view, `sharpen-other-${failed.id}`);
  await until(() => app.entries.length === 2, "the run starts");
  const [request] = requests();
  assert.deepEqual([request.prompt, request.tool, request.model, request.session, request.thread], ["rough 1", "codex", "gpt-6.2-sol", ORDERS, failed.id]);
  assert.equal(app.shared["workbench-sharpen.recent"][0].model, "gpt-6.2-sol", "the last choice stays");
  assert(!text(view.render(cx)).includes("at its limit"));
  Object.assign(app.entries[1], { state: "failed", error: "No again." });
  await idle();
  app.files = {};
  click(view, `sharpen-again-${app.entries[1].id}`);
  await until(() => app.entries.length === 3, "the next try");
  assert.deepEqual([requests()[0].model, requests()[0].thread], ["gpt-6.2-sol", failed.id]);
  Object.assign(app.entries[2], { state: "done", result: "At last." });
  await idle();
  assert.deepEqual([rows(view).length, starting(view.render(cx), "sharpen-error-").length], [1, 0]);
  view.close();
});

test("a run that cannot start keeps its prompt too", async () => {
  const view = await panel([], { write: async () => { throw Error("disk full"); } });
  view.draft.input.type("keep me", cx);
  view.draft.input.emit("submit", cx, {});
  await idle();
  assert.match(text(view.render(cx)), /“keep me” was not sent\. disk full/);
  assert.deepEqual([view.draft.input.value(), view.threads()], ["keep me", []], "the text is back in its field");
  app.broken = "list";
  view.refresh(cx);
  await idle();
  assert.match(text(view.render(cx)), /It broke Read again/);
});

test("a failed save leaves newer input alone", async () => {
  const wait = Promise.withResolvers();
  const view = await panel([], { write: async () => wait.promise });
  view.draft.input.type("first", cx);
  view.draft.input.emit("submit", cx, {});
  view.draft.input.type("second", cx);
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(view.draft.input.value(), "second");
  assert.match(text(view.render(cx)), /first ✗ Sharpen could not start: disk full This prompt is not saved/);
});

test("an invalid history folder cannot redirect a draft", async () => {
  const view = await panel([], { exec: async () => ({ code: 0, stdout: JSON.stringify({ folder: "/elsewhere", entries: [], groups: [] }) }) });
  view.draft.input.type("stay here", cx);
  view.draft.input.emit("submit", cx, {});
  await idle();
  assert.equal(view.draft.input.value(), "stay here");
  assert.deepEqual(app.files, {});
});

test("a text that was not sent goes back to its thread, also a closed one", async () => {
  const wait = Promise.withResolvers(), { id } = entry(1), view = await panel([entry(1)], { write: async () => wait.promise });
  goOn(view, id, "shorter");
  click(view, `row-${id}`);
  wait.reject(Error("disk full"));
  await idle();
  click(view, `row-${id}`);
  assert.deepEqual([field(view, id).value(), view.threads()[0].all.length], ["shorter", 1]);
});

test("a session that the user left out stays out in another try, also after a failure", async () => {
  // The follow-up failed with the session. Then the user leaves it out.
  const { id } = entry(1), failed = entry(2, { thread: id, session: ORDERS, repo: SHOP, state: "failed", error: "The text is too long for this model.", result: undefined });
  const view = await panel([entry(1, { session: ORDERS, repo: SHOP }), failed]);
  click(view, `reads-${id}-leave`);
  assert.deepEqual([app.keyboard, text(find(view.render(cx), `reads-${id}`))], [field(view, id), "Reads the repo shop"], "the keyboard is in the field, and not in a button that is gone");
  assert(!find(view.render(cx), `sharpen-again-${failed.id}`).$accessibility_label.includes("session"));
  // It stays so when the thread closes, and when a text could not be saved.
  click(view, `row-${id}`);
  click(view, `row-${id}`);
  const { write } = app;
  app.write = async () => { throw Error("disk full"); };
  goOn(view, id, "shorter");
  await idle();
  assert.deepEqual([field(view, id).value(), text(find(view.render(cx), `reads-${id}`))], ["shorter", "Reads the repo shop"]);
  assert.match(text(find(view.render(cx), "sharpen-problem")), /^“shorter” was not sent\. disk full$/);
  app.write = write;
  click(view, `sharpen-again-${failed.id}`);
  await until(() => requests().length, "the run starts");
  assert.deepEqual([requests()[0].session, requests()[0].repo], [null, SHOP]);
  app.entries.at(-1).state = "failed";
  await idle();
  // A thread with no result yet has the same way out.
  const lost = entry(3, { state: "failed", error: "Sharpen could not read the session.", result: undefined, session: ORDERS }), other = await panel([lost]);
  click(other, `reads-${lost.id}-leave`);
  click(other, `sharpen-again-${lost.id}`);
  await until(() => requests().length, "the run starts");
  assert.equal(requests()[0].session, null);
  app.entries.at(-1).state = "failed";
  await idle();
});

test("a new prompt that could not be saved still leaves out the session", async () => {
  const view = await withSession(), { write } = app;
  click(view, "sharpen-reads-leave");
  app.write = async () => { throw Error("disk full"); };
  enter(view, "secret work");
  await idle();
  assert.deepEqual([view.draft.input.value(), reads(view)], ["secret work", "Reads only your text"]);
  app.write = write;
  enter(view, "secret work");
  await until(() => requests().length, "the run starts");
  assert.equal(requests()[0].session, null);
  app.entries[0].state = "failed";
  await idle();
  assert.equal(reads(view), "Reads the session “Sidebar speed”", "only that prompt");
});

test("another window that deletes a thread does not delete the text in it", async () => {
  const view = await panel([entry(1), entry(2)]), { id } = entry(2);
  field(view, id).type("make it shorter", cx);
  field(view, id).focus();
  view.draft.input.type("mine", cx);
  app.entries = [entry(1)];
  view.refresh(cx);
  await idle();
  assert.deepEqual([view.draft.input.value(), app.keyboard === view.draft.input], ["mine\n\nmake it shorter", true]);
  assert.match(text(find(view.render(cx), "sharpen-problem")), /deleted elsewhere/);
});

test("the end of a run does not move the list under the text of another thread", async () => {
  const view = await panel([entry(1), entry(2)]);
  enter(view, "new");
  await until(() => app.entries.length === 3, "the run starts");
  field(view, entry(2).id).focus();
  view.render(cx);
  view.lines.shown = -1;
  Object.assign(app.entries[2], { state: "done", result: "x" });
  await idle();
  view.render(cx);
  assert.equal(view.lines.shown, -1);
});

test("another try of an old thread comes into view, and its line names the tool that it uses", async () => {
  const lost = entry(1, { state: "failed", error: "No.", result: undefined }), view = await panel([lost, entry(2), entry(3)]);
  view.setChoice({ tool: "codex", model: "gpt-6.2-sol", name: "GPT-6.2-Sol", effort: "low" }, cx);
  click(view, `row-${lost.id}`);
  assert.match(find(view.render(cx), `reads-${lost.id}`).$accessibility_label, /^Try again sends .* to Claude\./);
  view.lines.shown = 5;
  click(view, `sharpen-again-${lost.id}`);
  view.render(cx);
  assert.deepEqual([rows(view)[0], view.lines.shown], [lost.id, 0]);
  await until(() => app.entries.length === 4, "the run starts");
  app.entries.at(-1).state = "failed";
  await idle();
});

test("a message about a thread that the search hides is at the top", async () => {
  const view = await panel([entry(1), entry(2)], { write: async () => { throw Error("disk full"); } }), { id } = entry(2);
  goOn(view, id, "shorter");
  view.filter.input.type("rough 1", cx);
  await idle();
  assert.match(text(find(view.render(cx), "sharpen-new")), /“shorter” was not sent\. disk full/);
  view.filter.input.type("", cx);
  const tree = view.render(cx);
  assert(!find(find(tree, "sharpen-new"), "sharpen-problem") && find(tree, "sharpen-problem"));
});

test("the model menu gives the keyboard back to the field that had it", async () => {
  const view = await panel([entry(1)]);
  field(view, entry(1).id).focus();
  click(view, "sharpen-model");
  find(view.render(cx), "sharpen-menu").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, field(view, entry(1).id));
  // Not to a field that the search hides, or that lost the keyboard long ago.
  click(view, "sharpen-model");
  view.filter.input.type("nowhere", cx);
  find(view.render(cx), "sharpen-menu").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, view.draft.input);
  view.filter.input.type("", cx);
  field(view, entry(1).id).focus();
  field(view, entry(1).id).blur();
  view.draft.input.blur();
  view.typing = null;
  view.left.at -= 5000;
  click(view, "sharpen-model");
  find(view.render(cx), "sharpen-menu").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, view.draft.input);
  await idle();
});

test("Delete asks first, and deletes only that thread as it was then", async () => {
  const { id } = entry(1), other = entry(3, { prompt: "other" });
  const view = await panel([entry(1), entry(2, { thread: id }), other]);
  click(view, `row-${id}`);
  click(view, `sharpen-delete-${id}`);
  assert.match(text(find(view.render(cx), "sharpen-question")), /^Delete this thread\? Cancel Delete$/);
  click(view, "sharpen-keep");
  click(view, `sharpen-delete-${id}`);
  view.render(cx).$on_key_down({ key: "escape" }, cx);
  assert(!find(view.render(cx), "sharpen-delete") && !actions().includes("clear"));
  assert.deepEqual(app.commands, [], "Escape only takes back the question");
  click(view, `sharpen-delete-${id}`);
  const late = entry(4, { thread: id }); // a result of another window
  app.entries.push(late);
  await view.load();
  click(view, "sharpen-delete");
  await idle();
  assert.deepEqual([app.entries, actions().filter((a) => a === "clear").length], [[other, late], 1]);
  // No question and no button during a run.
  app.entries = [entry(5, { state: "running" })];
  view.refresh(cx);
  await until(() => view.entries.length === 1, "the run");
  assert.deepEqual([starting(view.render(cx), "sharpen-delete-"), view.open.size], [[], 1]);
  app.entries[0].state = "done";
  await idle();
});

test("the first choice is Opus at low, and the last choice stays", async () => {
  const view = await panel();
  const button = () => text(find(view.render(cx), "sharpen-model"));
  assert.equal(button(), "Opus 5.6 · low");
  click(view, "sharpen-model");
  assert.equal(app.keyboard, view.picker.input);
  let menu = find(view.render(cx), "sharpen-menu");
  assert.match(text(menu), /Recent Opus 5\.6 Selected All models Claude Code 2 Codex 1 Antigravity 1 Effort Low Medium High/);
  // Down to Codex, Enter opens the group, down and Enter pick its model.
  for (const key of ["down", "down"]) menu.$on_key_down({ key }, cx);
  view.picker.input.emit("submit", cx, {});
  menu = find(view.render(cx), "sharpen-menu");
  assert.match(text(menu), /Codex 1 GPT-6\.2-Sol Antigravity/);
  menu.$on_key_down({ key: "down" }, cx);
  view.picker.input.emit("submit", cx, {});
  assert.equal(button(), "GPT-6.2-Sol · low");
  assert.equal(app.keyboard, view.draft.input, "the composer has the keyboard again");
  // Search finds a model in a closed group. A model with no effort shows none.
  click(view, "sharpen-model");
  view.picker.input.type("anti neon", cx);
  menu = find(view.render(cx), "sharpen-menu");
  assert.match(text(menu), /^Neon \(Low\) Antigravity Effort/);
  view.picker.input.emit("submit", cx, {});
  assert.equal(button(), "Neon (Low)");
  click(view, "sharpen-model");
  assert(!text(find(view.render(cx), "sharpen-menu")).includes("Effort"));
  find(view.render(cx), "sharpen-menu").$on_key_down({ key: "escape" }, cx);
  assert.equal(find(view.render(cx), "sharpen-menu"), undefined);
  await idle();
  // Another panel, such as after a restart, has the same choice.
  const { shared } = app, again = await panel([], { shared });
  assert.equal(text(find(again.render(cx), "sharpen-model")), "Neon (Low)");
  click(again, "sharpen-model");
  click(again, "sharpen-row-1");
  click(again, "sharpen-model");
  click(again, "sharpen-effort-high");
  assert.equal(text(find(again.render(cx), "sharpen-model")), "GPT-6.2-Sol · high");
  await idle();
});

test("the cursor goes to the composer only when the user opens the panel", async () => {
  const view = await panel([], { shared: { "workbench-sharpen.opened": Date.now() - 60_000 } });
  view.render(cx);
  await idle();
  assert.equal(app.keyboard, null, "a restart leaves the keyboard in the terminal");
  openPanel("sharpen");
  assert.deepEqual(app.commands, [["layout.select", { stack: "panel-body", child: "sharpen" }], ["layout.show", { id: "panel" }]]);
  view.render(cx);
  await until(() => app.keyboard === view.draft.input, "the composer has the keyboard");
  app.keyboard = null;
  view.render(cx);
  await tick();
  assert.equal(app.keyboard, null, "once for each opening");
  app.send("focus");
  await until(() => app.keyboard === view.draft.input, "pane.go gives the keyboard");
  app.commands = [];
  view.render(cx).$on_key_down({ key: "escape" }, cx);
  assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }]], "Escape goes to the terminal");
  await idle();
});

test("each control has a name", async () => {
  const view = await panel([entry(1), entry(2, { state: "failed", error: "No." }), entry(3)]);
  click(view, "sharpen-model");
  const tree = view.render(cx), controls = all(tree).filter((node) => node.$on_click || node.$state);
  assert(controls.length > 10);
  for (const node of controls) assert(node.$accessibility_label, `${node.$id} has a label`);
  await idle();
});

test("Up and Down bring the earlier prompts of the list, and never replace what the user wrote", async () => {
  const view = await panel([entry(1), entry(2, { prompt: "twice\nlong" }), entry(3), entry(4, { prompt: "twice\nlong" }), entry(5), entry(6, { thread: entry(5).id, prompt: "shorter" })]);
  app.propagated = 0;
  const composer = () => all(view.render(cx)).find((node) => node.$on_action), go = (key) => { composer().$on_action[`workbench-sharpen.${key}`]({}, cx); return view.draft.input.value(); };
  assert.deepEqual(app.keys.map(({ keystroke, action, context }) => [keystroke, action, context]), [["up", "workbench-sharpen.up", "SharpenDraft > Input"], ["down", "workbench-sharpen.down", "SharpenDraft > Input"]]);
  assert.deepEqual([go("up"), go("down"), go("down"), app.propagated], ["rough 5", "", "", 1]);
  assert.deepEqual([go("up"), go("up"), go("up"), go("up"), go("up"), go("down")], ["rough 5", "twice\nlong", "rough 3", "rough 1", "rough 1", "rough 3"], "each prompt once");
  assert.equal(composer().$key_context, "SharpenDraft");
  // A changed text is the user's own, and so is a cursor that the user moved.
  view.draft.input.set_selected_range({ start: 2 });
  assert.deepEqual([go("up"), app.propagated], ["rough 3", 2]);
  view.draft.input.type("rough 3 and more", cx, 0);
  assert.deepEqual([go("up"), app.propagated, composer().$key_context], ["rough 3 and more", 3, undefined]);
  assert.ok(!actions().includes("run"), "a recall sends nothing");
  // Enter sends the recalled prompt, also with the line break of Enter at the cursor.
  view.draft.input.type("", cx);
  go("up");
  view.draft.input.type("\nrough 5", cx, 1);
  view.draft.input.emit("submit", cx, {});
  await until(() => actions().includes("run"), "the run starts");
  assert.deepEqual([requests()[0].prompt, view.draft.input.value()], ["rough 5", ""]);
  app.entries.at(-1).state = "failed";
  await idle();
});

test("a check starts no process", async () => {
  const view = await panel([], { checking: true });
  view.render(cx);
  assert.deepEqual([app.calls, app.tasks.size], [[], 0]);
});

test("a date, a title and the first words of a prompt are short", () => {
  const now = new Date(2026, 11, 25, 12, 0).getTime(), minute = 60_000, day = 24 * 60 * minute;
  assert.deepEqual([now - 5, now - 61 * minute, now - 13 * 60 * minute, now - 3 * day, now - 400 * day].map((at) => when(at, now)), ["Now", "10:59", "Yesterday", "22 Dec", "20 Nov 2025"]);
  assert.deepEqual([preview("a\n\n b", 9), preview("abc def", 4)], ["a b", "abc…"]);
  assert.deepEqual([{ title: "Fix it", result: "x" }, { result: "## Fix the bug", title: "" }, { result: "a b c d e f g h" }, { prompt: "x".repeat(70) }].map((e) => titleOf({ ...entry(1), ...e, ...(e.prompt && { result: undefined }) })), ["Fix it", "Fix the bug", "a b c d e f g…", `${"x".repeat(60)}…`]);
});

test("the text before Enter comes back without its line break", () => {
  assert.deepEqual([beforeEnter("ab\ncd", 3, "abcd"), beforeEnter("ab\ncd", 3, "ab\ncd"), beforeEnter("a\nb", 3, "a\n")], ["abcd", "ab\ncd", "a\nb"]);
  assert.deepEqual([beforeEnter("a \n  d", 5, "a b c d"), beforeEnter("a \nd", 3, "x b c d")], ["a b c d", "a \nd"], "in place of a selection, but not of another text");
});

test("a choice of a model from an older version or another tool still gives a model", () => {
  for (const bad of [undefined, null, "x", [], [{ tool: "claude" }], [null]]) assert.equal(label(choices(bad)[0], GROUPS), "Opus 5.6 · low");
  assert.deepEqual(withChoice({ ...OPUS, effort: "high" }, [OPUS]).map((c) => c.effort), ["high"]);
  assert.deepEqual([["xhigh"], ["medium", "low"], ["high"], []].map((efforts) => choose("codex", { id: "a", name: "A", efforts }, "high").effort), ["xhigh", "low", "high", ""]);
  assert.equal(otherChoice(OPUS, [OPUS, { tool: "agy", model: "neon-low", name: "old", effort: "" }], GROUPS).name, "Neon (Low)", "a recent model of another tool comes first");
  assert.equal(otherChoice(OPUS, [OPUS], []), undefined);
  assert.deepEqual(pickerRows([], [OPUS], "", null), []);
});

test("the entries make threads", () => {
  const first = entry(1, { state: "failed", result: undefined, title: undefined }), again = entry(2, { thread: first.id, prompt: "rough 1", title: "Fix it" }), more = entry(3, { thread: first.id, title: "More" }), other = entry(2.5);
  const [one, two, ...none] = threadsOf([more, other, first, again]);
  assert.deepEqual([one.id, one.title, one.all.length, one.turns.map(({ at }) => at), one.results, one.last, none], [first.id, "Fix it", 3, [again.at, more.at], 2, more, []]);
  assert.deepEqual([two.id, two.results], [other.id, 1]);
  assert.deepEqual(threadsOf([]), []);
});

test("the text to select is exactly the text", () => {
  for (const some of ["# A\n\n\n- `b` *c* <b>&amp; &#32;\n    in\tdent  \n\t1. d\\", "a\\\nb", "www.example.com a@b.co https://x.y/_z_", "“ü” 🦓\u00a0"]) assert.equal(seen(exactly(some)), some.trimEnd());
  assert.equal(exactly("\n\n  a\r\nb \n"), "&#32;&#32;a\\\nb");
  // Each mark is written so that Markdown does not use it, and no line is empty, which would end the paragraph.
  assert.equal(exactly("*a*\n\n_b"), "\\*a\\*\\\n\\\n\\_b");
});
