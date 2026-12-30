#!/usr/bin/env node
// The list of threads: open and closed ones, their fields, the search, Delete and Undo.
import assert from "node:assert/strict";
import { test } from "node:test";
import { find, text, until } from "../../support/herdr.mjs";
import { ID, ORDERS, SHOP, SOL, actions, app, click, cx, draft, drawn, ends, enter, entry, field, goOn, idle, panel, reads, requests, rows, says, sends, starting, tick, why } from "../../support/sharpen.mjs";

const { openPanel } = await import("../../../../herdr-app/shared/window/panels.js");

test("a thread is one line that opens by itself, and only the newest is open at first", async () => {
  const view = await panel([entry(1), entry(2, { result: "w ".repeat(200), title: "Fix the totals", repo: { ...SHOP, name: "acme/shop" } }), entry(3, { note: "Assumed: x." })]);
  const [one, two, three] = [1, 2, 3].map((n) => entry(n).id), open = () => rows(view).filter((id) => drawn(view, `row-${id}`).$accessibility_label.endsWith("Open."));
  assert.deepEqual([rows(view), open()], [[three, two, one], [three]], "the last one first");
  assert.deepEqual([two, one].map((id) => says(view, `row-${id}`)), ["Fix the totals shop 14 Nov 2023", "Sharp 1. 14 Nov 2023"]);
  click(view, `row-${one}`);
  assert.deepEqual(open(), [three, one], "the others stay as they are");
  click(view, `sharpen-copy-${one}`);
  assert.deepEqual([app.clipboard, app.notices.length, app.notices[0].title], ["Sharp 1.", 1, "Prompt copied"]);
  assert(!JSON.stringify(app.notices).includes("Sharp 1."), "a prompt can be private");
  // A text that waits in the field stays when the thread closes.
  field(view, one).type("shorter", cx);
  const closed = view.threads.open.get(one);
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
  assert.equal(says(view, `reads-${one}`), "Sidebar speed");
  assert.equal(drawn(view, `reads-${one}`).$accessibility_label, "Enter sends the session “Sidebar speed”, this thread and your text to Claude Code. No other thread goes with it.");
  draft(view).type("another one", cx);
  field(view, three).type("not this", cx);
  goOn(view, one, "shorter");
  await until(() => actions().includes("run"), "the run starts");
  const [request] = requests();
  assert.deepEqual([request.prompt, request.thread, request.session, request.repo], ["shorter", one, ORDERS, SHOP], "the helper adds the earlier turns, by the ID");
  assert.deepEqual([field(view, one).value(), draft(view).value(), field(view, three).value()], ["", "another one", "not this"]);
  assert.deepEqual(rows(view), [one, three, two], "the thread that the user works in is the first one");
  // Not two at once in one thread: the second would not get the first result.
  goOn(view, one, "and in French");
  assert.deepEqual([requests().length, field(view, one).value()], [1, "and in French"]);
  assert.match(says(view, "sharpen-problem"), /Wait for the result of this prompt first/);
  Object.assign(app.entries.at(-1), { state: "done", result: "Shorter.", title: "Other title" });
  await idle();
  assert.match(text(view.render(cx)), /Fix the totals shop now rough 1 Sharp 1\. Paste into Sidebar speed Copy shorter Shorter\. Paste into Sidebar speed Copy Sidebar speed/);
  // Without the session, for this thread from now on.
  click(view, `reads-${one}-leave`);
  assert.equal(says(view, `reads-${one}`), "shop");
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
  await until(() => view.history.entries.length === 5, "the run of another window");
  top();
  Object.assign(app.entries[4], { state: "done", result: "z" });
  await idle();
  assert.equal(top(), -1, "a run from elsewhere does not move the list");
});

