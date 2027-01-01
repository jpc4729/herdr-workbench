#!/usr/bin/env node
// The diff of a commit, in a real repository.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changes, drop, repo, staged } from "../../../../support/hosts/changes.mjs";

const { commit } = await import("../../../../../../herdr-app/mods/changes/data/commit.js");
const { history } = await import("../../../../../../herdr-app/mods/changes/data/history.js");
const { readCommit } = await import("../../../../../../herdr-app/mods/changes/diff/data/diff.js");
const { diffRows } = await import("../../../../../../herdr-app/mods/changes/diff/model/rows.js");

test("the diff of a commit names each file, and a removed line can look like a header", async () => {
  const { git, write, at } = repo();
  write("sql", "-- drop\nkeep\n");
  write("old name", "1\n2\n3\n4\n");
  write("gone", "x\n");
  write("bin", "\0");
  write("new\nline é%41", "n\n");
  await commit(at, "files", "changes");
  git("config", "diff.noprefix", "true");
  git("config", "diff.mnemonicPrefix", "true");
  git("mv", "old name", "dir/new name");
  git("rm", "-q", "gone");
  write("sql", "++ add\nkeep");
  write("bin", "\0\0");
  write("new\nline é%41", "m\n");
  write("empty", "");
  git("add", "-A");
  await commit(at, "more", "staged");
  const [{ id }] = (await history(at, 1)).commits, rows = diffRows((await readCommit(at, id)).lines);
  assert.deepEqual(rows.filter((row) => row.kind === "file").map((row) => [row.path, row.text.replace(row.path, "").replace(/^.* · /, ""), row.gone]).sort(), [
    ["bin", "binary", false], ["dir/new name", "was old name", false], ["empty", "new", false], ["gone", "deleted", true], ["new\nline é%41", "new line é%41", false], ["sql", "", false],
  ]);
  const sql = rows.slice(rows.findIndex((row) => row.path === "sql"));
  assert.deepEqual(sql.slice(2, 4).map((row) => [row.kind, row.text, row.number]), [["-", "-- drop", 1], ["-", "keep", 2]]);
  assert.ok(sql.some((row) => row.kind === "+" && row.text === "++ add"));
});
