#!/usr/bin/env node
// What a pull, a push and a sync can do, for the menus of Spaces and for the Git panel.
import assert from "node:assert/strict";
import { test } from "node:test";
import { transfers } from "../../../../herdr-app/shared/git/transfers.js";

const MAIN = { remote: "origin", remoteRef: "refs/heads/main", commit: "abc" };
const git = { branch: "main", detached: false, upstream: "origin/main", gone: false, ahead: 0, behind: 0, pushTarget: MAIN, commit: "abc" };
/** Each action as its hint, with “off” before one that cannot run. */
const acts = (more, options) => Object.values(transfers({ ...git, ...more }, options)).map(({ enabled, hint, tip }) => enabled ? hint : `off: ${hint || tip}`);
const all = (reason) => [reason, reason, reason].map((text) => `off: ${text}`);

test("each state of a branch has one answer for pull, push and sync", () => {
  assert.deepEqual(acts({}), ["", "off: nothing to push", ""]);
  assert.deepEqual(acts({ ahead: 2 }), ["", "↑2", "↑2"]);
  assert.deepEqual(acts({ behind: 1 }), ["↓1", "off: nothing to push", "↓1"]);
  assert.deepEqual(acts({ ahead: 2, behind: 1 }), ["↓1", "off: pull first", "↑2 ↓1"]);
  assert.deepEqual(acts({ ahead: 2, behind: 1 }, { ffOnly: true }), ["off: cannot fast-forward", "off: pull first", "off: cannot fast-forward"]);
  assert.deepEqual(acts({ behind: 1 }, { ffOnly: true }), ["↓1", "off: nothing to push", "↓1"]);
  assert.deepEqual(acts({ gone: true }), all("upstream deleted"));
  assert.deepEqual(acts({ branch: null, detached: true, upstream: null, pushTarget: null }), all("detached HEAD"));
  assert.deepEqual(acts({ ahead: 1, pushTarget: null }), ["", "off: no remote branch", "off: no remote branch"], "a local branch as the upstream");
});

test("a merge or a rebase that waits comes first, also for a branch without an upstream", () => {
  for (const [files, reason] of [[1, "conflicts"], [0, "not finished"]]) {
    const conflict = { op: "merge", files };
    assert.deepEqual(acts({ ahead: 1, conflict }), all(reason));
    assert.deepEqual(acts({ upstream: null, publish: { remote: "origin", known: false, block: "" }, conflict }), all(reason));
  }
});

test("a branch without an upstream can only be published", () => {
  assert.deepEqual(acts({ upstream: null, publish: { remote: "origin", known: false, block: "" } }), ["off: no upstream", "publish", "off: no upstream"]);
  assert.deepEqual(acts({ upstream: null, publish: { remote: null, known: false, block: "The repository has no remote." } }), all("no upstream"));
  assert.match(transfers({ ...git, upstream: null, publish: { remote: "origin", known: true, block: "" } }).push.tip, /^Push main to origin\. This checkout does not fetch/);
});

test("a new branch from origin/main can pull, but not push to main", () => {
  assert.deepEqual(acts({ branch: "feat", ahead: 1 }), ["", "off: other branch", "off: other branch"]);
});
