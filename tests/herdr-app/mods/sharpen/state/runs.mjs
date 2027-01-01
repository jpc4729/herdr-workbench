#!/usr/bin/env node
// What Enter sends, and how a run goes: it starts, ends, stops, fails and comes back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { text } from "../../../support/herdr.mjs";
import { ID, ORDERS, actions, agent, app, click, cx, draft, drawn, ends, enter, entry, field, goOn, idle, panel, requests, rows, says, sends, starting, tick, until, withSession } from "../support/host.mjs";

test("Enter sharpens and Shift Enter adds a line", async () => {
  const view = await panel();
  draft(view).type("line one\n", cx);
  draft(view).emit("submit", cx, { shift: true });
  assert.deepEqual([actions().includes("run"), draft(view).value()], [false, "line one\n"]);
  draft(view).type("line one\n\nline twoSECRET", cx);
  // The native text area can put a line break at the cursor before it reports Enter.
  draft(view).type("line one\n\nline\n twoSECRET", cx, 15);
  view.render(cx);
  draft(view).emit("submit", cx, { shift: false });
  assert.deepEqual([draft(view).value(), rows(view).length], ["", 1], "at once");
  await until(() => actions().includes("run"), "the run starts");
  const [[path, request]] = Object.entries(app.files);
  const id = path.match(/^\/private root\/state\/workbench\/sharpen\/(\d{13}-[0-9a-f]{8})\.json$/)[1];
  assert.deepEqual(JSON.parse(request), { state: "queued", prompt: "line one\n\nline twoSECRET", tool: "claude", model: "opus", name: "Opus 5.6", effort: "low", session: null, repo: null, thread: null });
  // The command gets the ID, not the prompt.
  const call = app.calls.find((c) => c[3] === "run");
  assert.deepEqual(call.slice(0, 5), ["/usr/bin/python3", "-ISB", "/private root/herdr-app/mods/workbench-sharpen/scripts/sharpen.py", "run", id]);
  assert(!JSON.stringify(app.calls).includes("SECRET"));
  await ends();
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

test("the button sends too, but no empty text", async () => {
  const view = await panel(), off = () => drawn(view, "sharpen-draft-send").$disabled;
  assert.equal(off(), true);
  draft(view).type("fix it", cx);
  assert.equal(off(), false);
  click(view, "sharpen-draft-send");
  assert.equal(app.keyboard, draft(view), "the user can go on to write");
  await until(() => app.entries.length, "the run starts");
  assert.equal(requests()[0].prompt, "fix it");
  await ends();
});

test("a letter draws the panel only if more than the text changes", async () => {
  const view = await panel(), draws = (value) => {
    view.render(cx);
    app.redraws = 0;
    draft(view).type(value, cx);
    return app.redraws > 0;
  };
  assert.deepEqual([draws("a"), draws("ab"), draws("")], [true, false, true]);
});

test("an empty prompt does nothing, and one that is too long stays in the composer", async () => {
  const view = await panel();
  draft(view).type(" \n", cx);
  draft(view).emit("submit", cx, {});
  draft(view).type("x".repeat(50_001), cx);
  assert.equal(drawn(view, "sharpen-problem"), undefined);
  draft(view).emit("submit", cx, {});
  assert.deepEqual([app.files, draft(view).value().length], [{}, 50_001]);
  assert.equal(says(view, "sharpen-problem"), "Shorten the prompt to 50,000 characters.");
  draft(view).type("x", cx);
  assert.equal(drawn(view, "sharpen-problem"), undefined, "another text ends the message");
});

test("one program waits for the end of a run, and meanwhile the panel only draws its time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const view = await panel();
  enter(view, "fix it");
  assert.match(text(view.render(cx)), /fix it Sharpening… fix it Opus 5\.6 0 s Stop$/);
  await until(() => actions().includes("wait"), "the panel waits for the end");
  app.redraws = 0;
  view.history.refresh(cx); // such as another opening
  await tick();
  const before = actions();
  assert.deepEqual([before.slice(2), app.redraws], [["run", "list", "wait", "list"], 1], "another read starts no second wait, and only its frame draws");
  for (let i = 0; i < 65; i++) { t.mock.timers.tick(1000); app.second(); }
  assert.match(text(view.render(cx)), /Opus 5\.6 1 min 5 s Stop$/);
  const [status] = starting(view.render(cx), "sharpen-status-");
  assert.deepEqual([status.$role, status.$accessibility_label, text(status)], ["status", "Opus 5.6 is sharpening", "Opus 5.6"], "a screen reader does not say each second");
  await ends({ state: "done", result: "Find the cause.\n\n", note: "Assumed: this repo." });
  app.second();
  assert.deepEqual([actions().slice(before.length), app.redraws], [["list"], 68], "one read for the end, in a frame of its own");
  assert.match(text(view.render(cx)), /Find the cause\. \S+ fix it Find the cause\. Assumed: this repo\. Paste into Sidebar speed Copy Only your text$/);
});

test("a panel that nobody sees draws and reads nothing, and has the end of a run once it shows", async () => {
  const view = await panel();
  app.entries = [entry(1, { state: "running", result: undefined })]; // of another window
  view.history.refresh(cx);
  await until(() => actions().includes("wait"), "the panel waits for the end");
  app.redraws = 0;
  app.visible = false;
  app.second();
  Object.assign(app, { visible: true }).layout.children[0].active = "files";
  app.second();
  assert.equal(app.redraws, 0);
  const before = actions();
  await ends({ state: "done", result: "Done well." });
  await tick();
  assert.deepEqual(actions(), before);
  app.layout.children[0].active = "sharpen";
  await idle();
  assert.match(text(view.render(cx)), /Done well\./);
});

test("a panel that hides while its run starts reads the history when it shows again", async () => {
  const view = await panel(), { exec } = app, starts = Promise.withResolvers();
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1][2] === "run") await starts.promise;
    return reply;
  };
  enter(view, "fix it");
  await until(() => actions().includes("run"));
  const before = actions();
  app.visible = false;
  starts.resolve();
  await idle();
  assert.deepEqual(actions(), before);
  app.visible = true;
  await until(() => actions().includes("wait"), "the panel follows the run");
  await ends({ state: "done", result: "Done well." });
  assert.match(text(view.render(cx)), /Done well\./);
});

