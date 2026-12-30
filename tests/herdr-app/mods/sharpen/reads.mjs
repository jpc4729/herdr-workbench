#!/usr/bin/env node
// What a new prompt reads: the session of the shown terminal, else its repo, else only the text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { text, until } from "../../support/herdr.mjs";
import { ID, ORDERS, SHOP, SOL, actions, agent, app, click, cx, draft, drawn, enter, idle, panel, reads, requests, says, sends, starting, why, withSession } from "../../support/sharpen.mjs";

test("a new prompt reads the session, and says so before Enter", async () => {
  for (const [tool, live] of [["claude", ORDERS], ["codex", { profile: "codex-default", id: ID("b") }]]) {
    const view = await panel([], agent(tool, {}, { profile: live.profile, id: live.id }));
    assert.equal(reads(view), "Looking at this terminal…");
    enter(view, "too early");
    assert.deepEqual([app.files, draft(view).value()], [{}, "too early"]);
    await idle();
    assert.deepEqual([reads(view), sends(view)], ["Sidebar speed", "Enter sends the session “Sidebar speed” and your text to Claude Code. Its last prompt: “prompt of " + live.id[0] + "”"]);
    view.models.set(SOL);
    assert.match(sends(view), /to Codex\. Its/);
    enter(view, "do the next step");
    await until(() => actions().includes("run"), "the run starts");
    const [request] = requests();
    // The history gets the identity of the session and nothing else of it.
    assert.deepEqual(request.session, { profile: live.profile, id: live.id, name: "Sidebar speed" });
    assert.deepEqual(Object.keys(request).sort(), ["effort", "model", "name", "prompt", "repo", "session", "state", "thread", "tool"]);
    assert.equal(draft(view).value(), "");
    Object.assign(app.entries[0], { state: "done", result: "Next." });
    await idle();
    assert.match(text(view.render(cx)), /Next\. now do the next step Next\. Paste into Sidebar speed/);
    // Only questions to the helpers: nothing went to the terminal.
    assert.deepEqual([app.commands, [...new Set(app.looks)]], [[], ["identify"]]);
  }
});

test("a click leaves out the session of the next prompt, and only of that one", async () => {
  const view = await withSession();
  click(view, "sharpen-reads-leave");
  assert.deepEqual([reads(view), sends(view)], ["Only your text", "Enter sends only your text to Claude Code."]);
  click(view, "sharpen-reads-use");
  assert.equal(reads(view), "Sidebar speed");
  click(view, "sharpen-reads-leave");
  // Another terminal has another session, which nobody left out.
  app.panes[0].terminal = "t2";
  app.live.t2 = { profile: "claude-default", id: ID("c") };
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Sidebar speed");
  app.panes[0].terminal = "t1";
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Only your text");
  enter(view, "write a parser");
  await until(() => actions().includes("run"), "the run starts");
  assert.equal(requests()[0].session, null);
  Object.assign(app.entries[0], { state: "done", result: "Do it." });
  await idle();
  assert.equal(reads(view), "Sidebar speed");
  assert.equal(says(view, `reads-${app.entries[0].id}`), "Only your text", "the thread goes on as it began");
});

test("a session that Sharpen cannot read gives the reason, and the prompt still goes", async () => {
  for (const [args, reason] of [
    [["grok"], "Sharpen cannot read Grok sessions, only those of Claude Code and Codex."],
    [["claude", { terminal: "box/t1" }], "This session is on box. Sharpen reads only sessions on this Mac."],
    [["claude", {}, {}], "Sharpen cannot tell which session this terminal has."],
  ]) {
    const view = await withSession(...args);
    assert.deepEqual([reads(view), why(view), sends(view)], ["Only your text", reason, "Enter sends only your text to Claude Code."]);
    assert.equal(drawn(view, "sharpen-reads-leave"), undefined);
    enter(view, "next step");
    await until(() => actions().includes("run"), "the run starts");
    assert.equal(requests()[0].session, null);
    app.entries[0].state = "failed";
    await idle();
  }
});

