#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import {
  TABS, tabAfter, configChange,
  fieldWrites, strategyOf, otherStrategy, fieldValue, writeArgs, writeFailed, logPath, parseConfig,
  settings, originLabel, repoLabel, checkoutCount, logEntries, shownEntries, commandLine, duration, ago, outputMarkdown,
} from "../herdr-app/mods/repo-git/model.js";
// Read the log in the same format as the sidebar writes it.
import { logLine, appendLog, gitArgv, fetchArgs, repoLabel as writerRepoLabel } from "../herdr-app/mods/repo-spaces/git-state.js";

const root = "/Volumes/Test Disk/Private Workbench";
const appDir = `${root}/herdr-app`;
const repo = `${root}/projects/kit/aspen`;
const main = `${repo}/main`;
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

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

test("Output reads the log as workbench-spaces writes it, and both copies of repoLabel agree", () => {
  const home = "/Users/me";
  const fetch = { at: "2026-12-18T10:00:00.000Z", repo: "kit/aspen", path: main, argv: ["env", ...gitArgv(fetchArgs(false))], code: 0, ms: 850, stdout: "", stderr: "From /r\n" };
  const pull = { ...fetch, path: `${repo}/feat`, argv: ["env", ...gitArgv(["pull"])], code: 1, stderr: "x".repeat(9000) };
  const text = appendLog(appendLog(null, logLine(fetch)), logLine(pull));
  const [newest, oldest] = logEntries(text);
  assert.deepEqual(oldest, fetch);
  assert.deepEqual([newest.path, newest.code, newest.stderr.length], [pull.path, 1, 8192]);
  assert.deepEqual(shownEntries([newest, oldest], fetch.path), [oldest]);
  assert.equal(commandLine(oldest.argv), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch --all");
  assert.equal(commandLine(newest.argv), "git pull");
  const folders = [
    [main, `${main}/.git`],
    [repo, `${repo}/.git`],
    [`${root}/projects/kit`, `${root}/projects/kit/.git`],
    [`${home}/.dotfiles/sub`, `${home}/.dotfiles/.git/`],
    ["/tmp/wt", "/tmp/proj.git"],
    ["/tmp/wt", "/tmp/proj"],
  ];
  for (const [path, common] of folders) assert.equal(writerRepoLabel(path, common, appDir), repoLabel(path, common, appDir), `${path} ${common}`);
});

// Hold a config read while a second setting changes, with the host and Git in memory.
const tasks = [], commands = [], changed = [];
const preferences = new Map();
const key = `workbench-git.autofetch:${main}/.git`;
const cx = {
  timer: { after() {}, every() {} },
  focus_handle: () => ({ focus() {} }),
  notify() {},
  spawn(fn) { tasks.push(fn(cx)); },
  async sleep() {},
};
globalThis.gitHost = {
  changes: new Map(),
  reads: [],
  shared: (name) => preferences.get(name),
  notify: (name, value) => { changed.push(name); preferences.set(name, value); },
  async exec(command, args) {
    commands.push([command, ...args]);
    const reply = (stdout) => ({ code: 0, stdout, stderr: "" });
    if (args.includes("rev-parse")) return reply(`${main}\n${main}/.git\n`);
    if (args.includes("worktree")) return reply(`worktree ${main}\n`);
    if (args.includes("--replace-all")) this.changes.set(args.at(-2), args.at(-1));
    if (args.includes("--unset-all")) this.changes.delete(args.at(-1));
    if (!args.includes("--show-origin")) return reply("");
    const config = [...this.changes].map(([k, v]) => "local\0file:.git/config\0" + k.toLowerCase() + "\n" + v + "\0").join("");
    if (this.holdRead) {
      this.holdRead.resolve();
      this.holdRead = null;
      await release.promise;
    }
    return reply(config);
  },
};
globalThis.window = { viewport_size: () => ({ width: 1200, height: 900 }) };
const host = `
  export class View {}
  export const Tabs = null, Tab = null, settings = () => ({ zoom: 1 });
  export const div = null, svg = null, v_flex = null, h_flex = null, Button = null, Radio = null, RadioGroup = null, Switch = null, TextView = null;
  export const run = null, closeOverlay = null, theme = null, home = () => "/h", appHome = () => "${appDir}", focused = null, window = null;
  export const readTextFile = async (path) => { globalThis.gitHost.reads.push(path); return null; };
  export const shared = globalThis.gitHost.shared;
  export const props = () => ({ path: "${main}" }), checking = () => false, setShared = globalThis.gitHost.notify, exec = (...args) => globalThis.gitHost.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: WorkbenchGit } = await import("../herdr-app/mods/repo-git/main.js");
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
  assert.deepEqual(globalThis.gitHost.reads, [`${appDir}/git.log`]);
});
const started = Promise.withResolvers(), release = Promise.withResolvers();
globalThis.gitHost.holdRead = started;
dialog.apply("prune", true, cx);
await started.promise;
dialog.apply("strategy", "merge", cx);
await new Promise(setImmediate);
release.resolve();
await Promise.all(tasks);
test("overlapping changes keep both values, update the sidebar and stay in this repo", () => {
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
dialog.apply("prune", null, cx);
await Promise.all(tasks);
test("reset removes only the selected local setting", () => {
  assert.deepEqual(commands.find((args) => args.includes("--unset-all")).slice(-6),
    ["-C", main, "config", "--local", "--unset-all", "fetch.prune"]);
  assert.equal(settings(dialog.entries).prune.value, false);
  assert.equal(settings(dialog.entries).strategy.value, "merge");
});

const before = commands.length;
dialog.apply("autofetch", true, cx);
dialog.apply("minutes", 30, cx);
await Promise.all(tasks);
test("Herdr stores both preferences by Git common directory without running Git", () => {
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { autofetch: true, minutes: 30 });
});
dialog.apply("autofetch", null, cx);
await Promise.all(tasks);
test("resetting auto-fetch disables it and preserves its interval without touching Git", () => {
  assert.equal(commands.length, before);
  assert.deepEqual(preferences.get(key), { minutes: 30 });
  assert.equal(settings(dialog.entries, preferences.get(key)).autofetch.value, false);
});

console.log(`herdr-app workbench-git: ${cases} cases passed`);
