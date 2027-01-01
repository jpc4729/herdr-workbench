#!/usr/bin/env node
// The bar at the left edge with its foot, and what it does for a list that does not show.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import { counted } from "../../../../support/herdr.mjs";
import { checkouts, listsCheckouts } from "../../../../support/projects.mjs";
import {
  Spaces, agent, app, drawn, aspen, assertSpacesIcon, closedRec, context, feat, getRow, home, images, indexAnswer, layoutTree, main, nodes, savedRow, setView, setup,
  accountsApp, asksIndex, codexIn, run, sidebar, space, src, storage, uuid, withStandIn,
} from "../../../../support/hosts/spaces.mjs";

const { projectsOf } = await import("../../../../../../herdr-app/mods/spaces/model/projects.js");
const { projectList } = await import("../../../../../../herdr-app/shared/window/layout/views.js");

const PINS = "kit/aspen\nkit/setup\n";
const part = new AsyncLocalStorage(); // which copy waits for the command

/** Runs the parts of Spaces as Herdr does: a command reaches the copies on screen, the layout follows the commands, and
 * each part has a localStorage of its own. `old`: what an earlier version saved in that of the list. */
async function desktop(list, names, check, terminals = [], old = {}) {
  const local = new Map([["list", new Map(Object.entries(old).map(([key, value]) => [key, JSON.stringify(value)]))]]), one = globalThis.localStorage;
  const mine = () => local.get(part.getStore()) ?? local.set(part.getStore(), new Map()).get(part.getStore());
  globalThis.localStorage = { getItem: (key) => mine().get(key) ?? null, setItem: (key, value) => { mine().set(key, String(value)); }, removeItem: (key) => { mine().delete(key); } };
  const waiting = new Map(), every = [], cx = context(), look = { hidden: false, active: "spaces", noAgents: true };
  let after = [], keyboard = null, pins = PINS;
  Object.assign(app, { home, notes: [], overlays: [], runs: [], requests: {} });
  Object.assign(cx, {
    stop_propagation() {},
    focus_handle: () => { const handle = { focus() { keyboard = handle; }, is_focused: () => keyboard === handle, release() { handle.released = true; } }; return handle; },
    timer: { after: (ms, fn) => { after.push(fn); }, every: (ms, fn) => { every.push([ms, fn]); } },
  });
  const { spawn } = cx;
  cx.spawn = (fn) => Object.assign(spawn(fn), { is_done: () => true });
  const settle = async () => {
    for (let i = 0; i < 6; i++) await cx.sleep();
    for (const fn of after.splice(0)) fn(cx);
  };
  const run = (name, args) => {
    app.runs.push(args === undefined ? [name] : [name, args]);
    if (name === "layout.hide" || name === "layout.show") look[args.id === "agents" ? "noAgents" : "hidden"] = name === "layout.hide";
    if (name === "layout.select") look.active = args.child;
  };
  // What it needs of the computer: only the pins.
  const exec = async (file, args) => listsCheckouts(file, args) ? checkouts("kit/aspen/main", "kit/setup/main") : { code: 1, stdout: "", stderr: "" };
  const own = {
    run, exec, readTextFile: async () => pins, home: () => home, layout: () => layoutTree(look), spaces: () => list.map((x) => x.s), panes: () => list.flatMap((x) => x.ps), terminals: () => terminals,
    nextCommand: () => new Promise((resolve) => { waiting.set(part.getStore(), resolve); }),
    updates: () => app.updates ?? { app: {}, mode: "auto" },
    keys: () => [{ section: "global", action: "workbench-spaces.view-spaces", keys: "cmd-1" }],
    window: () => ({ platform: "macos", active: true, visible: true }), props: () => ({ part: part.getStore() }),
  };
  const before = Object.fromEntries(Object.keys(own).map((name) => [name, globalThis.herdrStandIn[name]]));
  Object.assign(globalThis.herdrStandIn, own);
  const open = [];
  /** @param {string} name */
  const start = (name) => part.run(name, () => {
    const view = new Spaces();
    view.init({}, cx);
    if (name === "list") Object.assign(view.part.folds, { folded: new Set(), herds: new Set() });
    open.push(view);
    return view.part;
  });
  globalThis.sidebarWidth = 300;
  try {
    const views = Object.fromEntries(names.map((name) => [name, start(name)]));
    const shown = () => names.filter((name) => name !== "list" || (!look.hidden && look.active === "spaces"));
    const draw = async () => {
      const trees = {};
      for (let i = 0; i < 2; i++) {
        for (const name of shown()) trees[name] = part.run(name, () => drawn(views[name], cx));
        await settle();
      }
      return trees;
    };
    await draw();
    await check({
      views, draw, look, cx, start, local,
      /** Sends a command to each copy on screen, and gives what they ran. */
      send: async (command) => {
        const from = app.runs.length;
        for (const name of shown()) waiting.get(name)?.(command);
        await settle();
        return app.runs.slice(from);
      },
      click: async (tree, id) => {
        const from = app.runs.length;
        getRow(tree, id).click(null, cx);
        await settle();
        return app.runs.slice(from);
      },
      tick: async () => { for (const [, fn] of every) fn(cx); await settle(); },
      pins: (text) => { pins = text; app.requests["workbench-start.pinsChanged"] = (app.requests["workbench-start.pinsChanged"] ?? 0) + 1; },
    });
  } finally {
    for (const view of open) view.close();
    Object.assign(globalThis.herdrStandIn, before);
    globalThis.localStorage = one;
    Object.assign(app, { home: null, requests: {}, runs: [], overlays: [], updates: undefined });
    storage.clear();
  }
}

