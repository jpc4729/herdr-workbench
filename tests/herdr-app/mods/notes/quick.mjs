#!/usr/bin/env node
// The card beside the Sharpen button and a hold of that button, which sharpen the text in the terminal.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawsAsHerdr, find, text, until } from "../../support/herdr.mjs";
import { COLORS, app, block, cx, railButtons } from "../../support/notes.mjs";

const { default: Sharpen } = await import("../../../../herdr-app/mods/sharpen/main.js");
drawsAsHerdr(Sharpen);

/** A rail beside a terminal with a session, and a fake Sharpen helper. `states` are what a run says, one after the other.
 * Each command and each sleep takes real time, so a run that does not wait for an answer does not get it. */
function typed(tool = "claude", { program = {}, pane = {}, states = [{ state: "done" }], broken = {}, repo = true } = {}) {
  const live = { profile: "claude-default", id: "aaaaaaaa-0000-4000-8000-000000000001" }, name = { claude: "Claude Code", grok: "Grok" }[tool] ?? tool;
  Object.assign(app, {
    pane: { ...app.pane, terminal: "t1", title: "Orders", name: null, status: "idle", program: { key: tool, name, shell: false, agent: true, ...program }, ...pane },
    terminals: [{ address: "t1", foreground: { pid: 77 } }], calls: [], files: {}, live, repo, readable: true, hold: null,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    write: async (path, value, expected) => { assert.equal(expected, null); app.files[path] = JSON.parse(value); },
    exec: async (cmd, args) => {
      await new Promise((resolve) => setTimeout(resolve, 3));
      if (cmd === "git") return app.repo ? { code: 0, stdout: "/src/shop/main\n/src/shop/.git\n", stderr: "" } : { code: 128, stdout: "", stderr: "" };
      if (cmd.endsWith("/workbench-search")) return { code: 0, stdout: JSON.stringify({ live: [{ terminal: "t1", ...app.live }] }), stderr: "" };
      const action = args[2];
      app.calls.push(action);
      if (action === "run") await app.hold;
      if (broken[action] === "once") { delete broken[action]; return { code: 1, stdout: "", stderr: "busy" }; }
      if (broken[action]) return { code: 1, stdout: "", stderr: broken[action] };
      const said = { session: app.readable ? { readable: true, reason: "", last: "fix it" } : { readable: false, reason: "This session has no reply to continue yet.", last: "" }, state: action === "state" && { error: "", kept: "", ...states.length > 1 ? states.shift() : states[0] } }[action];
      return { code: 0, stdout: action === "folder" ? "/history\n" : said ? JSON.stringify(said) : "", stderr: "" };
    },
  });
  const rail = block("rail");
  const draw = () => rail.render(cx), card = () => text(find(draw(), "quick-sharpen-menu"));
  const hover = async () => { find(draw(), "quick-sharpen-spot").$on_hover(true, cx); await looked(card); };
  return { rail, draw, card, hover, press: () => find(draw(), "quick-sharpen").$on_click({}, cx) };
}
async function looked(card) {
  for (let i = 0; i < 100 && /Looking/.test(card()); i++) await new Promise((resolve) => setTimeout(resolve, 2));
}

/** The Sharpen panel beside `typed`. Its helper lists the files of the runs, with the text that it took. */
async function sharpenPanel() {
  const { exec } = app, folder = `${app.home}/state/workbench/sharpen`;
  app.exec = async (cmd, args, options) => {
    if (args[2] === "models") return { code: 0, stdout: JSON.stringify({ groups: [] }), stderr: "" };
    if (args[2] !== "list") return exec(cmd, args, options);
    const entries = Object.entries(app.files).map(([path, entry]) => ({ ...entry, id: path.slice(9, -5), at: Date.now(), state: "done", prompt: "fix login pls", result: "Fix the login bug.", title: "Fix login" }));
    return { code: 0, stdout: JSON.stringify({ folder, entries }), stderr: "" };
  };
  const own = { ...cx, bind_keys() {}, spawn(fn) { fn(own); }, timer: { after(_ms, fn) { setImmediate(() => fn(own)); } } };
  const view = new Sharpen();
  view.init({}, own);
  const shows = () => text(view.render(own));
  await until(() => /No prompts yet/.test(shows()) && view.composer.source.found.state === "ready");
  return { shows, close: () => view.close() };
}

