#!/usr/bin/env node
// What the user reads after a failure.
import assert from "node:assert/strict";
import { test } from "node:test";
import { errorMessage, errorText, failureOf } from "../../../herdr-app/shared/errors.js";

test("errors say what to do, and others keep only their text", () => {
  const cases = [
    ["`herdr.readTextFile`: stream did not contain valid UTF-8", "This is not a UTF-8 text file. Open it in another app."],
    ["`herdr.readTextFile`: Text file exceeds 1 MiB", "Herdr edits text up to 1 MiB. Use another app for this file."],
    ["`herdr.writeTextFile`: Permission denied (os error 13)", "You do not have permission. Check the permissions of the file and its folder."],
    ["`localStorage.setItem`: over the 1048576-byte limit", "They are too large to keep. Save the file."],
    ["`herdr.writeTextFile`: No space left on device (os error 28)", "No space left on device"],
  ];
  for (const [text, message] of cases) assert.equal(errorMessage(Error(text)), message);
  assert.equal(errorMessage("vps is offline"), "vps is offline");
});

test("a command keeps its own words, because the advice is for a file", () => {
  const push = "git@github.com: Permission denied (publickey).";
  assert.deepEqual([Error(push), { message: push }, "`herdr.exec`: No such file or directory (os error 2)", null].map(errorText), [push, push, "No such file or directory", "null"]);
  for (const ssh of [push, "Permission denied, please try again."]) assert.equal(errorMessage(Error(ssh)), ssh, "SSH does not speak of a file");
});

test("a program says why it failed in its last line", () => {
  const cases = [["Traceback\n  File x\nKeyError: 1\n", "KeyError: 1"], ["workbench: A warning.\nworkbench: The reason.\n", "The reason."], ["\n", "It did not run."]];
  for (const [stderr, reason] of cases) assert.equal(failureOf({ stderr }, "It did not run."), reason);
});
