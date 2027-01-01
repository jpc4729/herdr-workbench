#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { logPath } from "../../../../herdr-app/shared/paths.js";
import { Copy, hear, until } from "../../support/herdr.mjs";
import { app, appDir, getRow, main, nodes } from "../../support/hosts/spaces.mjs";

// Hold a config read while a second setting changes, with the host and Git in memory.
const tasks = [], commands = [], changed = [];
const preferences = new Map(), saved = new Map();
const key = `workbench-git.autofetch:${main}/.git`;
const cx = hear({
  timer: { after() {}, every() {} },
  focus_handle: () => ({ focus() {} }),
  notify() {},
  spawn(fn) { tasks.push(fn(cx)); },
  async sleep() {},
});
const reads = [];
let log = null; // the text of the log, or an error
let holdRead = null, release;
app.props = { path: main };
Object.assign(globalThis.herdrStandIn, {
  appHome: () => appDir,
  shared: (name) => preferences.get(name),
  setShared: (name, value) => { changed.push(name); preferences.set(name, value); },
  readTextFile: async (path) => { reads.push(path); if (log instanceof Error) throw log; return log; },
  async exec(command, args) {
    commands.push([command, ...args]);
    const reply = (stdout) => ({ code: 0, stdout, stderr: "" });
    if (args.includes("rev-parse")) return reply(`${main}\n${main}/.git\n`);
    if (args.includes("worktree")) return reply(`worktree /a/bare.git\nbare\n\nworktree ${main}\nbranch refs/heads/main\n\nworktree /a/feat\ndetached\n\n`);
    if (args.includes("--replace-all")) saved.set(args.at(-2), args.at(-1));
    if (args.includes("--unset-all")) saved.delete(args.at(-1));
    if (!args.includes("--show-origin")) return reply("");
    const config = [...saved].map(([k, v]) => "local\0file:.git/config\0" + k.toLowerCase() + "\n" + v + "\0").join("");
    if (holdRead) {
      holdRead.resolve();
      holdRead = null;
      await release.promise;
    }
    return reply(config);
  },
});
const { default: WorkbenchGit } = await import("../../../../herdr-app/mods/git/main.js");
const dialog = new WorkbenchGit();
dialog.init({}, cx);
await Promise.all(tasks);
test("opening Git settings for a checkout defaults to its repo and has no side effects", () => {
  assert.equal(dialog.settings.checkout, main);
  assert.equal(dialog.settings.repo, "kit/aspen");
  const pattern = new RegExp(commands.find((args) => args.includes("--show-origin")).at(-1));
  assert.equal(pattern.test("workbench.autofetch"), false);
  assert.equal(pattern.test("workbench.autofetchminutes"), false);
  assert.equal(pattern.test("herdr.autofetch"), false);
  assert.ok(commands.every(([program, prompt, git]) => program === "env" && prompt === "GIT_TERMINAL_PROMPT=0" && git === "git"), "Git never waits for a password");
  assert.ok(commands.every((args) => !args.includes("--global")));
  assert.ok(commands.every((args) => args.includes("rev-parse") || args.includes("worktree") || args.includes("--get-regexp")));
  assert.deepEqual(changed, []);
  assert.match(getRow(dialog.render(), "rg-settings").flat(Infinity).join(" "), /shared by all 2 checkouts of kit\/aspen\./, "the bare repo has no files");
  assert.equal(logPath(appDir), `${appDir}/git.log`);
  assert.deepEqual(reads, [`${appDir}/git.log`]);
});

