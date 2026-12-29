#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TABS, tabAfter, configChange,
  fieldWrites, strategyOf, otherStrategy, fieldValue, writeArgs, writeFailed, parseConfig,
  settings, originLabel, checkoutCount, logEntries, shownEntries, commandLine, duration, ago, outputMarkdown,
} from "../../../../herdr-app/mods/git/model.js";
import { logPath, repoLabel } from "../../../../herdr-app/shared/paths.js";
// Read the log in the same format as the sidebar writes it.
import { logLine, appendLog, gitArgv, fetchArgs } from "../../../../herdr-app/mods/spaces/git-commands.js";
import { app, appDir, aspen, getRow, main } from "../../support/spaces-host.mjs";

test("a settings write identifies its repository even when two saves share a timestamp", () => {
  const first = configChange("/r/.git", 123, 124);
  assert.deepEqual(first, { scope: "repo", commonDir: "/r/.git", previous: 123, at: 124 });
  assert.deepEqual(configChange("/s/.git", first, 124), { scope: "repo", commonDir: "/s/.git", previous: 124, at: 125 });
  assert.deepEqual(configChange("/s/.git", undefined, 126), { scope: "repo", commonDir: "/s/.git", previous: null, at: 126 });
});

test("left and right wrap between Settings and Output", () => {
  assert.deepEqual(TABS.map(([id]) => id), ["settings", "output"]);
  assert.equal(tabAfter("settings", "right"), "output");
  assert.equal(tabAfter("output", "right"), "settings");
  assert.equal(tabAfter("settings", "left"), "output");
  assert.equal(tabAfter("output", "left"), "settings");
  assert.equal(tabAfter("settings", "down"), null);
});

test("only pull and prune choices produce Git writes", () => {
  assert.deepEqual(fieldWrites("strategy", "merge"), [["pull.rebase", "false"], ["pull.ff", "true"]]);
  assert.deepEqual(fieldWrites("strategy", "rebase"), [["pull.rebase", "true"], ["pull.ff", "true"]]);
  assert.deepEqual(fieldWrites("strategy", "ff-only"), [["pull.rebase", "false"], ["pull.ff", "only"]]);
  assert.deepEqual(fieldWrites("strategy", null), [["pull.rebase", null], ["pull.ff", null]]);
  assert.deepEqual(fieldWrites("prune", true), [["fetch.prune", "true"]]);
  assert.deepEqual(fieldWrites("autofetch", false), []);
  assert.deepEqual(fieldWrites("minutes", 30), []);
  assert.deepEqual(fieldWrites("autofetch", null), []);
});

test("git's values map back to a strategy, and any other pair shows as it is", () => {
  assert.equal(strategyOf("false", "true"), "merge");
  assert.equal(strategyOf("yes", undefined), "rebase");
  assert.equal(strategyOf(null, "true"), "rebase");
  assert.equal(strategyOf("off", "ONLY"), "ff-only");
  assert.equal(strategyOf(undefined, "only"), "ff-only");
  for (const [rebase, ff] of [["merges", "true"], ["true", "only"], ["false", "false"], [undefined, undefined]]) {
    assert.equal(strategyOf(rebase, ff), null, `${rebase} ${ff}`);
  }
  assert.equal(otherStrategy("merges", "true"), "pull.rebase=merges, pull.ff=true");
  assert.equal(otherStrategy(undefined, undefined), "not set");
});

test("only Workbench preferences can opt in to auto-fetch or change the 10 minute interval", () => {
  const old = parseConfig("local\0file:.git/config\0workbench.autofetch\0local\0file:.git/config\0workbench.autofetchminutes\n15\0");
  assert.equal(settings(old).autofetch.value, false);
  assert.equal(settings(old).minutes.value, 10);
  assert.equal(fieldValue("prune", { "fetch.prune": "true" }), true);
  const view = settings([], { autofetch: true, minutes: 15 });
  assert.equal(view.autofetch.value, true);
  assert.equal(view.minutes.value, 15);
  assert.equal(settings([], { autofetch: "true" }).autofetch.value, false);
  for (const minutes of [0, -5, "soon", ""]) assert.equal(settings([], { minutes }).minutes.value, 10);
});

test("writes and resets always target the selected repository", () => {
  assert.deepEqual(writeArgs("/r/main", "pull.ff", "only"),
    ["GIT_TERMINAL_PROMPT=0", "git", "-C", "/r/main", "config", "--local", "--replace-all", "pull.ff", "only"]);
  assert.deepEqual(writeArgs("/r/main", "pull.ff", null),
    ["GIT_TERMINAL_PROMPT=0", "git", "-C", "/r/main", "config", "--local", "--unset-all", "pull.ff"]);
  assert.equal(writeFailed(0, "only"), false);
  assert.equal(writeFailed(5, null), false);
  assert.equal(writeFailed(5, "only"), true);
  assert.equal(writeFailed(255, null), true);
});