const buttons = (tree) => [...nodes(tree)].filter((el) => "click" in el);

await test("each view has a button, which opens it, and closes the sidebar if the view already shows", () =>
  desktop([], ["bar"], async ({ draw, click, look }) => {
    const bar = async () => (await draw()).bar, on = async () => buttons(await bar()).filter((el) => el.selected).map((el) => el.id);
    assert.deepEqual(buttons(await bar()).map((el) => [el.id, el.label]), [
      ["view-spaces", "Close Spaces (⌘1)"], ["view-sessions", "Sessions"], ["view-files", "Explorer"], ["go-to-file", "Go to file, tab or text"],
    ]);
    for (const el of buttons(await bar())) assert.equal(el.tip, el.label);
    assert.deepEqual(await on(), ["view-spaces"]);
    assert.deepEqual(await click(await bar(), "view-files"), [["layout.select", { stack: "sidebar-view", child: "files" }]]);
    assert.deepEqual(await on(), ["view-files"]);
    assert.deepEqual(await click(await bar(), "view-sessions"), [["layout.select", { stack: "sidebar-view", child: "spaces" }]]);
    assert.deepEqual([await on(), app.requests["workbench-spaces.view"]], [["view-sessions"], "sessions"]);
    assert.deepEqual(await click(await bar(), "view-sessions"), [["layout.hide", { id: "sidebar" }]]);
    assert.deepEqual([await on(), look.hidden], [[], true], "a closed sidebar marks no view");
    assert.deepEqual(await click(await bar(), "view-sessions"), [["layout.show", { id: "sidebar" }]]);
    assert.deepEqual(await click(await bar(), "go-to-file"), [["workbench-tabs.find"]]);
  }));

await test("the view that shows has a filled icon on a gray tile, and nothing else marks it", () =>
  desktop([], ["bar"], async ({ draw, look }) => {
    const filled = { "view-spaces": "layers-filled", "view-sessions": "list-bold", "view-files": "files-filled" };
    for (const [view, active] of [["spaces", "spaces"], ["sessions", "spaces"], ["sessions", "files"]]) {
      setView(view);
      look.active = active;
      const shown = active === "files" ? "view-files" : `view-${view}`;
      for (const el of buttons((await draw()).bar)) {
        const on = el.id === shown;
        assert.deepEqual([el.selected, "fillColor" in el && el.fillColor], [on, on && "selected"], el.id);
        assert.equal(images(el).includes(filled[el.id]), on, el.id);
        if (on) assertSpacesIcon([...nodes(el)].find((x) => typeof x.file === "string").file);
        assert.deepEqual(el.flat(Infinity).filter((x) => typeof x === "string"), [], "no text and no line");
      }
    }
  }));