test("overlapping changes keep both values, update the sidebar and stay in this repo", async () => {
  const started = Promise.withResolvers();
  release = Promise.withResolvers();
  holdRead = started;
  dialog.settings.apply("prune", true, cx);
  await started.promise;
  dialog.settings.apply("strategy", "merge", cx);
  await new Promise(setImmediate);
  release.resolve();
  await Promise.all(tasks);
  const view = dialog.settings.values();
  assert.equal(view.prune.value, true);
  assert.equal(view.strategy.value, "merge");
  assert.equal(view.strategy.overridden, true);
  const writes = commands.filter((args) => args.includes("--replace-all"));
  assert.deepEqual(writes.map((args) => args.slice(-7)), [
    ["-C", main, "config", "--local", "--replace-all", "fetch.prune", "true"],
    ["-C", main, "config", "--local", "--replace-all", "pull.rebase", "false"],
    ["-C", main, "config", "--local", "--replace-all", "pull.ff", "true"],
  ]);
  assert.deepEqual(changed, ["workbench-git.changed", "workbench-git.changed"]);
});

test("reset removes only the selected local setting", async () => {
  dialog.settings.apply("prune", null, cx);
  await Promise.all(tasks);
  assert.deepEqual(commands.find((args) => args.includes("--unset-all")).slice(-6),
    ["-C", main, "config", "--local", "--unset-all", "fetch.prune"]);
  assert.equal(dialog.settings.values().prune.value, false);
  assert.equal(dialog.settings.values().strategy.value, "merge");
});

test("Herdr stores both preferences by Git common directory without running Git", async () => {
  const before = commands.length;
  dialog.settings.apply("autofetch", true, cx);
  dialog.settings.apply("minutes", 30, cx);
  await Promise.all(tasks);
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { autofetch: true, minutes: 30 });
});

test("resetting auto-fetch disables it and preserves its interval without touching Git", async () => {
  const before = commands.length;
  dialog.settings.apply("autofetch", null, cx);
  await Promise.all(tasks);
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { minutes: 30 });
  assert.equal(dialog.settings.values().autofetch.value, false);
});

