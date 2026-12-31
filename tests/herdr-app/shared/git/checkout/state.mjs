#!/usr/bin/env node
// What the state of a branch is, from the output of Git.
import assert from "node:assert/strict";
import { test } from "node:test";
import { followed, gitState, publishTarget } from "../../../../../herdr-app/shared/git/checkout/state.js";

test("a branch has a place to push to only if its upstream is a branch of a remote", () => {
  const of = (...track) => gitState("refs/heads/feat\n", track.join("\t"));
  const mine = of("origin/feat", "ahead 2, behind 1", "origin", "refs/heads/feat", "abc");
  assert.deepEqual([mine.branch, mine.ahead, mine.behind, mine.pushTarget], ["feat", 2, 1, { remote: "origin", remoteRef: "refs/heads/feat", commit: "abc" }]);
  assert.deepEqual([of("main", "", ".", "refs/heads/main", "abc").pushTarget, of("", "", "", "", "abc").upstream], [null, null]);
});

test("a branch without an upstream goes to origin or to the only remote, and else the reason says why not", () => {
  for (const [remotes, remote, block] of [[["fork", "origin"], "origin", /^$/], [["fork"], "fork", /^$/], [["fork", "mirror"], null, /several remotes/], [[], null, /no remote/]]) {
    const target = publishTarget({ branch: "feat", commit: "abc", remotes, follows: null });
    assert.deepEqual([target.remote, target.known], [remote, false]);
    assert.match(target.block, block);
  }
  assert.deepEqual(publishTarget({ branch: "feat", commit: null, remotes: ["origin"], follows: null }), { remote: null, known: false, block: "The branch has no commit yet." });
});

test("a branch that follows one which the clone does not fetch goes on with exactly that one", () => {
  const to = (out) => publishTarget({ branch: "feat", commit: "abc", remotes: ["origin", "fork"], follows: followed(out) });
  assert.deepEqual(to("branch.feat.remote\nfork\0branch.feat.merge\nrefs/heads/feat\0"), { remote: "fork", known: true, block: "" });
  for (const [remote, ref] of [["origin", "main"], ["https://github.com/ann/aspen", "feat"]]) assert.match(to(`branch.feat.remote\n${remote}\0branch.feat.merge\nrefs/heads/${ref}\0`).block, /does not fetch/);
  for (const half of ["", "branch.feat.remote\nfork\0"]) assert.deepEqual(to(half), { remote: "origin", known: false, block: "" });
});