test("the panel asks again after a second if a wait says nothing about the end", async () => {
  const view = await panel(), waits = () => actions().filter((action) => action === "wait").length;
  app.entries = [entry(1, { state: "queued", result: undefined })]; // the run still has to start
  view.history.refresh(cx);
  await until(() => waits() > 2, "the run that starts");
  app.broken = "wait";
  app.entries[0].state = "running";
  const failed = waits();
  await until(() => waits() > failed + 2, "the wait that fails");
  app.broken = null;
  await ends({ state: "done", result: "Done well." });
  assert(app.sleeps.length >= waits() - 1 && app.sleeps.every((ms) => ms === 1000));
  assert.match(text(view.render(cx)), /Done well\./);
});

test("the panel does not ask again and again if it cannot read the end of a run", async () => {
  const view = await panel();
  app.entries = [entry(1, { state: "running", result: undefined })];
  view.history.refresh(cx);
  await until(() => actions().includes("wait"), "the panel waits for the end");
  app.broken = "list";
  await ends({ state: "done", result: "Done well." });
  assert.deepEqual([actions().slice(-2), app.sleeps], [["wait", "list"], []]);
  assert.match(text(view.render(cx)), /Cannot read your prompts It broke Try again/);
});

test("Stop asks the helper once, and again only after a failure", async () => {
  const running = entry(1, { state: "queued" }), id = `sharpen-stop-${running.id}`, view = await panel(), stops = () => actions().filter((action) => action === "stop").length;
  view.history.entries = [running];
  view.threads.show(running.id);
  cx.notify();
  app.entries = [running];
  app.broken = "stop";
  click(view, id);
  assert.deepEqual([says(view, id), drawn(view, id).$on_click], ["Stopping…", undefined]);
  await idle();
  assert.deepEqual([says(view, id), says(view, "sharpen-problem"), stops()], ["Stop", "It broke", 1]);
  app.broken = null;
  click(view, id);
  await idle();
  assert.deepEqual([says(view, id), stops()], ["Stopping…", 2]);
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
  assert.equal(view.history.stopping.size, 0, "a run that ended is stopped no more");
});

