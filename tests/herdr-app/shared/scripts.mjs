#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../support/herdr.mjs";

const app = {};
fakeHerdr(app, { appHome: () => "/home/me/app" });
const { runScript } = await import("../../../herdr-app/shared/scripts.js");

test("a script gives what it prints, or an error with the last line that it said", async () => {
  /** @param {unknown[]} call */
  app.exec = async (...call) => { app.call = call; return { code: 0, stdout: "{}\n", stderr: "a warning" }; };
  assert.equal(await runScript("sources", "sources.py", ["list", "/a b"], 5), "{}\n");
  assert.deepEqual(app.call, ["/usr/bin/python3", ["-ISB", "/home/me/app/mods/workbench-sources/scripts/sources.py", "list", "/a b"], { timeout: 5 }]);
  for (const [stderr, message] of [["Traceback\nIt failed.\n", "It failed."], ["", "The program ended with an error and gave no reason."]]) {
    app.exec = async () => ({ code: 1, stdout: "{}", stderr });
    await assert.rejects(runScript("sources", "sources.py", []), { message });
  }
});
