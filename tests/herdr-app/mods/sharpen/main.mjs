#!/usr/bin/env node
// The panel around the threads: its keyboard, its new prompt in each space, its models, and the way of a result to a terminal.
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, find, text } from "../../support/herdr.mjs";
import { GROUPS, ID, ORDERS, actions, agent, app, click, cx, draft, drawn, enter, entry, field, idle, opened, panel, press, reads, requests, rows, says, sends, starting, tick, until, withSession } from "./support/host.mjs";

const { openPanel } = await import("../../../../herdr-app/shared/window/layout/panels.js");

test("the cursor goes to the composer only when the user opens the panel", async () => {
  const view = await panel([], { shared: { "workbench-sharpen.opened": Date.now() - 60_000 } });
  view.render(cx);
  await idle();
  assert.equal(app.keyboard, null, "a restart leaves the keyboard in the terminal");
  Object.assign(app.layout, { hidden: true }).children[0].active = "files";
  openPanel("sharpen");
  assert.deepEqual(app.commands, [["layout.select", { stack: "panel-body", child: "sharpen" }], ["layout.show", { id: "panel" }]]);
  view.render(cx);
  await until(() => app.keyboard === draft(view), "the composer has the keyboard");
  app.keyboard = null;
  view.render(cx);
  await tick();
  assert.equal(app.keyboard, null, "once for each opening");
  app.send("focus");
  await until(() => app.keyboard === draft(view), "pane.go gives the keyboard");
  app.commands = [];
  press(view, "escape");
  assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }]], "Escape goes to the terminal");
  await idle();
});

test("each opening reads the prompts and the terminal again, and the last message goes", async () => {
  const open = async (view) => {
    openPanel("sharpen");
    view.render(cx);
    await tick();
    view.render(cx);
    await idle();
  };
  const view = await panel([], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } }), seen = () => [Boolean(drawn(view, "sharpen-problem")), rows(view), reads(view)];
  enter(view, "x".repeat(50_001));
  assert.deepEqual(seen(), [true, [], "shop"]);
  app.entries = [entry(1)]; // of another window
  app.repos["/repo"] = ["/src/two", "/src/two/.git"];
  await open(view);
  assert.deepEqual(seen(), [false, [entry(1).id], "two"]);
  const agents = await withSession();
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /resume, which gives no sign
  await open(agents);
  assert.match(sends(agents), /“prompt of d”/);
  // The first opening has one look at each, and not another one after its first frame.
  opened([], { ...agent(), shared: { "workbench-sharpen.opened": Date.now() } });
  await idle();
  assert.deepEqual([actions().filter((action) => action === "list").length, app.looks.length], [1, 1]);
});

test("a text has the keys, then the list, and what neither uses goes on", async () => {
  const view = await panel([entry(1), entry(2)]), marked = () => starting(view.render(cx), "row-").filter(({ $bg }) => $bg === "selected").map(({ $id }) => $id);
  draft(view).focus();
  assert.deepEqual([press(view, "down"), marked()], [false, []], "the arrows move the cursor of the text");
  draft(view).blur();
  view.filter.input.focus();
  view.filter.input.type("sharp", cx);
  assert.deepEqual([press(view, "a", { key_char: "a" }), marked()], [false, [`row-${entry(2).id}`]], "the search gets the letter");
  press(view, "escape");
  assert.deepEqual([marked(), press(view, "end"), marked(), press(view, "f5")], [[`row-${entry(2).id}`], true, [`row-${entry(1).id}`], false]);
  app.panes = [];
  draft(view).focus();
  assert.deepEqual([press(view, "escape"), app.keyboard], [true, null], "with no terminal, Escape only leaves the text");
});