test("with no session, a prompt reads the repo of the terminal", async () => {
  const view = await panel([], { ...agent("zsh", { program: { key: "zsh", name: "zsh", shell: true } }), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/tree": ["/src/shop/feat", "/src/shop/.git"] } });
  assert.deepEqual([reads(view), sends(view)], ["shop", "Enter sends the instructions, README and file names of shop and your text to Claude Code."]);
  enter(view, "add dark mode");
  await until(() => actions().includes("run"), "the run starts");
  assert.deepEqual([requests()[0].session, requests()[0].repo], [null, SHOP]);
  Object.assign(app.entries[0], { state: "failed", error: "No." });
  await idle();
  assert.equal(starting(view.render(cx), "sharpen-again-")[0].$accessibility_label, "Try again. Uses Opus 5.6 · Low and sends the instructions, README and file names of shop to Claude Code");
  app.panes[0].cwd = "/tree";
  assert.equal(reads(view), "Looking at this terminal…");
  enter(view, "too early");
  assert.deepEqual([Object.keys(app.files).length, draft(view).value()], [1, "too early"]);
  await idle();
  assert.equal(reads(view), "shop");
  // A folder with no repo, or on another machine.
  app.panes[0].cwd = "/elsewhere";
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Only your text");
  app.spaces[0].machine = "box";
  assert.equal(reads(view), "Only your text");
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

test("the repo is the one of the shown terminal, as it is now", async () => {
  const view = await panel([], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/two": ["/src/two", "/src/two/.git"] } });
  assert.equal(reads(view), "shop");
  // The keyboard is in the panel, and the user chose another tab.
  app.focused = { pane: "p" };
  app.panes.push({ pane: "q", terminal: "y", tab: "u", cwd: "/two", focused: true, title: "zsh", name: null });
  app.spaces[0].tabs = [{ id: "t", name: "1", named: false }, { id: "u", active: true, name: "2", named: false }];
  view.render(cx);
  await idle();
  assert.equal(reads(view), "two");
  // A new repo in the same folder shows at the next opening.
  app.repos["/two"] = ["/two", "/two/.git"];
  view.composer.repo.forget();
  view.render(cx);
  await idle();
  assert.equal(view.composer.repo.found.repo.path, "/two/.git");
});

test("a session that starts is found a moment later", async () => {
  const next = Promise.withResolvers(), view = await panel([], agent("claude", {}, {}));
  app.pause = next.promise;
  view.render(cx);
  await until(() => app.sleeps.length, "the wait for another look");
  assert.match(why(view), /cannot tell/);
  app.live.t1 = { profile: ORDERS.profile, id: ORDERS.id };
  next.resolve();
  await idle();
  assert.equal(reads(view), "Sidebar speed");
  assert(app.sleeps.every((ms) => ms === 2000));
  // It does not look forever.
  const other = await withSession("claude", {}, {});
  assert.equal(app.looks.length, 6);
  other.close();
});

test("a session with no reply yet is read after its first reply", async () => {
  for (const args of [["nvim"], ["zsh", { program: { key: "zsh", name: "zsh", shell: true } }]]) {
    const view = await withSession(...args);
    assert.deepEqual([reads(view), app.looks], ["Only your text", []]);
  }
  const view = await panel([], { ...agent(), unread: { [ORDERS.profile]: "This session has no reply to continue yet." } });
  view.render(cx);
  await idle();
  assert.deepEqual([reads(view), why(view)], ["Only your text", "This session has no reply to continue yet."]);
  // Its first reply changes the status, and then Sharpen can read it.
  app.unread = {};
  app.agents = [{ address: "t1", since: 2 }];
  view.render(cx);
  await idle();
  assert.equal(reads(view), "Sidebar speed");
});

test("Enter sends nothing if the terminal has another session than the one on screen", async () => {
  const view = await withSession();
  app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
  enter(view, "next step");
  await idle();
  assert.deepEqual([app.files, draft(view).value(), view.history.threads(), view.threads.open.size], [{}, "next step", [], 0]);
  assert.match(text(view.render(cx)), /“next step” was not sent\. This terminal has another session now/);
  await idle();
  // The tab has a name of its own, so only the last prompt tells the two sessions apart.
  assert.match(sends(view), /“Sidebar speed”.*“prompt of d”/);
  draft(view).emit("submit", cx, {});
  await until(() => actions().includes("run"), "the run starts");
  assert.equal(requests()[0].session.id, ID("d"));
  app.entries[0].state = "failed";
  await idle();
});

test("Enter sends nothing if the terminal changed after the line was drawn", async () => {
  const view = await withSession();
  assert.equal(reads(view), "Sidebar speed");
  app.panes[0].program = { key: "zsh", name: "zsh", shell: true }; // the agent ended, with no new frame yet
  enter(view, "next step");
  await idle();
  assert.deepEqual([app.files, draft(view).value()], [{}, "next step"]);
  assert.match(text(view.render(cx)), /The terminal changed, so nothing was sent/);
});

test("a new prompt that could not be saved still leaves out the session", async () => {
  const view = await withSession(), { write } = app;
  click(view, "sharpen-reads-leave");
  app.write = async () => { throw Error("disk full"); };
  enter(view, "secret work");
  await idle();
  assert.deepEqual([draft(view).value(), reads(view)], ["secret work", "Only your text"]);
  app.write = write;
  enter(view, "secret work");
  await until(() => requests().length, "the run starts");
  assert.equal(requests()[0].session, null);
  app.entries[0].state = "failed";
  await idle();
  assert.equal(reads(view), "Sidebar speed", "only that prompt");
});