await test("Sessions hides the Agents block below it, and the other views show it again", () =>
  desktop([], ["bar"], async ({ draw, look }) => {
    look.noAgents = false;
    for (const [view, active, hidden] of [["sessions", "spaces", true], ["sessions", "files", false], ["sessions", "spaces", true], ["spaces", "spaces", false]]) {
      setView(view);
      look.active = active;
      await draw();
      assert.equal(look.noAgents, hidden, `${view} ${active}`);
    }
    look.noAgents = true;
    await draw();
    assert.equal(look.noAgents, true, "a block that the user hid stays hidden");
  }));

await test("Spaces has a red mark and says how many agents need you, also while the sidebar is closed", async () => {
  const list = [agent("A", main, { status: "blocked" }), agent("B", feat, { branch: "feat/x", status: "blocked" }), agent("C", setup, { status: "done" })];
  await desktop(list, ["bar"], async ({ draw, look }) => {
    const spaces = async () => getRow((await draw()).bar, "view-spaces");
    const mark = (el) => el.some((x) => x.fillColor === "blocked");
    assert.deepEqual([(await spaces()).label, mark(await spaces())], ["Close Spaces (⌘1), 2 need you", true]);
    look.hidden = true;
    list[0].ps[0].status = "working";
    assert.deepEqual([(await spaces()).label, mark(await spaces())], ["Spaces (⌘1), 1 needs you", true]);
    list[1].ps[0].status = "idle";
    assert.deepEqual([(await spaces()).label, mark(await spaces())], ["Spaces (⌘1)", false], "an unread result is not urgent");
  });
});

test("the Explorer gets each row of Spaces that has a folder, with the open checkouts of a project", () => {
  const other = `${src}kit/other/main`;
  const { items } = sidebar([
    agent("A", main), agent("B", feat, { branch: "feat/x" }), agent("Far", "/r/app", { machine: "dev", branch: "dev" }), agent("Notes", `${home}/notes`, { branch: null }),
  ], [], [], [{ key: "kit/other", path: other }]);
  assert.deepEqual(projectsOf(items).map(({ key, name, places }) => [key, name, places.map(({ path, on, branch }) => [path, on, branch])]).toSorted(), [
    [items.find((x) => x.place?.path === `${home}/notes`).place.key, "notes", [[`${home}/notes`, null, null]]],
    [items.find((x) => x.place?.machine === "dev").place.key, projectsOf(items).find((x) => x.places[0].on === "dev").name, [["/r/app", "dev", "dev"]]],
    ["kit/aspen", "aspen", [[main, null, "main"], [feat, null, "feat/x"]]],
    ["kit/other", "other", [[other, null, null]]],
  ].toSorted());
});

await test("the bar gives the projects to the Explorer after the first read of the pins, and again after a change", async () => {
  const list = [agent("A", main)];
  await desktop(list, ["bar"], async ({ draw, pins }) => {
    await draw();
    assert.deepEqual(projectList().map(({ key }) => key), ["kit/aspen", "kit/setup"]);
    const first = projectList();
    await draw();
    assert.equal(projectList(), first, "nothing is written again without a change");
    list.push(agent("B", feat, { branch: "feat/x" }));
    pins("kit/aspen\n");
    await draw();
    await draw();
    assert.deepEqual(projectList().map(({ key, places }) => [key, places.map((place) => place.path)]), [["kit/aspen", [main, `${aspen}/feat-x`]]]);
  });
});

