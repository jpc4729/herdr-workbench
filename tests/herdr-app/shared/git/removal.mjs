#!/usr/bin/env node
// The checks of branches before a removal: a failure of Git is never “no commit” or “merged”.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

fakeHerdr({}, {});
const { commitOf, inAny } = await import("../../../../herdr-app/shared/git/removal.js");

/** Git that ends with these codes, one for each command. @param {...number} codes */
const git = (...codes) => async () => ({ code: codes.shift(), stdout: "abc\n", stderr: "it broke" });

test("only code 1 says that a ref is not there", async () => {
  assert.deepEqual([await commitOf(git(0), "/repo", "main"), await commitOf(git(1), "/repo", "main")], ["abc", ""]);
  for (const code of [128, -1]) await assert.rejects(commitOf(git(code), "/repo", "main"), /it broke/);
});

test("a commit is merged only if Git finds it in a ref", async () => {
  assert.equal(await inAny(git(1, 0), "/repo", "abc", ["a", "b"]), true);
  assert.equal(await inAny(git(1, 128), "/repo", "abc", ["a", "b"]), false);
});