test("origin lines name the dotfiles, ~/.gitconfig, the repo or the scope that set a value", () => {
  const home = "/Users/me";
  const at = (scope, file) => ({ scope, origin: `file:${file}` });
  assert.equal(originLabel(at("global", "/Users/me/.config/git/gitconfig"), home), "Set in ~/.config/git/gitconfig");
  assert.equal(originLabel(at("global", "/Users/me/.gitconfig"), home), "Set in ~/.gitconfig");
  assert.equal(originLabel(at("local", ".git/config"), home), "Set for this repo");
  assert.equal(originLabel(at("worktree", "/r/.git/worktrees/x/config.worktree"), home), "Set for this checkout only (worktree config)");
  assert.equal(originLabel(at("system", "/etc/gitconfig"), home), "Set for this computer in /etc/gitconfig");
  assert.equal(originLabel({ scope: "command", origin: "command line:" }, home), "Set on git's command line");
  assert.equal(originLabel(null, home), "Not set: the default");
});

test("the scope label is owner/repo under managed projects, else the repo's folder", () => {
  assert.equal(repoLabel(main, `${main}/.git`, appDir), "kit/aspen");
  assert.equal(repoLabel("/tmp/proj/sub", "/tmp/proj/.git", appDir), "proj");
  assert.equal(repoLabel("/tmp/wt", "/tmp/proj.git", appDir), "proj");
  const porcelain = ["worktree /tmp/proj.git", "bare", "", "worktree /tmp/a", "HEAD aaa", "branch refs/heads/main", "", "worktree /tmp/b", "HEAD bbb", "detached", ""].join("\n");
  assert.equal(checkoutCount(porcelain), 2);
});

test("the config read keeps git's order, so the last value of a key wins, and an implicit value is true", () => {
  const out = ["global", "file:/h/.config/git/gitconfig", "pull.rebase\nfalse", "global", "file:/h/.gitconfig", "pull.rebase\ntrue",
    "local", "file:.git/config", "fetch.prune", ""].join("\0");
  const entries = parseConfig(out);
  assert.deepEqual(entries.map((e) => [e.scope, e.key, e.value]), [
    ["global", "pull.rebase", "false"], ["global", "pull.rebase", "true"], ["local", "fetch.prune", null],
  ]);
  const repo = settings(entries);
  assert.equal(repo.strategy.value, "rebase");
  assert.equal(repo.strategy.origin.origin, "file:/h/.gitconfig");
  assert.equal(repo.prune.value, true);
  assert.equal(repo.prune.overridden, true);
  assert.equal(repo.prune.winner, null);
  assert.equal(repo.strategy.overridden, false);
});

test("Output lists the log newest first, skips a cut line and filters by checkout", () => {
  const a = { at: 1000, repo: "kit/aspen", path: "/src/kit/aspen/main", argv: ["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"], code: 0, ms: 850, stdout: "", stderr: "From github.com:kit/aspen" };
  const b = { at: 2000, repo: "kit/aspen", path: "/src/kit/aspen/feat-x", argv: ["git", "pull"], code: 128, ms: 1530, stdout: "", stderr: "fatal: Not possible to fast-forward, aborting." };
  const entries = logEntries([JSON.stringify(a), '{"at": 15', JSON.stringify(b), ""].join("\n"));
  assert.deepEqual(entries, [b, a]);
  assert.deepEqual(shownEntries(entries, "/src/kit/aspen/main"), [a]);
  assert.deepEqual(shownEntries(entries, null), [b, a]);
  assert.equal(shownEntries(Array(150).fill(a), null).length, 100);
  assert.deepEqual(logEntries(null), []);
});

