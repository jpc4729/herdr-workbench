#!/usr/bin/env node
// The panel around the threads: its keyboard, its new prompt in each space, its models, and the way of a result to a terminal.
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, find, text, until } from "../../support/herdr.mjs";
import { ID, ORDERS, actions, agent, app, click, cx, draft, drawn, entry, field, idle, panel, requests, says, sends, tick } from "../../support/sharpen.mjs";

const { openPanel } = await import("../../../../herdr-app/shared/window/panels.js");

test("the cursor goes to the composer only when the user opens the panel", async () => {
  const view = await panel([], { shared: { "workbench-sharpen.opened": Date.now() - 60_000 } });
  view.render(cx);
  await idle();
  assert.equal(app.keyboard, null, "a restart leaves the keyboard in the terminal");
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
  const composer = () => all(view.render(cx)).find((node) => node.$on_action), go = (key) => { composer().$on_action[`workbench-sharpen.${key}`]({}, cx); return draft(view).value(); };
  assert.deepEqual(app.keys.map(({ keystroke, action, context }) => [keystroke, action, context]), [["up", "workbench-sharpen.up", "SharpenDraft > Input"], ["down", "workbench-sharpen.down", "SharpenDraft > Input"]]);
  assert.deepEqual([go("up"), go("down"), go("down"), app.propagated], ["rough 5", "", "", 1]);
  assert.deepEqual([go("up"), go("up"), go("up"), go("up"), go("up"), go("down")], ["rough 5", "twice\nlong", "rough 3", "rough 1", "rough 1", "rough 3"], "each prompt once");
  assert.equal(composer().$key_context, "SharpenDraft");
  // A changed text is the user's own, and so is a cursor that the user moved.
  draft(view).set_selected_range({ start: 2 });
  assert.deepEqual([go("up"), app.propagated], ["rough 3", 2]);
  draft(view).type("rough 3 and more", cx, 0);
  assert.deepEqual([go("up"), app.propagated, composer().$key_context], ["rough 3 and more", 3, undefined]);
  assert.ok(!actions().includes("run"), "a recall sends nothing");
  // Enter sends the recalled prompt, also with the line break of Enter at the cursor.
  draft(view).type("", cx);
  go("up");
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
  const go = async (id) => { app.spaces = [{ id, active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }]; view.render(cx); await tick(); };
  await go("s2");
  assert.equal(draft(view).value(), "");
  draft(view).type("for the second", cx);
  await go("s");
  assert.equal(draft(view).value(), "for the first");
  // Enter before the next frame sends nothing to the other space.
  app.spaces = [{ id: "s2", active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }];
  draft(view).emit("submit", cx, {});
  assert.deepEqual([app.files, draft(view).value()], [{}, "for the second"]);
  assert.match(text(view.render(cx)), /The terminal changed, so nothing was sent/);
  await go("s");
  assert.equal(draft(view).value(), "for the first");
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
  // With no terminal, only Copy works.
  app.panes = [];
  const tree = view.render(cx);
  assert.deepEqual([find(tree, id), Boolean(find(tree, `sharpen-copy-${entry(1).id}`))], [undefined, true]);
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
