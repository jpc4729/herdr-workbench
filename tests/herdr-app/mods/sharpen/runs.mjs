#!/usr/bin/env node
// What Enter sends, and how a run goes: it starts, polls, stops, fails and comes back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { text, until } from "../../support/herdr.mjs";
import { ID, ORDERS, actions, agent, app, click, cx, draft, drawn, ends, enter, entry, field, idle, panel, requests, rows, says, sends, starting, tick, withSession } from "../../support/sharpen.mjs";

test("Enter sharpens and Shift Enter adds a line", async () => {
  const view = await panel();
  draft(view).type("line one\n", cx);
  draft(view).emit("submit", cx, { shift: true });
  assert.deepEqual([actions().includes("run"), draft(view).value()], [false, "line one\n"]);
  draft(view).type("line one\n\nline twoSECRET", cx);
  // The native text area can put a line break at the cursor before it reports Enter.
  draft(view).type("line one\n\nline\n twoSECRET", cx, 15);
  draft(view).emit("submit", cx, { shift: false });
  assert.equal(draft(view).value(), "");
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
  draft(view).type("fix the login bug", cx);
  // The native text area puts the line break in place of "login ".
  draft(view).type("fix the \nbug", cx, 9);
  draft(view).emit("submit", cx, {});
  await until(() => requests().length, "the run starts");
  assert.equal(requests()[0].prompt, "fix the login bug");
  await until(() => app.entries.length, "the run is in the history");
  app.entries[0].state = "failed";
  await idle();
});

test("an empty prompt does nothing, and one that is too long stays in the composer", async () => {
  const view = await panel();
  draft(view).type(" \n", cx);
  draft(view).emit("submit", cx, {});
  draft(view).type("x".repeat(50_001), cx);
  draft(view).emit("submit", cx, {});
  assert.deepEqual([app.files, draft(view).value().length], [{}, 50_001]);
  assert.match(text(view.render(cx)), /Shorten the prompt to 50,000 characters/);
});

test("the panel polls only during a run and then shows the result", async () => {
  const view = await panel();
  assert.deepEqual(app.sleeps, [], "no run, no poll");
  draft(view).type("fix it", cx);
  draft(view).emit("submit", cx, {});
  let tree = view.render(cx);
  assert.match(text(tree), /fix it Sharpening… fix it Opus 5\.6 0 s Stop$/);
  await until(() => app.sleeps.length > 2, "the panel polls");
  assert(app.sleeps.every((ms) => ms === 1000));
  const { redraws } = app;
  app.entries[0].at -= 65_000;
  await until(() => app.redraws > redraws, "the time goes on");

  assert.match(text(view.render(cx)), /Opus 5\.6 1 min 5 s Stop$/);
  const [status] = starting(view.render(cx), "sharpen-status-");
  assert.deepEqual([status.$role, status.$accessibility_label, text(status)], ["status", "Opus 5.6 is sharpening", "Opus 5.6"], "a screen reader does not say each second");
  Object.assign(app.entries[0], { state: "done", result: "Find the cause.\n\n", note: "Assumed: this repo." });
  await idle();
  const polls = app.sleeps.length;
  await tick();
  assert.equal(app.sleeps.length, polls, "the poll ends with the run");
  tree = view.render(cx);
  assert.match(text(tree), /Find the cause\. \S+ fix it Find the cause\. Assumed: this repo\. Paste into Sidebar speed Copy Only your text$/);
});

test("a new panel finds the run that a closed one started", async () => {
  const first = await panel();
  enter(first, "long run");
  await until(() => app.entries.length, "the run starts");
  first.close();
  await idle();
  assert(!actions().includes("stop"), "a closed panel does not stop the run");
  const { entries } = app;
  Object.assign(entries[0], { state: "done", result: "Done well." });
  const second = await panel(entries);
  assert.match(text(second.render(cx)), /long run Done well\./);
});

test("Stop asks the helper once", async () => {
  const running = entry(1, { state: "queued" });
  const view = await panel();
  view.history.entries = [running];
  view.threads.show(running.id);
  app.entries = [running];
  click(view, `sharpen-stop-${running.id}`);
  assert.deepEqual([says(view, `sharpen-stop-${running.id}`), drawn(view, `sharpen-stop-${running.id}`).$on_click], ["Stopping…", undefined]);
  await idle();
  assert.equal(actions().filter((a) => a === "stop").length, 1);
});

