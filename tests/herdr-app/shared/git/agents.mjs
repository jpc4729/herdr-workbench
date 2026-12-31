#!/usr/bin/env node
// Which agents can change the files of a checkout, for the questions of the Git panel and of Spaces.
import assert from "node:assert/strict";
import { test } from "node:test";
import { holds, within } from "../../../../herdr-app/shared/git/agents.js";

test("a folder is within itself and those above it, and not within one whose name only starts the same", () => {
  assert.deepEqual([within("/r/a", "/r/a"), within("/r/a/src", "/r/a/"), within("/r/ab", "/r/a"), within(null, "/r"), within("/r", undefined)], [true, true, false, false, false]);
});

test("an agent above a checkout holds it only below the folder of the terminal", () => {
  const paths = ["/real/a", "/work/group/a"];
  assert.deepEqual(["/work", "/work/group", "/work/group/b", "/real"].map((dir) => holds(dir, "/work", paths)), [true, true, false, false]);
  assert.equal(holds("/work/group", undefined, paths), false, "the terminal is in the checkout itself");
});