/** What a pointer does on the Sharpen icon. As in Herdr, a release on it also clicks, after the window has seen it. */
function pointer(draw) {
  const bounds = { x: 0, y: 0, width: 28, height: 28 }, on = { local_position: { x: 9, y: 9 }, bounds }, off = { local_position: { x: -9, y: 9 }, bounds };
  const spot = () => find(draw(), "quick-sharpen-spot"), icon = () => find(draw(), "panel-sharpen");
  return {
    down() { icon().$on_mouse_down.left(on, cx); },
    move(there = true, pressed_button = "left") { spot().$on_window_mouse_move({ ...there ? on : off, pressed_button }, cx); },
    up(there = true) { spot().$on_window_mouse_up.left(there ? on : off, cx); if (there) icon().$on_click({}, cx); },
    click() { icon().$on_click({}, cx); }, // also Enter on the icon
    /** The time of a hold goes by. */
    wait() { for (const timer of [...app.timers]) { assert.ok(timer.ms >= 700 && timer.ms <= 1300, "about a second"); app.timers.delete(timer); timer.run(cx); } },
  };
}
const panelOpened = () => app.runs.some(([name, args]) => name === "layout.select" && args.child === "sharpen");

test("one Sharpen icon opens the panel, and its card sharpens the text in the terminal", async () => {
  const { rail, draw, card, hover, press } = typed("claude", { states: [{ state: "running" }, { state: "done" }] });
  const dot = () => find(draw(), "panel-sharpen").kids.some((el) => el.$bg === COLORS.accent);
  assert.equal(railButtons(rail).filter((el) => /sharpen/i.test(el.$accessibility_label)).length, 1);
  find(draw(), "panel-sharpen").$on_click({}, cx);
  assert.ok(app.runs.some(([name, args]) => name === "layout.select" && args.child === "sharpen"), "a click still opens the panel");
  assert.deepEqual(app.calls, [], "nothing looks at the session before the pointer is there");
  await hover();
  assert.match(card(), /^Sharpen Uses Claude Code with your text and the session “Orders”\. .*Nothing presses Enter\. Sharpen what I typed Click the icon to open Sharpen, or hold it for a second to sharpen at once\.$/);
  assert.deepEqual(app.calls, ["session"]);
  app.runs.length = 0;
  press();
  assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "Enter goes to the terminal, and not to the card");
  assert.ok(dot(), "the icon shows the run");
  assert.equal(find(draw(), "panel-sharpen").$accessibility_label, "Sharpen, a run is active", "also to a screen reader");
  assert.match(card(), /Reading your text…/);
  await until(() => !rail.block.quick.running.size);
  const [[path, request]] = Object.entries(app.files);
  assert.match(path, /^\/history\/\d{13}-[0-9a-f]{8}\.json$/);
  assert.deepEqual(request, {
    state: "queued", prompt: "", tool: "claude", model: "opus", name: "Opus", effort: "low",
    session: { ...app.live, name: "Orders" }, repo: { path: "/src/shop/.git", root: "/src/shop/main", name: "shop" }, draft: { terminal: "t1", tool: "claude", pid: 77 },
  });
  assert.deepEqual(app.calls, ["session", "folder", "run", "state", "state"]);
  assert.deepEqual([app.notices, dot(), find(draw(), "panel-sharpen").$accessibility_label], [[], false, "Sharpen"], "the user sees the new text, so nothing more is said");
  assert.match(app.shared["workbench-sharpen.changed"], /done$/, "an open panel reads the history again");
});