test("Stop waits until the run has started", async () => {
  const wait = Promise.withResolvers();
  const view = await panel([], { write: async (path, value) => { await wait.promise; app.files[path] = value; } });
  draft(view).type("fix it", cx);
  draft(view).emit("submit", cx, {});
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
  draft(view).type("fix it", cx);
  draft(view).emit("submit", cx, {});
  await until(() => view.history.entries.length, "the new run shows");
  wait.resolve();
  await tick();
  assert.equal(starting(view.render(cx), "sharpen-stop-").length, 1);
  app.entries[0].state = "done";
  await idle();
});

test("a refused prompt is never lost without a message", async () => {
  const view = await withSession();
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
  enter(view, "next step");
  draft(view).type("n", cx); // so the text cannot go back
  await idle();
  view.render(cx);
  await idle();
  assert.deepEqual([app.files, draft(view).value()], [{}, "n"]);
  assert.match(text(view.render(cx)), /next step Sharpen could not start: This terminal has another session now\..* This prompt is not saved\. Copy it before you close Sharpen\./);
});

test("a run whose history cannot be read is not called unsent", async () => {
  const view = await panel(), { exec } = app;
  app.exec = async (...args) => { const reply = await exec(...args); if (args[1][2] === "run") app.broken = "list"; return reply; };
  enter(view, "do it");
  await idle();
  assert.match(text(view.render(cx)), /Cannot read your prompts It broke Try again .*do it .*Sharpening…/);
  assert(!/not sent|could not start/.test(text(view.render(cx))));
  app.broken = null;
  Object.assign(app.entries[0], { state: "done", result: "Done." });
  click(view, "try-again");
  await idle();
  assert.match(text(view.render(cx)), /do it Done\./);
  assert.equal(view.history.threads().length, 1);
});

test("a retry of a request that never started checks the session again", async () => {
  const view = await panel([], { ...agent(), write: async () => { throw Error("disk full"); } });
  view.render(cx);
  await idle();
  view.render(cx);
  enter(view, "next step");
  draft(view).type("n", cx); // so the text cannot go back
  await idle();
  app.write = async (path, value) => { app.files[path] = value; };
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") };
  click(view, starting(view.render(cx), "sharpen-again-")[0].$id);
  await idle();
  assert.deepEqual(app.files, {});
  assert.match(text(view.render(cx)), /next step Sharpen could not start: This terminal has another session now/);
  assert.equal(rows(view).length, 1, "the new try takes the place of the one that was not saved");
  await idle();
  assert.match(sends(view), /“prompt of d”/);
});

test("a failed run keeps its prompt, and another try takes its place", async () => {
  const failed = entry(1, { state: "failed", error: "This Claude account is at its limit.", result: undefined, session: ORDERS });
  const view = await panel([failed]);
  assert.match(text(view.render(cx)), /rough 1 14 Nov 2023 rough 1 This Claude account is at its limit\. Try again Use GPT-6\.2-Sol Sidebar speed$/);
  assert.equal(drawn(view, `sharpen-again-${failed.id}`).$accessibility_label, "Try again. Uses Opus 5.6 · Low and sends the session “Sidebar speed” to Claude Code");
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
  draft(view).type("keep me", cx);
  draft(view).emit("submit", cx, {});
  await idle();
  assert.match(text(view.render(cx)), /“keep me” was not sent\. disk full/);
  assert.deepEqual([draft(view).value(), view.history.threads()], ["keep me", []], "the text is back in its field");
  app.broken = "list";
  view.refresh(cx);
  await idle();
  assert.match(text(view.render(cx)), /Cannot read your prompts It broke Try again/);
});

test("a failed save leaves newer input alone", async () => {
  const wait = Promise.withResolvers();
  const view = await panel([], { write: async () => wait.promise });
  draft(view).type("first", cx);
  draft(view).emit("submit", cx, {});
  draft(view).type("second", cx);
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(draft(view).value(), "second");
  assert.match(text(view.render(cx)), /first Sharpen could not start: disk full This prompt is not saved/);
});

test("an invalid history folder cannot redirect a draft", async () => {
  const view = await panel([], { exec: async () => ({ code: 0, stdout: JSON.stringify({ folder: "/elsewhere", entries: [], groups: [] }) }) });
  draft(view).type("stay here", cx);
  draft(view).emit("submit", cx, {});
  await idle();
  assert.equal(draft(view).value(), "stay here");
  assert.deepEqual(app.files, {});
});
