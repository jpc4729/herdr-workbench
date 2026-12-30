#!/usr/bin/env node
// What the state of a branch is, from the output of Git.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gitState, publishTarget } from "../../../../herdr-app/shared/git/state.js";

test("a branch has a place to push to only if its upstream is a branch of a remote", () => {
  const of = (...track) => gitState("refs/heads/feat\n", track.join("\t"));
  const mine = of("origin/feat", "ahead 2, behind 1", "origin", "refs/heads/feat", "abc");
  assert.deepEqual([mine.branch, mine.ahead, mine.behind, mine.pushTarget], ["feat", 2, 1, { remote: "origin", remoteRef: "refs/heads/feat", commit: "abc" }]);
  assert.deepEqual([of("main", "", ".", "refs/heads/main", "abc").pushTarget, of("", "", "", "", "abc").upstream], [null, null]);
});

test("a branch without an upstream goes to origin or to the only remote, and else the reason says why not", () => {
  for (const [remotes, remote, block] of [[["fork", "origin"], "origin", /^$/], [["fork"], "fork", /^$/], [["fork", "mirror"], null, /several remotes/], [[], null, /no remote/]]) {
    assert.equal(publishTarget(remotes).remote, remote);
    assert.match(publishTarget(remotes).block, block);
  }
});