test("the card says what goes where for a tool with no readable session, and why a click does nothing", async () => {
  const grok = typed("grok");
  await grok.hover();
  assert.match(grok.card(), /Uses Claude Code with your text and the instructions, README and file names of shop/);
  const outside = typed("antigravity", { repo: false });
  await outside.hover();
  assert.match(outside.card(), /Uses Claude Code with your text alone/);
  outside.press();
  await until(() => !outside.rail.block.quick.running.size);
  assert.equal(Object.values(app.files)[0].draft.tool, "agy");
  for (const [tool, more, why] of [
    ["zsh", { program: { shell: true } }, /has no Claude Code, Codex, Grok or Antigravity/], ["nvim", {}, /has no Claude Code/],
    ["claude", { pane: { status: "blocked" } }, /Claude Code waits for your answer/], ["claude", { pane: { terminal: "box/t1" } }, /Sharpen works only on this Mac/],
  ]) {
    const { rail, draw, card } = typed(tool, more);
    if (more.pane?.terminal) app.terminals[0].address = more.pane.terminal;
    assert.match(card(), why);
    const button = find(draw(), "quick-sharpen");
    assert.ok(button.$disabled && !("$on_click" in button));
    app.notices.length = 0;
    app.send("sharpen-typed");
    await until(() => app.notices.length);
    assert.match(app.notices[0].body, why);
    assert.deepEqual([app.calls, app.files, rail.block.quick.running.size], [[], {}, 0]);
  }
});

test("a run that did not replace the text says so, and Stop ends one", async () => {
  /** @param {object} options */
  const run = async (options, during = () => {}) => {
    const quick = typed("claude", options);
    await quick.hover();
    app.notices.length = 0;
    quick.press();
    assert.equal(quick.rail.block.quick.running.size, 1);
    await during(quick);
    await until(() => !quick.rail.block.quick.running.size);
    return app.notices.map(({ level, title, body, action }) => [level, title, body, action?.name]);
  };
  const open = "workbench-notes.sharpen";
  assert.deepEqual(await run({ broken: { run: "Trace\nThe input box of this terminal is empty." } }), [["error", "Cannot sharpen your text", "The input box of this terminal is empty.", undefined]]);
  assert.deepEqual(await run({ states: [{ state: "done", kept: "The text is not the same." }] }), [["warning", "The sharpened prompt is in Sharpen", "The text is not the same.", open]]);
  assert.deepEqual(await run({ states: [{ state: "failed", error: "No quota." }] }), [["error", "Cannot sharpen your text", "No quota. Your text stays in “Orders”.", open]]);
  assert.deepEqual(await run({ broken: { state: "once" } }), [], "a check that fails once does not end the run");
  const [[, , lost]] = await run({ broken: { state: "Trace\nno answer" } });
  assert.match(lost, /the run can still end\. Look in Sharpen\. no answer/);
  // The user is in another terminal at the end.
  const away = [{ state: "running" }];
  assert.deepEqual(await run({ states: away }, async () => {
    await until(() => app.calls.includes("state"));
    app.pane = { ...app.pane, terminal: "t2" };
    away[0] = { state: "done" };
  }), [["success", "Your text is sharpened", "Read it in “Orders”, then press Enter.", undefined]]);
  const states = [{ state: "running" }];
  assert.deepEqual(await run({ states }, async ({ card, press }) => {
    await until(() => /Stop sharpening/.test(card()));
    press();
    await until(() => app.calls.includes("stop"));
    states[0] = { state: "failed", error: "You stopped this run." };
  }), []);
  // /clear between the look and the click.
  const other = typed();
  await other.hover();
  app.live = { ...app.live, id: "bbbbbbbb-0000-4000-8000-000000000001" };
  other.press();
  await until(() => !other.rail.block.quick.running.size);
  assert.match(app.notices.at(-1).body, /another session now, so nothing was sent/);
  assert.deepEqual(app.files, {});
});

test("the command looks again at each run, waits for the answer and says what the run sends", async () => {
  const { rail } = typed("claude", { repo: false });
  app.readable = false;
  /** One use of the command: the request and the only notice. */
  const use = async () => {
    Object.assign(app, { files: {}, notices: [] });
    app.send("sharpen-typed");
    await until(() => Object.keys(app.files).length && !rail.block.quick.running.size);
    const [{ session, repo }] = Object.values(app.files);
    assert.equal(app.notices.length, 1);
    assert.deepEqual([app.notices[0].level, app.notices[0].title], ["info", "Sharpening your text with Claude Code"]);
    return [session?.name, repo?.name, app.notices[0].body];
  };
  const [none, outside, said] = await use();
  assert.deepEqual([none, outside], [undefined, undefined]);
  assert.match(said, /^Uses Claude Code with your text alone\./);
  app.repo = true; // git init, in the same folder
  const [, repo, more] = await use();
  assert.equal(repo, "shop");
  assert.match(more, /^Uses Claude Code with your text and the instructions, README and file names of shop\./);
  app.readable = true; // the agent answers
  const [session, , all] = await use();
  assert.equal(session, "Orders");
  assert.match(all, /^Uses Claude Code with your text and the session “Orders”\./);
});

