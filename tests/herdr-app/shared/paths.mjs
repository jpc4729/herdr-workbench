#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeSession, dataHome, projects, workbenchRoot } from "../../../herdr-app/shared/paths.js";

test("normal Herdr and Workbench find the same accounts, projects and saved data", () => {
  const root = "/home/test user/.local/share/herdr-workbench";
  for (const home of [root + "/herdr-app", "/home/test user/.config/herdr-app"]) {
    assert.equal(workbenchRoot(home + "/"), root);
    assert.equal(projects(home), root + "/projects/");
    assert.equal(dataHome(home), root + "/herdr-app");
    assert.deepEqual(claudeSession(home, "start", "claude-1"), ["python3", "-ISB", home + "/mods/workbench-accounts/scripts/session.py", "start", "claude-1"]);
  }
  assert.equal(workbenchRoot("/custom/home/herdr-app"), "/custom/home");
  assert.equal(workbenchRoot("/custom/home/.config/another-app"), "/custom/home/.config");
});