test("search finds a thread by all of its texts", async () => {
  const view = await panel([entry(1, { prompt: "zebra", repo: SHOP }), entry(2, { thread: entry(1).id, prompt: "Only for ADMINS" }), entry(3, { session: ORDERS, title: "Invoices" }), entry(4)]);
  const look = (words) => { view.filter.input.type(words, cx); return rows(view); };
  assert.deepEqual([look("admins zebra"), look("shop"), look("sidebar invoices"), look("sharp 4")], [[entry(1).id], [entry(1).id], [entry(3).id], [entry(4).id]]);
  assert.deepEqual([look("nowhere"), says(view, "sharpen-none")], [[], "Nothing here has “nowhere”."]);
  // Down and Enter go to the results, Escape clears the words, and the next one goes to the terminal.
  view.filter.input.focus();
  look("s");
  const key = (name) => view.render(cx).$on_key_down({ key: name }, cx);
  key("down"); // the field of the open thread
  key("down");
  assert.equal(view.lines.chosen, `row-${entry(3).id}`);
  view.filter.input.emit("submit", cx, {});
  assert(view.threads.open.has(entry(3).id));
  key("escape");
  assert.deepEqual([view.filter.query(), rows(view).length, Boolean(drawn(view, "filter")), app.commands], ["", 3, true, []]);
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

test("a text that was not sent goes back to its thread, also a closed one", async () => {
  const wait = Promise.withResolvers(), { id } = entry(1), view = await panel([entry(1)], { write: async () => wait.promise });
  goOn(view, id, "shorter");
  click(view, `row-${id}`);
  wait.reject(Error("disk full"));
  await idle();
  click(view, `row-${id}`);
  assert.deepEqual([field(view, id).value(), view.history.threads()[0].all.length], ["shorter", 1]);
});

test("a session that the user left out stays out in another try, also after a failure", async () => {
  // The follow-up failed with the session. Then the user leaves it out.
  const { id } = entry(1), failed = entry(2, { thread: id, session: ORDERS, repo: SHOP, state: "failed", error: "The text is too long for this model.", result: undefined });
  const view = await panel([entry(1, { session: ORDERS, repo: SHOP }), failed]);
  click(view, `reads-${id}-leave`);
  assert.deepEqual([app.keyboard, says(view, `reads-${id}`)], [field(view, id), "shop"], "the keyboard is in the field, and not in a button that is gone");
  assert(!drawn(view, `sharpen-again-${failed.id}`).$accessibility_label.includes("session"));
  // It stays so when the thread closes, and when a text could not be saved.
  click(view, `row-${id}`);
  click(view, `row-${id}`);
  const { write } = app;
  app.write = async () => { throw Error("disk full"); };
  goOn(view, id, "shorter");
  await idle();
  assert.deepEqual([field(view, id).value(), says(view, `reads-${id}`)], ["shorter", "shop"]);
  assert.match(says(view, "sharpen-problem"), /^“shorter” was not sent\. disk full$/);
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

test("another window that deletes a thread does not delete the text in it", async () => {
  const view = await panel([entry(1), entry(2)]), { id } = entry(2);
  field(view, id).type("make it shorter", cx);
  field(view, id).focus();
  draft(view).type("mine", cx);
  app.entries = [entry(1)];
  view.refresh(cx);
  await idle();
  assert.deepEqual([draft(view).value(), app.keyboard === draft(view)], ["mine\n\nmake it shorter", true]);
  assert.match(says(view, "sharpen-problem"), /deleted elsewhere/);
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
  view.models.set(SOL);
  click(view, `row-${lost.id}`);
  assert.match(drawn(view, `reads-${lost.id}`).$accessibility_label, /^Try again sends .* to Claude Code\./);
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
  assert.match(says(view, "sharpen-new"), /“shorter” was not sent\. disk full/);
  view.filter.input.type("", cx);
  const tree = view.render(cx);
  assert(!find(find(tree, "sharpen-new"), "sharpen-problem") && find(tree, "sharpen-problem"));
});

test("Delete takes the thread at once, and Undo brings it back with the text in its field", async () => {
  const { id } = entry(1), other = entry(3, { prompt: "other" }), old = [entry(1, { session: ORDERS }), entry(2, { thread: id, session: ORDERS })];
  const view = await panel([...old, other]);
  click(view, `row-${id}`);
  click(view, `reads-${id}-leave`);
  field(view, id).type("shorter", cx);
  field(view, id).focus();
  const late = entry(4, { thread: other.id }); // of another window, and not on screen yet
  app.entries.push(late);
  click(view, `sharpen-delete-${id}`);
  assert.deepEqual([rows(view), /Thread deleted Undo$/.test(says(view, "sharpen-list"))], [[other.id], true], "at once");
  await idle();
  assert.deepEqual([app.entries, view.lines.chosen, draft(view).value()], [[other, late], "sharpen-undo", ""], "its text goes nowhere else");
  view.render(cx).$on_key_down({ key: "enter" }, cx); // the keyboard is on Undo
  await idle();
  assert.deepEqual([app.entries.slice(0, 2), rows(view), view.lines.chosen], [old, [other.id, id], `row-${id}`]);
  assert.deepEqual([field(view, id).value(), says(view, `reads-${id}`), drawn(view, "sharpen-undo")], ["shorter", "Only your text", undefined]);
  // Another deletion or another opening of the panel ends the offer.
  click(view, `sharpen-delete-${id}`);
  await idle();
  openPanel("sharpen");
  view.render(cx);
  await tick();
  assert.equal(drawn(view, "sharpen-undo"), undefined);
  await idle();
});

test("a second Undo brings back what the first one could not save", async () => {
  const { id } = entry(1), old = [entry(1), entry(2, { thread: id })], view = await panel(old), { write } = app;
  click(view, `sharpen-delete-${id}`);
  await idle();
  app.write = async (path, ...rest) => {
    if (path.includes(entry(2).id)) throw Error("disk full");
    return write(path, ...rest);
  };
  click(view, "sharpen-undo");
  await idle();
  assert.match(says(view, "sharpen-problem"), /The thread is not back\. disk full/);
  assert.deepEqual(app.entries, [entry(1)]);
  app.write = write;
  click(view, "sharpen-undo");
  await idle();
  assert.deepEqual([app.entries, drawn(view, "sharpen-undo")], [old, undefined]);
});

test("a thread stays if it cannot be deleted, and during a run", async () => {
  const { id } = entry(1), view = await panel([entry(1)]);
  field(view, id).type("shorter", cx);
  app.broken = "clear";
  click(view, `sharpen-delete-${id}`);
  await idle();
  assert.deepEqual([rows(view), field(view, id).value(), says(view, "sharpen-problem")], [[id], "shorter", "The thread was not deleted. It broke"]);
  app.broken = null;
  app.entries = [entry(5, { state: "running" })];
  view.refresh(cx);
  await until(() => rows(view)[0] === entry(5).id, "the run");
  assert.deepEqual([starting(view.render(cx), "sharpen-delete-"), view.threads.open.size], [[], 1]);
  app.entries[0].state = "done";
  await idle();
});

test("the list says that it reads, that it is empty, and why it cannot read", async () => {
  const wait = Promise.withResolvers(), view = await panel(), { exec } = app;
  assert.match(text(view.render(cx)), /No prompts yet Write a rough prompt above\. The result shows here\.$/);
  app.exec = async (...args) => { if (args[1]?.[2] === "list") await wait.promise; return exec(...args); };
  view.threads.known = null;
  assert.match(text(view.render(cx)), /Loading prompts…$/);
  app.broken = "list";
  view.refresh(cx);
  wait.resolve();
  await idle();
  assert.match(text(view.render(cx)), /Cannot read your prompts It broke Try again$/);
  app.broken = null;
  click(view, "try-again");
  await idle();
  assert.match(text(view.render(cx)), /No prompts yet/);
});