test("the card, a click and the command read the same as a new prompt in the panel", async () => {
  const run = async ({ rail }, start) => {
    Object.assign(app, { files: {}, notices: [] });
    start();
    await until(() => Object.keys(app.files).length && !rail.block.quick.running.size);
    const [{ session, repo }] = Object.values(app.files);
    return [session?.name, repo?.name];
  };
  for (const [tool, more, readable, says, reads] of [
    ["claude", {}, true, /and the session “Orders”/, ["Orders", "shop"]], ["claude", {}, false, /and the instructions, README and file names of shop/, [undefined, "shop"]],
    ["claude", { repo: false }, false, /with your text alone/, [undefined, undefined]], ["grok", {}, true, /file names of shop/, [undefined, "shop"]], ["grok", { repo: false }, true, /with your text alone/, [undefined, undefined]],
  ]) {
    const quick = typed(tool, more), panel = new Sharpen(), at = `${tool} ${reads}`;
    app.readable = readable;
    panel.init({}, { ...cx, bind_keys() {}, spawn() {} }); // without its reads of the history
    await quick.hover();
    panel.composer.look(cx);
    await until(() => !panel.composer.reads().looking && !quick.rail.block.quick.reads().looking, "both looked");
    const { session, repo } = panel.composer.reads();
    assert.deepEqual([session?.name, repo?.name], reads, at);
    assert.match(quick.card(), says, at);
    assert.deepEqual(await run(quick, quick.press), reads, at);
    assert.deepEqual(await run(quick, () => app.send("sharpen-typed")), reads, `${at}, the command`);
  }
});

test("the card sends nothing before it says what, also when the pointer comes back", async () => {
  const { draw, card, hover, press, rail } = typed("claude", { repo: false });
  app.readable = false;
  await hover();
  assert.match(card(), /Uses Claude Code with your text alone/);
  find(draw(), "quick-sharpen-spot").$on_hover(false, cx);
  app.readable = app.repo = true;
  find(draw(), "quick-sharpen-spot").$on_hover(true, cx);
  assert.match(card(), /Looking at this terminal…/);
  const button = find(draw(), "quick-sharpen");
  assert.ok(button.$disabled && !("$on_click" in button));
  await looked(card);
  assert.match(card(), /and the session “Orders”/);
  press();
  await until(() => !rail.block.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, "Orders");
  assert.deepEqual(app.notices, [], "the card said it");
});

test("a card from before a switch to another terminal sends nothing", async () => {
  const { draw, card, hover, press, rail } = typed();
  await hover();
  find(draw(), "quick-sharpen-spot").$on_hover(false, cx); // the pointer is on the card now
  app.pane = { ...app.pane, terminal: "t2", title: "Payroll" };
  app.terminals[0] = { ...app.terminals[0], address: "t2", name: "Payroll" };
  app.live = { ...app.live, id: "bbbbbbbb-0000-4000-8000-000000000001" };
  assert.match(card(), /and the session “Orders”/);
  press();
  await until(() => !rail.block.quick.running.size);
  assert.match(app.notices.at(-1).body, /nothing was sent/);
  assert.deepEqual(app.files, {});
  const now = /and the session “([^”]+)”/.exec(card())[1];
  assert.notEqual(now, "Orders", "the card says the new one");
  press();
  await until(() => !rail.block.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, now);
});

