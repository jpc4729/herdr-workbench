#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  configChange, fieldWrites, originLabel, parseConfig, settings, strategyNote, writeArgs, writeFailed,
} from "../../../../../herdr-app/mods/git/model/settings.js";
import { repoLabel } from "../../../../../herdr-app/shared/paths.js";
import { appDir, main } from "../../../support/hosts/spaces.mjs";

test("a settings write identifies its repository even when two saves share a timestamp", () => {
  const first = configChange("/r/.git", 123, 124);
  assert.deepEqual(first, { scope: "repo", commonDir: "/r/.git", previous: 123, at: 124 });
  assert.deepEqual(configChange("/s/.git", first, 124), { scope: "repo", commonDir: "/s/.git", previous: 124, at: 125 });
  assert.deepEqual(configChange("/s/.git", undefined, 126), { scope: "repo", commonDir: "/s/.git", previous: null, at: 126 });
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
  const strategyOf = (rebase, ff) => settings(Object.entries({ "pull.rebase": rebase, "pull.ff": ff }).flatMap(([key, value]) => value === undefined ? [] : [{ scope: "global", origin: "", key, value }])).strategy.value;
  assert.equal(strategyOf("false", "true"), "merge");
  assert.equal(strategyOf("yes", undefined), "rebase");
  assert.equal(strategyOf(null, "true"), "rebase");
  assert.equal(strategyOf("off", "ONLY"), "ff-only");
  assert.equal(strategyOf(undefined, "only"), "ff-only");
  for (const [rebase, ff] of [["merges", "true"], ["true", "only"], ["false", "false"], [undefined, undefined]]) {
    assert.equal(strategyOf(rebase, ff), null, `${rebase} ${ff}`);
  }
  assert.equal(strategyNote("merges", "true"), "Other: pull.rebase=merges, pull.ff=true, set outside this window");
  assert.match(strategyNote(undefined, undefined), /^Not set: Git pulls only if it can fast-forward/);
  assert.equal(strategyNote("true", "true"), "");
});

test("only Workbench preferences can opt in to auto-fetch or change the 10 minute interval", () => {
  const old = parseConfig("local\0file:.git/config\0workbench.autofetch\0local\0file:.git/config\0workbench.autofetchminutes\n15\0");
  assert.equal(settings(old).autofetch.value, false);
  assert.equal(settings(old).minutes.value, 10);
  const view = settings([], { autofetch: true, minutes: 15 });
  assert.equal(view.autofetch.value, true);
  assert.equal(view.minutes.value, 15);
  assert.equal(settings([], { autofetch: "true" }).autofetch.value, false);
  for (const minutes of [0, -5, "soon", ""]) assert.equal(settings([], { minutes }).minutes.value, 10);
});

test("writes and resets always target the selected repository", () => {
  assert.deepEqual(writeArgs("/r/main", "pull.ff", "only"),
    ["-C", "/r/main", "config", "--local", "--replace-all", "pull.ff", "only"]);
  assert.deepEqual(writeArgs("/r/main", "pull.ff", null),
    ["-C", "/r/main", "config", "--local", "--unset-all", "pull.ff"]);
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
