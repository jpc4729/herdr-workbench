#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedAfter } from "../../../../../herdr-app/mods/checks/model/changed.js";
import { at, edited, step, work } from "../../../support/hosts/session.mjs";

test("what changed after a time: each edit, and what a command that names the file changed", () => {
  const files = [edited("a.js", 10), edited("b.js", 30), edited("c.js", 30, "/other"), edited("/tmp/x", 40, null)];
  const tree = { root: "/repo", files: [["b.js", 30], ["src/sed.js", 21], ["src/early.js", 19], ["other.js", 21], ["open.js", 50]].map(([path, when]) => ({ path, changed: at(when) })) };
  const steps = [step(18, 19.5), step(20.5, 22), step(45, null)].map((one, i) => ({ ...one, names: ["sed -i s a b src early.js", "sed -i s a b src sed.js", "edit open.js"][i] }));
  const after = (minute, more = {}) => changedAfter(work({ files, steps, ...more }), tree, at(minute));
  assert.deepEqual(after(20), ["/repo/b.js", "/other/c.js", "/repo/src/sed.js", "/repo/open.js"], "never a file that only another session changed");
  assert.deepEqual(after(60), []);
  assert.deepEqual(changedAfter(work({ files, steps }), null, at(20)), ["/repo/b.js", "/other/c.js"], "outside Git, the record still has the edits");
  assert.deepEqual(after(18, { files: [], steps: [{ ...steps[0], kind: "tool" }] }), [], "only a command can name what it changes");
});

test("a command names a file only with its whole name, also in quotes", () => {
  const found = (path, names) => changedAfter(work({ files: [], steps: [{ ...step(20, 22), names }] }), { root: "/repo", files: [{ path, changed: at(21) }] }, at(20)).length;
  for (const names of ["touch database.js", "touch base.json", "touch a-base.js", "touch base.js.map", "touch work+base.js", "touch work@base.js"]) assert.equal(found("src/base.js", names), 0, names);
  for (const names of ["touch base.js", "touch 'src base.js'", 'echo "x">"base.js"; ls', "make --out=base.js"]) assert.equal(found("src/base.js", names), 1, names);
  assert.deepEqual([found("my file.js", 'touch "my file.js"'), found("my file.js", "touch file.js"), found("app/[id].js", "touch 'app [id].js'")], [1, 0, 1]);
  assert.equal(found("src/a=b.js", "touch 'src a=b.js'"), 1, "a sign of the shell in the name itself");
});