test("the command during a run says so and offers to stop it, also from another terminal", async () => {
  const states = [{ state: "running" }], { rail } = typed("grok", { states }), { quick } = rail.block;
  const send = async (command) => { app.notices.length = 0; app.send(command); await until(() => app.notices.length || app.calls.includes("stop")); return app.notices; };
  assert.equal((await send("sharpen-stop"))[0].body, "Sharpen has no run in this terminal.");
  const hold = Promise.withResolvers();
  app.hold = hold.promise; // the helper reads the text
  app.send("sharpen-typed");
  await until(() => app.calls.includes("run"));
  const [early] = await send("sharpen-typed");
  assert.deepEqual([early.title, early.body, early.action], ["Sharpen already runs in “Orders”", "It reads your text now.", undefined]);
  assert.match((await send("sharpen-stop"))[0].body, /still reads your text/);
  hold.resolve();
  await until(() => app.calls.includes("state"));
  app.pane = { ...app.pane, status: "blocked" }; // the run is still there to stop
  const [again] = await send("sharpen-typed");
  assert.deepEqual([again.title, again.action], ["Sharpen already runs in “Orders”", { name: "workbench-notes.sharpen-stop:t1" }]);
  assert.match(again.body, /Click to stop it, or choose “Sharpen: Stop” in the command palette/);
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  const terminal = app.pane;
  app.pane = { ...terminal, terminal: "t2" };
  assert.deepEqual(await send(again.action.name.split(".")[1]), []);
  assert.ok(app.calls.includes("stop"));
  app.pane = terminal;
  app.calls.length = 0;
  assert.deepEqual(await send("sharpen-stop"), [], "the palette stops the one of this terminal");
  assert.ok(app.calls.includes("stop"));
  states[0] = { state: "failed", error: "You stopped this run." };
  await until(() => !quick.running.size);
});

test("a hold of the Sharpen icon sharpens the text at once, does not open the panel, and is in its history", async () => {
  const { rail, draw } = typed("claude", { states: [{ state: "running" }, { state: "done" }] }), mouse = pointer(draw), panel = await sharpenPanel();
  app.calls.length = 0;
  mouse.down();
  mouse.move(); // a hand is not still
  assert.equal(rail.block.quick.running.size, 0);
  mouse.wait();
  assert.equal(rail.block.quick.running.size, 1, "before the release");
  await until(() => app.calls.includes("run"));
  mouse.up();
  await until(() => !rail.block.quick.running.size);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "no panel opens, and Enter goes to the terminal again");
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  assert.deepEqual(app.notices.map(({ title }) => title), ["Sharpening your text with Claude Code"], "a hold can come before the card, so a notice says what it uses");
  assert.match(app.notices[0].body, /^Uses Claude Code with your text and the session “Orders”\./);
  assert.deepEqual(Object.values(app.files)[0].draft, { terminal: "t1", tool: "claude", pid: 77 }, "the result takes the place of the text there");
  await until(() => /fix login pls .*Fix the login bug\./.test(panel.shows()), "the open panel shows the run");
  panel.close();
  mouse.down();
  mouse.up();
  assert.ok(panelOpened(), "the next click opens the panel");
});

test("a click, or a press that leaves the Sharpen icon, sharpens nothing", async () => {
  const { rail, draw } = typed(), mouse = pointer(draw);
  mouse.down();
  mouse.up();
  assert.ok(panelOpened());
  for (const end of [() => mouse.move(false), () => mouse.up(false), () => mouse.move(true, null)]) {
    app.runs.length = 0;
    mouse.down();
    end();
    assert.equal(app.timers.size, 0);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "Enter goes to the terminal again");
    mouse.move(false, null);
    assert.equal(app.runs.length, 1, "a later move takes the keyboard from nothing");
  }
  mouse.down();
  await rail.close();
  assert.equal(app.timers.size, 0, "nothing runs after the rail closes");
  assert.deepEqual([app.calls, app.files, app.notices, rail.block.quick.running.size], [[], {}, [], 0]);
});

test("a hold that ends outside the icon does not take the next click, and one during a run starts no second one", async () => {
  const states = [{ state: "running" }], { rail, draw } = typed("claude", { states }), mouse = pointer(draw);
  mouse.down();
  mouse.wait();
  mouse.up(false);
  await until(() => app.calls.includes("state"));
  mouse.click();
  assert.ok(panelOpened());
  app.notices.length = 0;
  mouse.down();
  mouse.wait();
  assert.deepEqual(app.notices.map(({ title }) => title), ["Sharpen already runs in “Orders”"]);
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  states[0] = { state: "done" };
  await until(() => !rail.block.quick.running.size);
});
