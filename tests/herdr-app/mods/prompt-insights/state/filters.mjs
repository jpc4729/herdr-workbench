#!/usr/bin/env node
// What the totals and the prompts are asked for after each choice of the user.
import assert from "node:assert/strict";
import test from "node:test";
import { Filters } from "../../../../../herdr-app/mods/prompt-insights/state/filters.js";

test("a project and a folder have a machine of their own, and the machine of the filter comes back after them", () => {
  let changes = 0;
  const filters = new Filters({ known: { folders: { aspen: ["/a", "/b"] } } }, () => { changes++; });
  const asks = (scope, totals) => assert.deepEqual([filters.scope, filters.totals], [{ days: 30, tool: "", machine: "*", folders: [], ...scope }, { days: 30, tool: "", project: "", folder: null, ...totals }]);
  asks();
  filters.setMachine(null, "studio");
  asks({ machine: "studio" });
  filters.setProject(null, "aspen");
  asks({ machine: "", folders: ["/a", "/b"] }, { project: "aspen" });
  const folder = { machine: "air", path: "/c" };
  filters.setFolder(null, folder);
  asks({ machine: "air", folders: ["/c"] }, { folder });
  filters.setProject(null, "");
  asks({ machine: "studio" });
  filters.setProject(null, "oak");
  asks({ machine: "", folders: ["oak"] }, { project: "oak" });
  filters.set(null, { days: 7, tool: "codex" });
  filters.setMachine(null, "");
  asks({ days: 7, tool: "codex", machine: "" }, { days: 7, tool: "codex" });
  filters.setFolder(null, folder);
  filters.clear(null);
  asks({ days: 7 }, { days: 7 });
  assert.equal(changes, 9);
  filters.reset();
  asks();
  assert.equal(changes, 9, "a new opening tells the sections itself");
});