test("a late older list does not hide a new run", async () => {
  const view = await panel(), { exec } = app, wait = Promise.withResolvers();
  let first = true;
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1][2] === "list" && first) { first = false; await wait.promise; }
    return reply;
  };
  view.history.refresh(cx);
  await tick();
  draft(view).type("fix it", cx);
  draft(view).emit("submit", cx, {});
  await until(() => view.history.entries.length, "the new run shows");
  wait.resolve();
  await tick();
  assert.equal(starting(view.render(cx), "sharpen-stop-").length, 1);
  Object.assign(app.entries[0], { state: "done", result: "Done." });
  await idle();
});

test("an older read that fails late shows no error over the newer list", async () => {
  const view = await panel([entry(1)]), { exec } = app, wait = Promise.withResolvers();
  app.exec = async () => { app.exec = exec; await wait.promise; };
  for (let i = 0; i < 2; i++) { view.history.refresh(cx); await tick(); }
  wait.reject(Error("It broke"));
  await idle();
  assert(!/Cannot read your prompts/.test(text(view.render(cx))));
  assert.deepEqual(rows(view), [entry(1).id]);
});

test("a run that fails after the panel read it only says why", async () => {
  const view = await panel(), { exec } = app;
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1][2] !== "run") return reply;
    await view.history.read(cx);
    return { code: 1, stdout: "", stderr: "It broke" };
  };
  enter(view, "do it");
  await until(() => drawn(view, "sharpen-problem"), "the message");
  assert.deepEqual([says(view, "sharpen-problem"), rows(view)], ["It broke", [app.entries[0].id]]);
  await ends();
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
});

test("a run that cannot start keeps its prompt too", async () => {
  const view = await panel([], { write: async () => { throw Error("disk full"); } });
  draft(view).type("keep me", cx);
  draft(view).emit("submit", cx, {});
  await idle();
  assert.match(text(view.render(cx)), /“keep me” was not sent\. disk full/);
  assert.deepEqual([draft(view).value(), view.history.threads()], ["keep me", []], "the text is back in its field");
  app.broken = "list";
  view.history.refresh(cx);
  await idle();
  assert.match(text(view.render(cx)), /Cannot read your prompts It broke Try again/);
});

test("a failed save leaves newer input alone", async () => {
  const wait = Promise.withResolvers();
  const view = await panel([], { write: async () => wait.promise });
  draft(view).type("first", cx);
  draft(view).emit("submit", cx, {});
  draft(view).type("second", cx);
  assert.match(text(view.render(cx)), /first Opus 5\.6 0 s Stop$/);
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(draft(view).value(), "second");
  assert.match(text(view.render(cx)), /first Sharpen could not start: disk full This prompt is not saved/);
  assert.equal(drawn(view, "sharpen-problem"), undefined, "the message is there once");
});

test("a failed save in a thread leaves newer input alone too", async () => {
  const wait = Promise.withResolvers(), { id } = entry(1), view = await panel([entry(1)], { write: async () => wait.promise });
  goOn(view, id, "shorter");
  field(view, id).type("longer", cx);
  wait.reject(Error("disk full"));
  await idle();
  assert.equal(field(view, id).value(), "longer");
  assert.match(text(view.render(cx)), /shorter Sharpen could not start: disk full This prompt is not saved/);
});

test("no draft goes to a history folder that sharpen.py refuses", async () => {
  const view = await panel([], { exec: async () => ({ code: 1, stdout: "", stderr: "The folder must be your own directory with mode 0700." }) });
  draft(view).type("stay here", cx);
  draft(view).emit("submit", cx, {});
  await idle();
  assert.equal(draft(view).value(), "stay here");
  assert.deepEqual(app.files, {});
});