test("in a short Git dialog the toolbar scrolls with the output and leaves space below the tabs", () => {
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  try {
    const view = new WorkbenchGit();
    view.init({}, { ...cx, spawn() {} });
    Object.assign(view, { tab: "output" });
    Object.assign(view.log, { checkout: main, rows: [] });
    const root = view.render();
    const list = getRow(root, "rg-log");
    assert.equal(list.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(list, "rg-filter"));
    assert.ok(getRow(list, "rg-terminal"));
    assert.ok(getRow(root, "rg-tabs"));
    assert.equal(getRow(root, "rg-esc"), undefined);
    view.settings.entries = [];
    view.showTab("settings", cx);
    const settings = getRow(view.render(), "rg-settings");
    assert.equal(settings.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(settings, "rg-minutes-4"));
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

/** A dialog with one of its tabs open, whose reads have ended. */
async function open(tab, own = {}) {
  app.props = { path: main, tab };
  const view = new WorkbenchGit();
  tasks.length = 0;
  view.init({}, { ...cx, ...own });
  view.render();
  await until(() => view.settings.entries && view.log.rows);
  await Promise.all(tasks);
  return view;
}
const entry = (path, more = {}) => JSON.stringify({ at: 1000, repo: "kit/aspen", path, argv: ["git", "fetch"], code: 0, ms: 5, stdout: "", stderr: "", ...more });

test("the output says each failure to read the log once, and shows the same log again after it", async () => {
  let drawn = 0, focused = 0;
  const count = hear({ ...cx, notify() { drawn++; }, spawn(fn) { tasks.push(fn(count)); }, focus_handle: () => ({ focus() { focused++; } }) });
  log = entry(main);
  const view = await open("output", count);
  const after = async (next) => {
    log = next;
    drawn = 0;
    view.log.read(count);
    await Promise.all(tasks);
    return [drawn, Boolean(getRow(view.render(), "rg-command-0")), Boolean(getRow(view.render(), "try-again"))];
  };
  const good = log, broken = Error("gone");
  assert.deepEqual(await after(good), [0, true, false]);
  assert.deepEqual(await after(broken), [1, false, true]);
  assert.deepEqual(await after(broken), [0, false, true]);
  focused = 0;
  getRow(view.render(), "try-again").click({}, count);
  assert.equal(focused, 1, "the button would take the keyboard with it");
  await Promise.all(tasks);
  assert.deepEqual(await after(good), [1, true, false]);
  log = null;
});

test("the output shows only its checkout, also if it read the log before Git named that", async () => {
  const { exec } = globalThis.herdrStandIn, named = Promise.withResolvers(), timers = [];
  globalThis.herdrStandIn.exec = async (command, args) => { if (args.includes("rev-parse")) await named.promise; return exec(command, args); };
  try {
    log = [entry("/elsewhere"), entry(main)].join("\n");
    app.props = { path: main, tab: "output" };
    const view = new WorkbenchGit();
    tasks.length = 0;
    view.init({}, { ...cx, timer: { after() {}, every: (_ms, fn) => timers.push(fn) } });
    assert.match(getRow(view.render(), "rg-log").flat(Infinity).join(" "), /Loading the Git commands…/);
    timers[0](cx);
    await tasks.at(-1);
    assert.ok(getRow(view.render(), "rg-command-1"));
    named.resolve();
    await Promise.all(tasks);
    assert.ok(getRow(view.render(), "rg-command-0"));
    assert.equal(getRow(view.render(), "rg-command-1"), undefined);
  } finally {
    globalThis.herdrStandIn.exec = exec;
    log = null;
  }
});

test("the output starts with the commands of its checkout, and reads what they printed once", async () => {
  let printed = 0;
  const parse = JSON.parse;
  JSON.parse = (text) => Object.defineProperty(parse(text), "stdout", { enumerable: true, get() { printed++; return ""; } });
  try {
    log = [entry("/elsewhere"), entry(main)].join("\n");
    const view = await open("output"), first = printed;
    assert.ok(getRow(view.render(), "rg-command-0") && !getRow(view.render(), "rg-command-1"));
    assert.equal(printed, first, "a draw does not go over long outputs");
    view.log.limit(false, cx);
    assert.ok(getRow(view.render(), "rg-command-1"));
  } finally {
    JSON.parse = parse;
    log = null;
  }
});

test("a setting with two keys is saved whole if the dialog closes between them, and so is the next one", async () => {
  const view = await open("settings"), { exec } = globalThis.herdrStandIn, first = Promise.withResolvers(), copy = new Copy(), own = copy.context(cx);
  globalThis.herdrStandIn.exec = async (command, args) => {
    const result = await exec(command, args);
    if (args.includes("pull.rebase")) await first.promise;
    return result;
  };
  try {
    changed.length = 0;
    copy.run(() => {
      view.settings.apply("strategy", "rebase", own);
      view.settings.apply("prune", true, own);
    });
    copy.close();
    first.resolve();
    await until(() => changed.length === 2);
    assert.deepEqual(["pull.rebase", "pull.ff", "fetch.prune"].map((name) => saved.get(name)), ["true", "true", "true"]);
  } finally { globalThis.herdrStandIn.exec = exec; }
});

test("two dialogs change a setting with two keys one after the other, and one that fails halfway changes nothing", async () => {
  const pull = () => ["pull.rebase", "pull.ff"].map((name) => saved.get(name)), views = [await open("settings"), await open("settings")], { exec } = globalThis.herdrStandIn, first = Promise.withResolvers();
  globalThis.herdrStandIn.exec = async (command, args) => {
    if (args.at(-1) === "only") await first.promise;
    return exec(command, args);
  };
  try {
    views[0].settings.apply("strategy", "ff-only", cx);
    await until(() => pull()[0] === "false");
    views[1].settings.apply("strategy", "rebase", cx);
    await new Promise(setImmediate);
    first.resolve();
    await Promise.all(tasks);
    assert.deepEqual(pull(), ["true", "true"], "the last choice, whole");
    for (const [before, after] of [[["true", "true"], ["true", "true"]], [[], [undefined, undefined]]]) {
      saved.clear();
      if (before.length) saved.set("pull.rebase", before[0]).set("pull.ff", before[1]);
      globalThis.herdrStandIn.exec = async (command, args) => args.at(-1) === "only" ? { code: 255, stdout: "", stderr: "error: disk full" } : exec(command, args);
      views[0].settings.apply("strategy", "ff-only", cx);
      await Promise.all(tasks);
      assert.deepEqual(pull(), after);
      assert.match(views[0].settings.failed.strategy, /disk full/);
    }
  } finally { globalThis.herdrStandIn.exec = exec; }
});

test("an inherited setting changes after Override, and Try again reads the settings again", async () => {
  saved.clear();
  let focused = 0;
  const view = await open("settings", { focus_handle: () => ({ focus() { focused++; } }) });
  const { exec } = globalThis.herdrStandIn, part = (id) => getRow(view.render(), id), words = () => part("rg-panel").flat(Infinity).join(" ");
  /** A link or a button that goes away would take the keyboard with it. */
  const press = (id) => {
    focused = 0;
    part(id).click({}, cx);
    assert.deepEqual([part(id), focused], [undefined, 1], id);
  };
  press("rg-link-prune");
  view.settings.apply("autofetch", true, cx);
  press("rg-link-autofetch");
  globalThis.herdrStandIn.exec = async (command, args) => args.includes("--show-origin") ? { code: 128, stdout: "", stderr: "fatal: bad config line 1" } : exec(command, args);
  try {
    part("rg-prune").change(true, cx);
    await Promise.all(tasks);
    assert.match(words(), /Cannot read the Git settings .*bad config line 1/);
  } finally { globalThis.herdrStandIn.exec = exec; }
  press("try-again");
  assert.doesNotMatch(words(), /Cannot read/);
  assert.equal(part("rg-link-prune"), undefined, "as it was before the failure");
  await Promise.all(tasks);
  assert.match(part("rg-link-prune").label, /^Use the inherited pruning/);
});

test("a setting that cannot be saved stays as it was and says why, until the next try", async () => {
  const view = await open("settings"), { exec } = globalThis.herdrStandIn, { value } = view.settings.values().prune;
  const shown = () => getRow(view.render(), "rg-settings").flat(Infinity).join(" ");
  globalThis.herdrStandIn.exec = async (command, args) => args.includes("fetch.prune") ? { code: 255, stdout: "", stderr: "error: could not lock config file .git/config: File exists\n" } : exec(command, args);
  try {
    view.settings.apply("prune", !value, cx);
    assert.match(shown(), / Saving /);
    await Promise.all(tasks);
    assert.match([...nodes(view.render())].find(({ role }) => role === "alert").join(""), /^Cannot save the pruning: .*could not lock config file/);
    assert.doesNotMatch(shown(), / Saving /);
    assert.equal(view.settings.values().prune.value, value);
  } finally { globalThis.herdrStandIn.exec = exec; }
  view.settings.apply("prune", !value, cx);
  assert.doesNotMatch(shown(), /Cannot save/);
  await Promise.all(tasks);
  assert.equal(view.settings.values().prune.value, !value);
});

test("a saved setting says so for a moment", async () => {
  const view = await open("settings"), { sleep } = cx, moment = Promise.withResolvers(), shown = () => getRow(view.render(), "rg-settings").flat(Infinity).join(" ");
  cx.sleep = () => moment.promise;
  try {
    view.settings.apply("prune", true, cx);
    await until(() => view.settings.status.prune === "saved");
    assert.match(shown(), /Fetch +Saved /);
    moment.resolve();
    await Promise.all(tasks);
    assert.doesNotMatch(shown(), /Fetch +Saved /);
  } finally { cx.sleep = sleep; }
});

test("the dialog takes the keyboard back once after it opens, unless the user moved on", async () => {
  const timers = [];
  let focused = 0;
  const own = { timer: { after: (_ms, then) => timers.push(then), every() {} }, focus_handle: () => ({ focus() { focused++; } }) };
  for (const [leave, expected] of [[() => {}, 1], [(root) => root.keyDown({ key: "tab" }, cx), 0], [(root) => root.presses.left[0]({}, cx), 0]]) {
    const view = await open("settings", own);
    leave(view.render());
    focused = 0;
    for (const then of timers.splice(0)) then(cx);
    assert.equal(focused, expected);
  }
});
