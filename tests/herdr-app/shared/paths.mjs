#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { dataHome, projects, scriptArgv, scriptPath, skillPath, within, workbenchRoot } from "../../../herdr-app/shared/paths.js";

test("an installed Workbench saves beside the settings of Herdr and not in them, and another home has both", () => {
  const root = "/home/test user/.local/share/herdr-workbench";
  for (const home of [root + "/herdr-app", "/home/test user/.config/herdr-app"]) {
    assert.equal(workbenchRoot(home + "/"), root);
    assert.equal(projects(home), root + "/projects/");
    for (const end of ["", "/", "//"]) assert.equal(dataHome(home + end), root + "/herdr-app");
    assert.deepEqual([skillPath(home + "/", "a"), scriptPath(home + "/", "b", "c")], [home + "/mods/workbench-sources/skills/a", home + "/mods/workbench-b/scripts/c"]);
    assert.deepEqual(scriptArgv(home, "accounts", "session.py", "start", "claude-1"), ["/usr/bin/python3", "-ISB", home + "/mods/workbench-accounts/scripts/session.py", "start", "claude-1"]);
  }
  assert.equal(workbenchRoot("/custom/home/herdr-app"), "/custom/home");
  assert.equal(workbenchRoot("/custom/home/.config/another-app"), "/custom/home/.config");
});

test("a folder is within itself and those above it, and not within one whose name only starts the same", () => {
  assert.deepEqual([within("/r/a", "/r/a"), within("/r/a/", "/r/a"), within("/r", "/"), within("/r/a/src", "/r/a/"), within("/r/ab", "/r/a"), within(null, "/r"), within("/r", undefined)], [true, true, true, true, false, false, false]);
});