test("Output shows each command as typed, its duration and age, and its text in a fence it cannot close", () => {
  assert.equal(commandLine(["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"]), "git fetch --all");
  assert.equal(commandLine(["git", "-c", "core.sshCommand=ssh -o BatchMode=yes", "fetch"]), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch");
  assert.equal(duration(850), "850 ms");
  assert.equal(duration(1530), "1.5 s");
  assert.equal(duration(65000), "1 min 5 s");
  assert.equal(ago(0, 12 * 60000), "12 min ago");
  assert.equal(ago("2026-12-18T10:00:00Z", Date.parse("2026-12-18T13:30:00Z")), "3 h ago");
  assert.equal(ago(5000, 20000), "just now");
  assert.equal(outputMarkdown({ stdout: "Updating a..b\n", stderr: "x ``` y\n" }), "````\nUpdating a..b\nx ``` y\n````");
  assert.equal(outputMarkdown({ stdout: "", stderr: " \n" }), null);
});

test("Output reads the log as workbench-spaces writes it", () => {
  const fetch = { at: "2026-12-18T10:00:00.000Z", repo: "kit/aspen", path: main, argv: ["env", ...gitArgv(fetchArgs(false))], code: 0, ms: 850, stdout: "", stderr: "From /r\n" };
  const pull = { ...fetch, path: `${aspen}/feat`, argv: ["env", ...gitArgv(["pull"])], code: 1, stderr: "x".repeat(9000) };
  const text = appendLog(appendLog(null, logLine(fetch)), logLine(pull));
  const [newest, oldest] = logEntries(text);
  assert.deepEqual(oldest, fetch);
  assert.deepEqual([newest.path, newest.code, newest.stderr.length], [pull.path, 1, 8192]);
  assert.deepEqual(shownEntries([newest, oldest], fetch.path), [oldest]);
  assert.equal(commandLine(oldest.argv), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch --all");
  assert.equal(commandLine(newest.argv), "git pull");
});

// Hold a config read while a second setting changes, with the host and Git in memory.
const tasks = [], commands = [], changed = [];
const preferences = new Map(), saved = new Map();
const key = `workbench-git.autofetch:${main}/.git`;
const cx = {
  timer: { after() {}, every() {} },
  focus_handle: () => ({ focus() {} }),
  notify() {},
  spawn(fn) { tasks.push(fn(cx)); },
  async sleep() {},
};
const reads = [];
let holdRead = null, release;
app.props = { path: main };
Object.assign(globalThis.herdrStandIn, {
  appHome: () => appDir,
  shared: (name) => preferences.get(name),
  setShared: (name, value) => { changed.push(name); preferences.set(name, value); },
  readTextFile: async (path) => { reads.push(path); return null; },
  async exec(command, args) {
    commands.push([command, ...args]);
    const reply = (stdout) => ({ code: 0, stdout, stderr: "" });
    if (args.includes("rev-parse")) return reply(`${main}\n${main}/.git\n`);
    if (args.includes("worktree")) return reply(`worktree ${main}\n`);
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
  assert.equal(dialog.checkout, main);
  assert.equal(dialog.repo, "kit/aspen");
  const pattern = new RegExp(commands.find((args) => args.includes("--show-origin")).at(-1));
  assert.equal(pattern.test("workbench.autofetch"), false);
  assert.equal(pattern.test("workbench.autofetchminutes"), false);
  assert.equal(pattern.test("herdr.autofetch"), false);
  assert.ok(commands.every((args) => !args.includes("--global")));
  assert.ok(commands.every((args) => args.includes("rev-parse") || args.includes("worktree") || args.includes("--get-regexp")));
  assert.deepEqual(changed, []);
  assert.equal(logPath(appDir), `${appDir}/git.log`);
  assert.deepEqual(reads, [`${appDir}/git.log`]);
});

test("overlapping changes keep both values, update the sidebar and stay in this repo", async () => {
  const started = Promise.withResolvers();
  release = Promise.withResolvers();
  holdRead = started;
  dialog.apply("prune", true, cx);
  await started.promise;
  dialog.apply("strategy", "merge", cx);
  await new Promise(setImmediate);
  release.resolve();
  await Promise.all(tasks);
  const view = settings(dialog.entries);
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
  dialog.apply("prune", null, cx);
  await Promise.all(tasks);
  assert.deepEqual(commands.find((args) => args.includes("--unset-all")).slice(-6),
    ["-C", main, "config", "--local", "--unset-all", "fetch.prune"]);
  assert.equal(settings(dialog.entries).prune.value, false);
  assert.equal(settings(dialog.entries).strategy.value, "merge");
});

test("Herdr stores both preferences by Git common directory without running Git", async () => {
  const before = commands.length;
  dialog.apply("autofetch", true, cx);
  dialog.apply("minutes", 30, cx);
  await Promise.all(tasks);
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { autofetch: true, minutes: 30 });
});

test("resetting auto-fetch disables it and preserves its interval without touching Git", async () => {
  const before = commands.length;
  dialog.apply("autofetch", null, cx);
  await Promise.all(tasks);
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { minutes: 30 });
  assert.equal(settings(dialog.entries, preferences.get(key)).autofetch.value, false);
});

test("in a short Git dialog the toolbar scrolls with the output and leaves space below the tabs", () => {
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  try {
    const view = Object.assign(new WorkbenchGit(), { tab: "output", checkout: "/example", log: [] });
    const root = view.render();
    const list = getRow(root, "rg-log");
    assert.equal(list.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(list, "rg-filter"));
    assert.ok(getRow(list, "rg-terminal"));
    assert.ok(getRow(root, "rg-tabs"));
    assert.equal(getRow(root, "rg-esc"), undefined);
    view.tab = "settings";
    Object.assign(view, { status: {}, commonDir: "/example/.git", checkouts: 1, unlocked: new Set(), entries: [], repo: "example" });
    const settings = getRow(view.render(), "rg-settings");
    assert.equal(settings.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(settings, "rg-minutes-4"));
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});
