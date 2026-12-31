#!/usr/bin/env node
// Put both sides of the same checkout on screen, as in the Workbench layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, Changes, cx, focus, reset } from "../../../support/hosts/changes.mjs";
import { onClock } from "../../../support/clock.mjs";

const { Checkouts } = await import("../../../../../herdr-app/mods/spaces/git/checkout/checkouts.js");
const { autoFetch, AUTOFETCH_TICK } = await import("../../../../../herdr-app/mods/spaces/git/operations.js");
const { CONFIG_ARGS } = await import("../../../../../herdr-app/shared/git/config.js");
const { ProjectTree } = await import("../../../../../herdr-app/mods/files/tree/project.js");
const { branchState, remoteHint, topOf } = await import("../../../../../herdr-app/shared/git/checkout/facts.js");
const { default: Vitals } = await import("../../../../../herdr-app/mods/vitals/main.js");

test("a watched checkout at rest starts no program and requests no redraw for a minute", async (t) => {
  const calls = [], root = "/repo";
  let status = "", branch = "main";
  app.panes[0].cwd = root;
  focus(app.panes[0]);
  reset({ read: async () => null, exec: async (command, args) => {
    calls.push([command, ...args]);
    const stdout = args.includes("--git-common-dir") ? root + "/.git\n" + root + "/.git\n"
      : args.includes("--show-toplevel") ? root + "\n"
      : args.includes("symbolic-ref") ? "refs/heads/" + branch + "\n"
      : args.includes("for-each-ref") ? "origin/main\t\torigin\trefs/heads/main\tabcd\n"
      : args.includes("get-url") ? "https://github.com/kit/test.git\n"
      : args.includes("status") ? status : command === "gh" ? "[]" : "";
    return { code: 0, stdout, stderr: "" };
  } });
  const watches = new Map();
  t.mock.method(globalThis.fakeHerdr, "watchFolder", (path) => {
    const { promise, resolve } = Promise.withResolvers();
    const listeners = watches.get(path) ?? new Set();
    watches.set(path, listeners);
    listeners.add(resolve);
    return Object.assign(promise, { cancel() { listeners.delete(resolve); resolve([]); } });
  });
  await onClock(app, cx, async (pass) => {
    const spaces = new Checkouts(), panel = new Changes(), vitals = new Vitals();
    spaces.show([root], cx);
    spaces.refreshDue(cx);
    cx.timer.every(1000, () => spaces.refreshDue(cx));
    panel.init({}, cx);
    vitals.init({}, cx);
    await pass(5000);
    panel.render(cx);
    vitals.render(cx);
    assert.equal(spaces.git.get(root).branch, "main");
    assert.equal(panel.root, root);
    calls.length = app.redraws = 0;
    await pass(60000);
    assert.equal(calls.length, 0);
    assert.equal(app.redraws, 0);
    status = " M file\0";
    for (const signal of watches.get(root)) signal([root + "/file"]);
    await pass(3000);
    assert.equal(panel.files[0].path, "file");
    assert.equal(spaces.git.get(root).dirty, true);
    assert.equal(calls.filter(args => args.includes("status")).length, 1);
    // A HEAD event can land while the more limited status scan is waiting to start.
    for (const signal of watches.get(root)) signal([root + "/file"]);
    await pass(0);
    branch = "work";
    for (const signal of watches.get(root)) signal([root + "/.git/HEAD"]);
    await pass(5000);
    assert.equal(panel.branch.branch, "work");
    assert.equal(spaces.git.get(root).branch, "work");
    app.active = false;
    calls.length = 0;
    for (const signal of watches.get(root)) signal([root + "/file"]);
    await pass(5000);
    assert.deepEqual(calls, [], "inactive windows defer changes");
    app.active = true;
    await pass(3000);
    assert.ok(calls.some(args => args.includes("status")), "the window catches up");
    spaces.close();
    panel.close();
  });
});

const answer = (stdout = "", code = 0) => ({ code, stdout, stderr: code ? "temporarily unavailable" : "" });

function checkout(exec, more = {}) {
  for (const key of ["herdr.repoStatus.v2", "workbench.git.facts", "workbench.pulls.v1"]) globalThis[Symbol.for(key)].clear();
  app.panes[0].cwd = "/w";
  focus(app.panes[0]);
  reset({ read: async () => null, exec, ...more });
}

test("a watched parent retries an unreadable repository and stops when its count returns", async () => {
  let calls = 0;
  checkout(async (command, args) => {
    if (args.includes("--show-toplevel")) return answer("", 128);
    if (command === "sh") return answer("./api/.git\0");
    return ++calls === 1 ? answer("", 128) : answer(" M file\0");
  });
  await onClock(app, cx, async (pass) => {
    const panel = new Changes();
    panel.init({}, cx);
    await pass(5000);
    assert.equal(panel.repos.repos[0].files, null);
    await pass(61000);
    assert.equal(panel.repos.repos[0].files, 1);
    assert.equal(calls, 2);
    panel.close();
  });
});

test("Explorer retries a failed checkout lookup without waiting for an edit", async () => {
  let calls = 0;
  checkout(async (command, args) => {
    if (args.includes("--show-toplevel")) {
      if (++calls === 1) throw Error("cannot start git");
      return answer("/w\n");
    }
    if (command === "sh" && !args[1].includes("check-ignore")) return answer("/w\n\0f\0file\0");
    return answer(args.includes("status") ? " M file\0" : "");
  });
  await onClock(app, cx, async (pass) => {
    const tree = new ProjectTree({ changed: () => true }, "project", "/w", null);
    tree.start();
    tree.readFirst(cx);
    cx.timer.every(500, () => tree.refreshIfDue(cx));
    await pass(5000);
    assert.equal(tree.count, 0);
    await pass(61000);
    assert.equal(tree.count, 1);
    assert.equal(calls, 2);
    tree.stop();
  });
});