test("the border of a field says that it has the keyboard", async () => {
  const view = await panel([entry(1)]), borders = () => ["sharpen-draft", `field-${entry(1).id}`].map((id) => drawn(view, id).$border_color);
  assert.deepEqual(borders(), ["muted", "muted"]);
  draft(view).focus();
  assert.deepEqual(borders(), ["accent", "muted"]);
  field(view, entry(1).id).focus();
  assert.deepEqual(borders(), ["muted", "accent"]);
  // Another field takes nothing from it, also if it tells its loss later or closes.
  const old = field(view, entry(1).id);
  draft(view).focus();
  old.emit("blur", cx);
  click(view, `row-${entry(1).id}`);
  assert.equal(drawn(view, "sharpen-draft").$border_color, "accent");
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
  const composer = () => all(view.render(cx)).find((node) => node.$on_action);
  const go = async (key) => { composer().$on_action[`SharpenDraft.${key}`]({}, cx); await tick(); return draft(view).value(); };
  assert.deepEqual(app.keys.map(({ keystroke, action, context }) => [keystroke, action, context]), [["up", "SharpenDraft.up", "SharpenDraft > Input"], ["down", "SharpenDraft.down", "SharpenDraft > Input"]]);
  assert.deepEqual([await go("up"), await go("down"), await go("down"), app.propagated], ["rough 5", "", "", 1]);
  assert.deepEqual([await go("up"), await go("up"), await go("up"), await go("up"), await go("up"), await go("down")], ["rough 5", "twice\nlong", "rough 3", "rough 1", "rough 1", "rough 3"], "each prompt once");
  assert.equal(composer().$key_context, "SharpenDraft");
  // A changed text is the user's own, and so is a cursor that the user moved.
  draft(view).set_selected_range({ start: 2 });
  assert.deepEqual([await go("up"), app.propagated], ["rough 3", 2]);
  draft(view).type("rough 3 and more", cx, 0);
  assert.deepEqual([await go("up"), app.propagated, composer().$key_context], ["rough 3 and more", 3, undefined]);
  assert.ok(!actions().includes("run"), "a recall sends nothing");
  // Enter sends the recalled prompt, also with the line break of Enter at the cursor.
  draft(view).type("", cx);
  await go("up");
  draft(view).type("\nrough 5", cx, 1);
  draft(view).emit("submit", cx, {});
  await until(() => actions().includes("run"), "the run starts");
  assert.deepEqual([requests()[0].prompt, draft(view).value()], ["rough 5", ""]);
  app.entries.at(-1).state = "failed";
  await idle();
});

test("each space keeps its own text", async () => {
  const view = await panel();
  view.render(cx);
  await tick();
  draft(view).type("for the first", cx);
  const go = async (id) => { app.spaces = [{ id, active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }]; view.render(cx); await tick(); view.render(cx); };
  await go("s2");
  assert.equal(draft(view).value(), "");
  draft(view).type("for the second", cx);
  await go("s");
  assert.equal(draft(view).value(), "for the first");
  // Enter before the text of the other space is there sends nothing.
  app.spaces = [{ id: "s2", active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }];
  view.render(cx);
  draft(view).emit("submit", cx, {});
  await tick();
  assert.deepEqual([app.files, draft(view).value()], [{}, "for the second"]);
  assert.match(says(view, "sharpen-problem"), /The terminal changed, so nothing was sent/);
  await go("s");
  assert.deepEqual([draft(view).value(), drawn(view, "sharpen-problem")], ["for the first", undefined]);
  // A text that could not be saved goes back to its own space.
  const wait = Promise.withResolvers();
  app.write = async () => wait.promise;
  draft(view).emit("submit", cx, {});
  await go("s2");
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(draft(view).value(), "for the second");
  await go("s");
  assert.equal(draft(view).value(), "for the first");
});

test("the first choice is Opus at low, and the last choice stays", async () => {
  const view = await panel(), button = (panel = view) => says(panel, "sharpen-model"), menu = (panel = view) => drawn(panel, "dropdown");
  const press = (key) => menu().$on_key_down({ key, modifiers: {} }, cx), choose = () => view.picker.input.emit("submit", cx, {});
  assert.equal(button(), "Opus 5.6 · Low");
  click(view, "sharpen-model");
  assert.equal(app.keyboard, view.picker.input);
  assert.equal(text(menu()), "Claude Code Opus 5.6 Haiku 5.5 Codex GPT-6.2-Sol Antigravity Neon (Low) Effort Low Medium Extra high", "all models, below their tools");
  const chosen = () => all(menu()).filter(({ $role, $accessibility_label }) => $role === "menu_item" && /chosen/.test($accessibility_label)).map((item) => item.$accessibility_label);
  assert.deepEqual(chosen(), ["Opus 5.6, chosen"]);
  for (const key of ["down", "down"]) press(key);
  choose();
  assert.equal(button(), "GPT-6.2-Sol · Low");
  assert.equal(app.keyboard, draft(view), "the composer has the keyboard again");
  // The next time, the recent models are first. A search finds a model by its name and its tool.
  click(view, "sharpen-model");
  assert.match(text(menu()), /^Recent GPT-6\.2-Sol Codex Opus 5\.6 Claude Code Claude Code Opus 5\.6/);
  view.picker.input.type("anti neon", cx);
  assert.match(text(menu()), /^Neon \(Low\) Antigravity Effort/);
  view.picker.input.type("zzz", cx);
  assert.match(text(menu()), /^Nothing here has “zzz”\./);
  view.picker.input.type("neon", cx);
  choose();
  assert.equal(button(), "Neon (Low)");
  // A model with no effort shows none.
  click(view, "sharpen-model");
  assert(!text(menu()).includes("Effort"));
  press("escape");
  assert.equal(menu(), undefined);
  await idle();
  // Another panel, such as after a restart, has the same choice.
  const { shared } = app, again = await panel([], { shared });
  assert.equal(button(again), "Neon (Low)");
  click(again, "sharpen-model");
  all(menu(again)).find((item) => item.$accessibility_label === "GPT-6.2-Sol, Codex").$on_click({}, cx);
  click(again, "sharpen-model");
  all(menu(again)).find((item) => item.$accessibility_label === "High").$on_change(true, cx);
  assert.equal(button(again), "GPT-6.2-Sol · High");
  assert(menu(again), "the menu stays open for the effort");
  await idle();
});

