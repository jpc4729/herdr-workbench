#!/usr/bin/env node
// What the user reads when the Trash refuses a file.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr, trashRefuses } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const { moveToTrash } = await import("../../../../../herdr-app/shared/window/files/outside.js");

test("the Trash says its reason without the log of macOS", async () => {
  app.exec = async (...call) => { app.call = call; return { code: 0, stdout: "", stderr: "" }; };
  await moveToTrash("/a b");
  assert.deepEqual(app.call, ["/usr/bin/trash", ["/a b"]]);
  const why = "“a \"b\" c” couldn’t be moved to the trash because you don’t have permission to access it.";
  for (const [answer, message] of [[trashRefuses(why), why], [{ code: 1, stderr: "zsh: killed" }, "macOS did not move it."]]) {
    app.exec = async () => answer;
    await assert.rejects(moveToTrash("/a"), { message });
  }
});
