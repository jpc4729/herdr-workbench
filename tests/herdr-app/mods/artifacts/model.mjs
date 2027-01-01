#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { nothing, readArtifact } from "../../../../herdr-app/mods/artifacts/model.js";

const ID = `1700000000001-${"ab".repeat(8)}`, SESSION = { tool: "claude", profile: "claude-work", id: "s" };
const content = (name, more = {}) => ({ schema: 1, session: SESSION, name: `${name}.html`, title: `The ${name}`, text: "All words", ...more });

test("why a session has no document", () => {
  const target = { machine: "" }, work = { status: "ok", session: SESSION }, why = (sets, shown = { target, work }, failed = false) => Object.values(nothing({ own: sets ?? [], failed, loading: !sets }, shown)).join(" ");
  assert.match(why([], { target: null, work: null }), /No session beside this/);
  assert.match(why([], { target: { machine: "box" }, work }), /runs on box/);
  assert.match(why(null), /Reading/);
  assert.match(why(null, undefined, true), /Cannot read the saved artifacts/);
  assert.match(why([], { target, work: { status: "unknown", reason: "Gone." } }), /Gone/);
  assert.match(why([readArtifact(ID, JSON.stringify(content("a", { schema: 2 })))]), /newer version/);
  for (const bad of [{ title: "" }, { name: "" }, { text: null }]) assert.match(why([readArtifact(ID, JSON.stringify(content("a", bad)))]), /damaged/);
  assert.match(why([]), /No artifacts yet/);
  for (const bad of ["", "[]", "null", "{}", ...["", 5].map((id) => JSON.stringify(content("a", { session: { ...SESSION, id } })))]) assert.equal(readArtifact(ID, bad).owner, null, bad);
});