test("the model menu asks for the models again, and says so", async () => {
  const view = await panel([], { groups: [] }), menu = () => text(drawn(view, "dropdown")), programs = () => actions().filter((action) => action === "models").length;
  app.groups = GROUPS;
  click(view, "sharpen-model");
  assert.deepEqual([menu(), says(view, "sharpen-model")], ["Loading models…", "Opus · Low"]);
  click(view, "sharpen-model");
  click(view, "sharpen-model");
  assert.equal(programs(), 2, "one at a time");
  await idle();
  assert.match(menu(), /^Claude Code Opus 5\.6 Haiku 5\.5 Codex/);
  assert.equal(says(view, "sharpen-model"), "Opus 5.6 · Low");
  click(view, "sharpen-model");
  assert.equal(programs(), 2, "the end of the menu asks for nothing");
});

test("the model menu gives the keyboard back to the field that had it", async () => {
  const view = await panel([entry(1)]);
  field(view, entry(1).id).focus();
  click(view, "sharpen-model");
  drawn(view, "dropdown").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, field(view, entry(1).id));
  // Not to a field that the search hides, or that lost the keyboard long ago.
  click(view, "sharpen-model");
  view.filter.input.type("nowhere", cx);
  drawn(view, "dropdown").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, draft(view));
  view.filter.input.type("", cx);
  field(view, entry(1).id).focus();
  field(view, entry(1).id).blur();
  draft(view).blur();
  view.fields.typing = null;
  view.fields.left.at -= 5000;
  click(view, "sharpen-model");
  drawn(view, "dropdown").$on_key_down({ key: "escape" }, cx);
  assert.equal(app.keyboard, draft(view));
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
  assert.deepEqual([app.commands, app.notices.map(({ title }) => title)], [[["pane.focus", { pane: "p" }]], ["Prompt copied"]]);
  assert(!JSON.stringify(app.notices).includes("One."));
  // With no terminal, only Copy works, also if it closed after the last frame.
  const { $on_click: paste } = drawn(view, id);
  Object.assign(app, { panes: [], clipboard: null });
  paste({}, cx);
  assert.equal(app.clipboard, null);
  const tree = view.render(cx);
  assert.deepEqual([find(tree, id), Boolean(find(tree, `sharpen-copy-${entry(1).id}`))], [undefined, true]);
});

test("only the same text goes in, and only if the terminal still runs the same program", async () => {
  const view = await panel([entry(1, { result: "One.", session: ORDERS })], agent()), id = `sharpen-paste-${entry(1).id}`;
  /** Something changes before the terminal has the keyboard. */
  const paste = async (change, pasted = []) => {
    const pause = Promise.withResolvers(), before = structuredClone([app.panes, app.terminals]);
    Object.assign(app, { commands: [], notices: [], stuck: true, focused: null, pause: pause.promise });
    click(view, id);
    await until(() => app.commands.length, "the terminal is asked to take the keyboard");
    change();
    app.focused = app.panes[0];
    pause.resolve();
    await idle();
    [app.panes, app.terminals] = before;
    assert.deepEqual(app.commands.slice(1), pasted);
    return app.notices.map(({ title, body }) => `${title}. ${body}`);
  };
  assert.deepEqual(await paste(() => {}, [["terminal.paste"]]), []);
  assert.deepEqual(await paste(() => { app.clipboard = "another text\n"; }), ["Nothing was pasted. The clipboard changed before the paste. Choose Paste again."]);
  assert.deepEqual(await paste(() => { app.panes[0].program = { key: "zsh", name: "zsh", shell: true }; }), ["Prompt copied. Sidebar speed runs another program now. Paste it where you want."]);
  assert.deepEqual(await paste(() => { app.terminals[0].foreground.pid = 8; }), ["Prompt copied. Sidebar speed runs another program now. Paste it where you want."]);
  assert.deepEqual(await paste(() => { app.panes[0].status = "blocked"; }), ["Prompt copied. Sidebar speed waits for your answer. Paste it after that."]);
  // The agent ends while Sharpen looks for its session.
  const { exec } = app;
  app.exec = async (...args) => { const reply = await exec(...args); app.terminals[0].foreground.pid = 9; return reply; };
  Object.assign(app, { commands: [], notices: [] });
  click(view, id);
  await idle();
  assert.deepEqual([app.commands, app.notices.length], [[], 1]);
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

test("a check starts no process", async () => {
  const view = await panel([], { checking: true });
  view.render(cx);
  assert.deepEqual([app.calls, app.tasks.size], [[], 0]);
});
