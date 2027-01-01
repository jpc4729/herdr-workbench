#!/usr/bin/env node
// The list of branches: a virtual list with its actions below it, its "…" and its filter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, names } from "../support/host.mjs";
import { repoTest } from "../support/repo.mjs";

const { BranchList } = await import("../../../../../herdr-app/mods/start/view/branch-list.js");

/** Git's refs with `count` local branches that have no worktree. */
const topics = (count) => Array.from({ length: count }, (_, i) => `refs/heads/topic-${i}\t\t\t`).join("\n");

await repoTest("a long branch list shrinks above its actions, and scrolls with them in a short window", async ({ at, replies }) => {
  replies["for-each-ref"] = topics(15);
  replies.wt = '{"items":[]}';
  replies.prune = '[{"branch":"topic-0"}]';
  const ui = at("org/long");
  await ui.settle();
  const pinned = ["rs-a:branch", "rs-a:cleanup"], { viewport_size } = window;
  assert.equal(ui.get("rs-branches").$keys.length, 19);
  assert.ok(pinned.every((id) => ui.shows(id)));
  try {
    window.viewport_size = () => ({ width: 560, height: 160 });
    ui.cx.notify();
    const short = ui.get("rs-branches").$keys;
    assert.deepEqual(short.slice(-2), ["a:branch", "a:cleanup"]);
    assert.ok(!pinned.some((id) => ui.shows(id)));
    ui.key("up");
    ui.draw();
    assert.equal(ui.view.list.branches.scroll.at, short.length - 1, "the row with the cursor comes into view");
    ui.view.steps.reads.lists.checkouts.warning = "No remote";
    ui.view.steps.updateChoices();
    window.viewport_size = () => ({ width: 560, height: 90 });
    ui.cx.notify();
    assert.equal(ui.get("rs-branches").$keys[0], "warning");
  } finally {
    window.viewport_size = viewport_size;
    ui.cx.notify();
  }
  assert.equal(ui.get("rs-branches").$keys.length, 19);
  assert.match(ui.text(), /Cannot read the remote branches: No remote/);
  assert.equal(ui.get("rs-warning").$role, "alert");
  assert.doesNotMatch(ui.text(), /Nothing here has/);
  ui.type("zebra");
  assert.match(ui.text(), /Cannot read the remote branches: No remote Nothing here has “zebra”\./);
});

await repoTest("typing replaces the branch rows, and what was drawn before runs nothing", async ({ at, replies, cx }) => {
  replies.worktree = "worktree /org/type/main\nbranch refs/heads/main\n";
  replies["for-each-ref"] = "refs/heads/topic\t\t\t";
  const ui = at("org/type");
  await ui.settle();
  const first = ui.get("rs-branches"), pinned = ui.get("rs-a:branch");
  assert.deepEqual(first.$keys, ["h:Worktrees", "w:/org/type/main", "h:Local branches", "b:topic"]);
  ui.get("rs-branch-area").$on_mouse_move({ local_position: { x: 0, y: first.$height[0] * 2 + first.$height[1] + 1 } }, cx);
  assert.ok(ui.shows("actions-b:topic"), "the row under the pointer shows its actions");
  ui.key("down");
  ui.draw();
  assert.equal(ui.view.list.branches.scroll.at, 3);
  ui.key("down");
  ui.draw();
  assert.equal(ui.view.list.branches.scroll.at, 3, "an action below the list needs no scroll");
  ui.type("top");
  assert.match(ui.row(), /^topic/);
  const filtered = ui.get("rs-branches");
  assert.deepEqual(filtered.$keys, ["h:Local branches", "b:topic"]);
  first.$on_item_click("b:topic", cx);
  first.$on_item_secondary_click("b:topic", {}, cx);
  pinned.$on_click({}, cx);
  assert.equal(ui.view.steps.step, "checkouts");
  ui.get("rs-branch-area").$on_mouse_down.left({ local_position: { x: 390 }, bounds: { width: 400 } });
  filtered.$on_item_click("b:topic", cx);
  assert.deepEqual([ui.view.steps.step, ui.view.steps.subject], ["actions", { path: null, branch: "topic" }], "a press on its … opens the actions");
});

await repoTest("a name that matches no branch offers to create it, and the list says that nothing matches", async ({ at }) => {
  const ui = at("org/create");
  await ui.settle();
  ui.type("fix/new-one");
  assert.match(ui.text(), /Nothing here has “fix\/new-one”\./);
  assert.match(ui.row(), /^Create worktree “fix\/new-one”…/);
  ui.click("rs-filter-clear");
  assert.deepEqual([ui.view.steps.query, names(ui)[0]], ["", "main"]);
  ui.choose("New worktree…");
  assert.deepEqual([ui.view.steps.step, ui.view.steps.title()], ["branch", "create › New worktree"]);
  ui.click("dialog-back");
  assert.match(ui.row(), /^New worktree…/);
  ui.click("dialog-close");
  assert.deepEqual(app.closed, ["o1"]);
});

test("the pointer's window px count in script px at the zoom, for the hovered row and the \"…\" lane", () => {
  app.zoom = 2;
  try {
    const list = Object.assign(new BranchList(), { scroll: { offset: () => ({ x: 0, y: 0 }) } });
    // At zoom 2, window y 100 is script y 50: the first row, under a 24 px header.
    list.trackHover({ local_position: { x: 0, y: 100 } }, [24, 31, 31], [{ header: "Worktrees" }, { at: 0 }, { at: 1 }], { notify() {} });
    assert.equal(list.hovered, 0);
    // An 800 px wide list is 400 script px: the lane starts 28 script px, 56 window px, from its end.
    assert.equal(list.onActionsLane({ local_position: { x: 760, y: 0 }, bounds: { width: 800 } }), true);
    assert.equal(list.onActionsLane({ local_position: { x: 700, y: 0 }, bounds: { width: 800 } }), false);
  } finally {
    delete app.zoom;
  }
});