await test("a command runs once: in the list while it shows, and in the bar while it does not", async () => {
  const list = [agent("Here", main, { active: true, status: "working" }), agent("Waits", setup, { status: "blocked" })];
  await desktop(list, ["bar", "list", "foot"], async ({ views, draw, send, look }) => {
    const { bar, list: panel } = views;
    assert.equal(bar.host, panel.host, "both have the same engine, history and pins");
    const calls = [];
    panel.host.engine.gitCommand = (command) => { calls.push(command); };
    for (const [closed, active, worker] of [[false, "spaces", "list"], [true, "spaces", "bar"], [false, "files", "bar"], [false, "spaces", "list"]]) {
      Object.assign(look, { hidden: closed, active });
      await draw();
      assert.deepEqual(Object.entries({ bar: bar, list: panel }).filter(([, one]) => panel.host.works(one.part)).map(([name]) => name), [worker]);
      assert.deepEqual(await send("next-waiting"), [["pane.focus", { pane: "Waits-p0" }]], worker);
      bar.jump.last = panel.chosen.jump.last = null;
      assert.deepEqual(await send("git-fetch"), []);
      assert.deepEqual(calls.splice(0), ["git-fetch"], worker);
      await send("new");
      await send("accounts");
      assert.deepEqual(app.overlays.splice(0).map((x) => x.mod), ["workbench-start", "workbench-accounts"], worker);
      const opened = await send("view-files");
      assert.deepEqual(opened.map(([name]) => name), active === "files" ? [] : closed ? ["layout.select", "layout.show"] : ["layout.select"], worker);
      assert.deepEqual([look.hidden, look.active], [false, "files"]);
    }
  });
});

await test("the worktrees of a project open in the start popup, and those of another repository in Herdr's dialog", async () => {
  const list = [agent("Here", main, { active: true })];
  await desktop(list, ["bar"], async ({ send }) => {
    const opened = async (command) => {
      await send(command);
      return app.overlays.splice(0).map(({ mod, props: { repo, path, step, space, folder, action } }) => [mod, step ?? action, repo ?? space, path ?? folder]);
    };
    assert.deepEqual(await opened("new-worktree"), [["workbench-start", "branch", "kit/aspen", main]]);
    assert.deepEqual(await opened("open-worktree"), [["workbench-start", undefined, "kit/aspen", main]]);
    list[0] = agent("Far", "/r/app", { active: true, machine: "dev" });
    assert.deepEqual([await opened("new-worktree"), await opened("open-worktree")], [[["worktree", "new", "Far", "/r/app"]], [["worktree", "open", "Far", "/r/app"]]]);
  });
});

await test("the bar does the work that a dialog leaves, also while the list takes the other commands", () =>
  desktop([], ["list", "bar"], async ({ send }) => {
    const waiting = globalThis[Symbol.for("workbench.outlive.v1")], by = [];
    waiting.add(() => { by.push(part.getStore()); });
    await send("outlive");
    waiting.clear();
    assert.deepEqual(by, ["bar"]);
  }));

await test("a command right after the sidebar opens or closes runs once, before the bar draws again", () =>
  desktop([], ["bar", "list"], async ({ views, send, look }) => {
    const calls = [];
    views.list.host.engine.gitCommand = (command) => { calls.push(command); };
    for (const hidden of [true, false]) {
      look.hidden = hidden;
      await send("git-push");
      assert.deepEqual(calls.splice(0), ["git-push"], hidden ? "closed" : "open");
    }
  }));

await test("the background work runs in one part only, and a Git popup opens from the part on screen", async () => {
  await desktop([agent("A", main)], ["bar", "list"], async ({ views, draw, tick, look }) => {
    const { host } = views.list, calls = { ids: 0, fetch: 0 };
    host.sessions.lookAgain = () => { calls.ids++; };
    host.engine.questions.expire = () => { calls.fetch++; };
    host.engine.refreshDue = () => {};
    for (const hidden of [false, true]) {
      look.hidden = hidden;
      await draw();
      Object.assign(calls, { ids: 0, fetch: 0 });
      await tick();
      assert.deepEqual(calls, { ids: 1, fetch: 1 }, `the sidebar is ${hidden ? "closed" : "open"}`);
      const opened = [];
      for (const [name, one] of [["bar", views.bar], ["list", views.list]]) one.showOverlay = () => { opened.push(name); };
      host.engine.showOverlay({ mod: "workbench-confirm", width: 1, height: 1 });
      assert.deepEqual(opened, [hidden ? "bar" : "list"]);
    }
  });
});