test("the visible file diff retries a failed read and goes idle after recovery", async (t) => {
  let calls = 0;
  const target = { root: "/w", on: null, file: { group: "changes", path: "file", status: "M", fresh: false } };
  checkout(async () => ++calls === 1 ? answer("", 128) : answer("@@ -1 +1 @@\n-old\n+new\n"), {
    props: { part: "diff", space: "s1" }, shared: { "workbench-changes.diff": { s1: { target } } },
  });
  app.panes.push({ pane: "d1", mod: "workbench-changes", tab: "t1" });
  t.after(() => app.panes.pop());
  await onClock(app, cx, async (pass) => {
    const panel = new Changes();
    panel.init({}, cx);
    panel.render(cx);
    await pass(5000);
    assert.equal(panel.diff.said?.kind, "failed");
    await pass(61000);
    assert.equal(panel.diff.said, null);
    assert.match(panel.diff.text, /\+new/);
    assert.equal(calls, 2);
    panel.close();
  });
});

// A branch with no upstream can still have a pull request on origin.
const origin = (args) => answer(args.includes("--show-toplevel") ? "/w\n"
  : args.includes("--git-common-dir") ? "/w/.git\n/w/.git\n"
  : args.includes("symbolic-ref") ? "refs/heads/main\n"
  : args.includes("for-each-ref") ? "\t\t\t\tabcd\n"
  : args.includes("get-url") ? "https://github.com/kit/api.git\n"
  : args.includes("remote") ? "origin\n" : "");

test("Git rediscovers pull requests if origin could not be read on a branch without an upstream", async () => {
  let urls = 0, lists = 0;
  checkout(async (command, args) => {
    if (command === "gh") { lists++; return answer("[]"); }
    if (args.includes("get-url") && ++urls === 1) return answer("", 128);
    return origin(args);
  });
  await onClock(app, cx, async (pass) => {
    const panel = new Changes();
    panel.init({}, cx);
    await pass(61000);
    assert.equal(panel.branch.publish.remote, "origin");
    assert.deepEqual([urls, lists], [1, 0]);
    await pass(245000);
    assert.equal(lists, 1);
    panel.close();
  });
});

test("Spaces retries a failed read of the remote for Publish even if the PR target is known", async () => {
  let calls = 0;
  checkout(async (command, args) => {
    if (command === "gh") return answer("[]");
    if (args.at(-1) === "remote" && ++calls === 1) return answer("", 128);
    return origin(args);
  });
  await onClock(app, cx, async (pass) => {
    const spaces = new Checkouts();
    spaces.show(["/w"], cx);
    spaces.refreshDue(cx);
    cx.timer.every(500, () => spaces.refreshDue(cx));
    await pass(5000);
    assert.equal(spaces.git.get("/w").publish.remote, null);
    await pass(305000);
    assert.equal(spaces.git.get("/w").publish.remote, "origin");
    assert.equal(calls, 2);
    spaces.close();
  });
});

for (const when of ["at launch", "after a settings change", "on refresh"]) test(`Spaces resumes auto-fetch when config fails ${when}`, async () => {
  const fail = when === "at launch" ? 1 : 2;
  let configs = 0, fetches = 0, available = false;
  checkout(async (command, args) => {
    if (command === "gh") return answer("[]");
    if (args.at(-1) === CONFIG_ARGS.at(-1)) {
      if (++configs < fail || available) return answer("pull.ff\nonly\0");
      await app.wait(1000); // The refresh overlaps an auto-fetch tick.
      return answer("", 128);
    }
    if (args.at(-1) === "--git-common-dir") return answer("/w/.git\n");
    return origin(args);
  });
  await onClock(app, cx, async (pass) => {
    const spaces = new Checkouts();
    spaces.net = new Map();
    spaces.runLogged = async () => { fetches++; return answer(); };
    spaces.show(["/w"], cx);
    spaces.refreshDue(cx);
    cx.timer.every(500, () => spaces.refreshDue(cx));
    cx.timer.every(AUTOFETCH_TICK, () => autoFetch(spaces, cx));
    await pass(AUTOFETCH_TICK - 500);
    if (when === "after a settings change") app.shared["workbench-git.changed"] = { scope: "all", previous: null, at: 1 };
    if (when === "on refresh") spaces.refreshGit(["/w"], cx);
    app.shared["workbench-git.autofetch:/w/.git"] = { autofetch: true };
    await pass(30000);
    assert.deepEqual([configs, fetches], [fail, 0], "wait for a successful read before fetching");
    available = true;
    await pass(130000);
    assert.equal(fetches, 1);
    assert.equal(spaces.configKnown.get("/w").ffOnly, true);
    spaces.close();
  });
});

for (const [name, read, previous, latest] of [
  ["root", (fresh) => topOf("/w", null, fresh), "/old\n", "/w\n"],
  ["remote", (fresh) => remoteHint("/w", "origin", null, fresh), "git@github.com:kit/old.git", "git@github.com:kit/api.git"],
  ["branch", (fresh) => branchState("/w", null, (args) => app.exec("git", args), fresh ? Infinity : 0), "refs/heads/old", "refs/heads/main"],
]) test(`a late ${name} lookup cannot replace a newer answer from the same millisecond`, () => onClock(app, cx, async () => {
  const first = Promise.withResolvers();
  let calls = 0;
  checkout(async (_command, args) => args.includes("for-each-ref") ? answer() : ++calls === 1 ? first.promise : answer(latest));
  const slow = read(true), current = await read(true);
  first.resolve(answer(previous));
  await slow;
  const before = calls;
  assert.deepEqual(await read(false), current);
  assert.equal(calls, before, "the newer answer stays cached");
}));