await test("a closed list keeps the order of the spaces and the history of the sessions", async () => {
  const list = [agent("A", main), agent("X", setup), agent("B", main)];
  await desktop(list, ["bar", "list"], async ({ views, draw, look }) => {
    look.hidden = true;
    const seen = [];
    views.list.host.sessions.refresh = (items) => { seen.push(items.length); };
    app.runs = [];
    views.list.host.order.asked = null;
    await draw();
    assert.ok(app.runs.some(([name]) => name === "space.move"), "the sessions of a repo stand together in the order of the app");
    assert.ok(seen.length > 0);
  });
});

await test("only the part that works reads the sessions for a redraw, and the bar still says who needs you", async () => {
  const list = [agent("Here", main, { active: true }), agent("Waits", setup, { status: "blocked" })];
  await desktop(list, ["bar", "list"], async ({ views, draw, cx, look }) => {
    const label = async () => getRow((await draw()).bar, "view-spaces").label;
    for (const [hidden, bar, listed] of [[false, false, true], [true, true, false]]) {
      look.hidden = hidden;
      assert.match(await label(), /, 1 needs you$/);
      const looks = counted("panes");
      drawn(views.bar, cx);
      assert.equal(looks() > 0, bar, `the bar while the sidebar is ${hidden ? "closed" : "open"}`);
      if (!listed) continue;
      drawn(views.list, cx);
      assert.ok(looks() > 0);
    }
    list[1].ps[0].status = "working";
    look.hidden = false;
    assert.doesNotMatch(await label(), /needs you/);
  });
});

await test("one part acts while an old one still closes, and the host ends with the last part", () =>
  desktop([], ["bar", "list"], async ({ views, start, look, cx }) => {
    const { host } = views.list, bar = views.bar;
    const acts = (...parts) => parts.map(({ part }) => host.works(part));
    // A new layout can start its parts before the old ones end, and in each order.
    const list = start("list"), next = start("bar");
    assert.deepEqual([list.host === host, next.host === host], [true, true]);
    assert.deepEqual(acts(views.list, list, bar, next), [false, true, false, false]);
    views.list.close();
    look.hidden = true;
    drawn(next, cx);
    assert.deepEqual(acts(list, bar, next), [false, false, true]);
    views.bar.close();
    list.close();
    assert.equal(host.works(next.part), true, "without a list the bar does the work");
    next.close();
    assert.notEqual(start("list").host, host);
  }));

await test("what a part leaves half done when it closes does not hold the parts that stay", () =>
  desktop([], ["bar", "list"], async ({ views, start, cx }) => {
    const { host } = views.list, { engine, sessions } = host, now = Date.now();
    // Herdr cancels the tasks of the list at its end, so none of them says that it is done.
    engine.busy.set("/git", "pull");
    sessions.recovery.looking = host.accounts.asking = host.startData.loadingPins = true;
    const pins = host.startData.pins = [{ key: "kit/aspen" }];
    const { command } = engine.ask("pull", { op: "pull", path: main });
    views.list.close();
    const list = start("list");
    assert.deepEqual([list.host, list.engine === engine, host.engine.reads.closed], [host, false, false]);
    assert.deepEqual([host.sessions.recovery.looking, host.accounts.asking, host.startData.loadingPins], [false, false, false]);
    assert.equal(host.startData.pins, pins, "the rows keep their pins until the next read");
    // The command can still run, so its lock stays as long as that can take.
    assert.equal(host.engine.busy.get("/git"), "pull");
    assert.ok(engine.owner.expires > now && engine.owner.expires < Infinity);
    engine.owner.expires = now;
    assert.equal(host.engine.busy.has("/git"), false);
    // The dialog that the old engine opened still gets its answer, once.
    const ran = [];
    host.engine.request = async (op, path) => { ran.push([op, path]); };
    for (let i = 0; i < 2; i++) host.command(command, list, cx);
    await cx.sleep();
    assert.deepEqual([ran, host.engine.ask("pull", {}).command === command], [[["pull", main]], false]);
    assert.throws(() => engine.ask("pull", {}), /The sidebar closed/, "a late question of the old engine would have the ID of a new one");
    drawn(list, cx);
  }));

await test("the sessions that changed get one look from the host that stays, and none from the one of a list that closed", () =>
  desktop([], ["bar", "list"], async ({ views }) => {
    const { host } = views.list, asked = [], cx = context(), held = Promise.withResolvers();
    const items = run([codexIn("First", feat, "t1")]), raw = [{ address: "t1", state: "live", keep: true }];
    const report = (since) => host.sessions.followClosed(items, cx, raw, [{ address: "t1", since }]);
    const exec = async (_cmd, args) => { asked.push(JSON.parse(args.at(-1)).op); return indexAnswer(args, []); };
    await withStandIn("appHome", () => accountsApp, () => withStandIn("terminals", () => raw, () => withStandIn("exec", exec, async () => {
      report(1);
      await cx.settle();
      cx.sleep = () => held.promise;
      report(2);
      views.list.close();
      report(2);
      held.resolve();
      await cx.settle();
      assert.deepEqual(asked, ["identify", "identify"]);
    })));
  }));

await test("only the renewed host can confirm a close, and a forgotten account stays out", async () => {
  for (const forget of ["after", "before", "never"]) {
    await desktop([], ["bar", "list"], async ({ views }) => {
      const { host } = views.list, old = context(), next = context();
      const started = Promise.withResolvers(), held = Promise.withResolvers();
      const record = closedRec("fix", Date.now());
      const exec = async (_cmd, args) => {
        started.resolve();
        await held.promise;
        return indexAnswer(args, [savedRow(record.profile, record.id, "Fix", record.folder)]);
      };
      await withStandIn("exec", exec, async () => {
        host.sessions.confirmClosed({ ...record, cwd: record.folder, terminal: "t1" }, old);
        await started.promise;
        if (forget === "before") host.sessions.forget(record.profile, old);
        views.list.close();
        if (forget === "after") host.sessions.forget(record.profile, next);
        held.resolve();
        await old.settle();
        const kept = () => JSON.parse(storage.get("workbench-spaces.closed") ?? "[]").map((s) => s.id);
        assert.deepEqual(kept(), [], "the old task cannot write to history");
        host.sessions.followClosed([], next, []);
        await next.settle();
        assert.deepEqual(kept(), forget === "never" ? ["fix"] : [], forget);
      });
    });
  }
});

await test("the closed sessions are the same for the list and the bar, also those of an earlier version", async () => {
  const now = Date.now(), first = closedRec(uuid(1), now - 3000), last = closedRec(uuid(2), now - 1000);
  const old = { "workbench-spaces.closed": [last, first], "workbench-spaces.order": ["repo-kit/setup", "repo-kit/aspen"] };
  await desktop([], ["bar", "list"], async ({ views, draw, send, look, local }) => {
    const { sessions } = views.list.host, kept = () => sessions.availableClosed(Date.now()).map(({ id }) => id);
    assert.deepEqual([kept(), [...local.get("list").keys()]], [[last.id, first.id], []], "the old ones moved");
    assert.deepEqual(projectList().map(({ name }) => name), ["setup", "aspen"], "the Explorer has the order of Spaces");
    // The same command gives the same session, whatever shows.
    const reopened = async () => (await send("reopen-closed")).filter(([name]) => name === "space.new").map(([, { argv }]) => argv.at(-1));
    const exec = globalThis.herdrStandIn.exec;
    globalThis.herdrStandIn.exec = async (...args) => args[0] === "zsh" ? { code: 0, stdout: "", stderr: "" }
      : asksIndex(args[1]) ? indexAnswer(args[1], [first, last].map((r) => savedRow(r.profile, r.id, "", r.folder))) : exec(...args);
    look.hidden = true;
    await draw();
    assert.deepEqual(await reopened(), [last.id]);
    look.hidden = false;
    await draw();
    assert.deepEqual([await reopened(), kept()], [[first.id], []]);
    sessions.forget("claude-default", context());
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), []);
  }, [], old);
});

await test("the sessions of an account that was removed before the list first shows do not come back", async () => {
  const mine = closedRec("mine", Date.now() - 1000), other = { ...closedRec("other", Date.now() - 2000), profile: "claude-work" };
  await desktop([], ["bar"], async ({ send, start, cx }) => {
    await send("forget:claude-default");
    start("list");
    for (let i = 0; i < 6; i++) await cx.sleep();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map(({ id }) => id), ["other"]);
  }, [], { "workbench-spaces.closed": [mine, other] });
});

await test("old closed sessions join the shared ones once, and do not replace them", async () => {
  const now = Date.now(), older = closedRec("one", now - 9000), newer = closedRec("one", now - 1000), other = closedRec("two", now - 5000);
  storage.set("workbench-spaces.closed", JSON.stringify([newer]));
  storage.set("workbench-spaces.order", JSON.stringify(["repo-kit/aspen"]));
  await desktop([], ["bar", "list"], async () => {
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map(({ id, at }) => [id, at]), [["one", newer.at], ["two", other.at]]);
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.order")), ["repo-kit/aspen"]);
  }, [], { "workbench-spaces.closed": [other, older], "workbench-spaces.order": ["repo-kit/setup"] });
});

await test("a search that Insights gives back opens Sessions first, also from a closed sidebar", () =>
  desktop([], ["bar", "list"], async ({ draw, send, look }) => {
    look.hidden = true;
    await draw();
    const ran = await send("return-search");
    assert.deepEqual([app.requests["workbench-spaces.view"], ran.map(([name]) => name)], ["sessions", ["layout.show", "workbench-spaces.return-search:shown"]]);
  }));

await test("the foot has Accounts, the computer and Settings, and says when an update is ready", async () => {
  const list = [agent("A", main, { active: true })];
  await desktop(list, ["foot"], async ({ draw, click, cx }) => {
    const foot = async () => (await draw()).foot;
    assert.deepEqual(buttons(await foot()).map((el) => [el.id, el.label]), [["bar-accounts", "Accounts"], ["bar-computer", "Computer: this one"], ["bar-settings", "Settings"]]);
    await click(await foot(), "bar-accounts");
    await click(await foot(), "bar-computer");
    assert.deepEqual(app.overlays.map((x) => x.mod), ["workbench-accounts", "sheet-side"]);
    assert.deepEqual(await click(await foot(), "bar-settings"), [["app.settings"]]);
    list[0].s.machine = "dev";
    assert.equal(getRow(await foot(), "bar-computer").label, "Computer: dev");
    for (const [app_, mode, ready] of [[{ ready: true }, "auto", true], [{ available: "2" }, "ask", true], [{ available: "2", downloading: true }, "auto", false]]) {
      app.updates = { app: app_, mode };
      cx.notify();
      assert.equal(getRow(await foot(), "bar-settings").label, ready ? "Settings, an update is ready" : "Settings");
    }
  });
});

const agents = () => [
  agent("Works", main, { status: "working", active: true }), agent("Rests", main, { status: "idle" }), agent("Read me", setup, { status: "done" }),
  agent("Asks", feat, { branch: "feat/x", status: "blocked" }), agent("Leads", setup, { status: "working" }),
];
const helpers = [
  { address: "h1", parent: "Leads-t0", state: "live", status: "blocked", name: "Choose a name", program: { name: "Codex", icon: "icons/codex.svg", agent: true }, report: { state: "blocked", kind: "question" } },
  { address: "h2", parent: "Leads-t0", state: "live", status: "working", name: "Check types" },
  { address: "h3", parent: "Rests-t0", state: "exited", status: "error", name: "Old" },
];
const marks = (tree) => [...nodes(tree)].filter((el) => /^mark-/.test(el.id));

await test("a closed sidebar leaves a mark for each session that works or waits, the most urgent first, and a number for the others", async () => {
  await desktop(agents(), ["bar", "list"], async ({ draw, click, look }) => {
    assert.deepEqual(marks((await draw()).bar), [], "an open sidebar has no marks");
    look.hidden = true;
    const bar = async () => (await draw()).bar;
    assert.deepEqual(marks(await bar()).map((el) => el.id), ["mark-session-Asks-p0", "mark-session-Leads-p0", "mark-session-Read me-p0", "mark-session-Works-p0", "mark-idle"]);
    assert.deepEqual(marks(await bar()).slice(0, 4).map((el) => images(el).at(-1)), ["message-square-warning", "message-square-warning", "circle-check", "activity"], "the shape says the state too");
    const [asks, leads, , works, idle] = marks(await bar());
    assert.deepEqual([asks, works].map((el) => "fillColor" in el && el.fillColor), [false, "selected"], "the session on screen has the tile");
    for (const el of [asks, leads, works]) assert.equal(el.tabIndex, 0);
    assert.match(asks.label, /^Asks · .*feat\/x.*Needs you/);
    assert.match(leads.label, /^Choose a name · .*Needs you · Question\nSub-agent of Leads$/);
    assert.deepEqual([idle.label, idle.flat(Infinity)], ["1 other idle session. Show all sessions", ["1"]]);
    assert.deepEqual(await click(await bar(), "mark-session-Asks-p0"), [["pane.focus", { pane: "Asks-p0" }]]);
    assert.deepEqual(await click(await bar(), "mark-session-Leads-p0"), [["terminal.peek", { terminal: "h1" }]], "the sub-agent that asks, not its session");
    assert.deepEqual(await click(await bar(), "mark-idle"), [["layout.show", { id: "sidebar" }]]);
    assert.equal(app.requests["workbench-spaces.view"], "sessions");
    assert.deepEqual(marks(await bar()), []);
  }, helpers);
});

await test("the card of a mark has the title, the state with its reason, the place and the lead", async () => {
  await desktop(agents(), ["bar"], async ({ draw, look }) => {
    look.hidden = true;
    const { bar } = await draw(), cardOf = (id) => [...nodes(bar)].find((el) => el.id === `card-${id}`).popup.flat(Infinity).filter((x) => typeof x === "string");
    assert.deepEqual(cardOf("session-Asks-p0"), ["Asks", "Needs you", "aspen › feat/x"]);
    assert.deepEqual(cardOf("session-Leads-p0"), ["Choose a name", "Needs you · Question", "setup › main", "Sub-agent of Leads"]);
    assert.deepEqual(cardOf("session-Read me-p0"), ["Read me", "Done, unread", "setup › main"]);
  }, helpers);
});

await test("the keyboard reaches each mark, and Enter goes to its terminal", async () => {
  await desktop(agents(), ["bar"], async ({ draw, look, cx, views }) => {
    look.hidden = true;
    await draw();
    const { focus } = views.bar;
    assert.deepEqual(focus.listed.slice(3), ["go-to-file", ...marks((await draw()).bar).map((el) => el.id)]);
    focus.handles.get("mark-session-Asks-p0").focus();
    focus.keyMoved({ keystroke: "tab" }, cx);
    const mark = getRow((await draw()).bar, "mark-session-Asks-p0");
    assert.ok([...nodes(mark)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(mark.label)), "the words show beside the mark");
    app.runs = [];
    mark.keyDown({ keystroke: "enter" }, cx);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Asks-p0" }]]);
  });
  await desktop([space("Shell", [[{ cwd: main }]])], ["bar"], async ({ draw, look }) => {
    look.hidden = true;
    assert.deepEqual(marks((await draw()).bar), [], "a shell is no agent");
    assert.equal(getRow((await draw()).bar, "bar-marks"), undefined);
  });
});

await test("the keyboard moves through the bar in order, and a click leaves it in the terminal", () =>
  desktop([], ["bar"], async ({ views, draw, send }) => {
    const { focus } = views.bar;
    await draw();
    assert.deepEqual(focus.listed, ["view-spaces", "view-sessions", "view-files", "go-to-file"]);
    await send("focus");
    assert.ok(getRow((await draw()).bar, "view-spaces").focusHandle.is_focused(), "pane navigation goes to the view that shows");
    for (const el of buttons((await draw()).bar)) assert.equal(typeof el.ring, "function", "each one can show a focus ring");
  }));
