#!/usr/bin/env node
// What the list of the worktrees of a repo says, in both forms of Git's output.
import assert from "node:assert/strict";
import { test } from "node:test";
import { worktreeList } from "../../../../herdr-app/shared/git/worktrees.js";

const entry = { branch: null, bare: false, detached: false, locked: null, prunable: false };
const lines = (end) => [
  "worktree /work/a b.git", "bare", "",
  "worktree /work/main", "HEAD 26598706", "branch refs/heads/main", "",
  "worktree /work/feat", "HEAD 26598706", "branch refs/heads/feat/x", "locked on a disk", "",
  "worktree /work/old", "HEAD 26598706", "detached", "locked", "",
  "worktree /work/gone", "HEAD 26598706", "branch refs/heads/gone", "prunable gitdir file points to non-existent location", "",
].map((line) => line + end).join("");

test("each worktree has its path, its branch and what keeps it or lets it go, with and without -z", () => {
  for (const end of ["\n", "\0"]) assert.deepEqual(worktreeList(lines(end)), [
    { ...entry, path: "/work/a b.git", bare: true },
    { ...entry, path: "/work/main", branch: "main" },
    { ...entry, path: "/work/feat", branch: "feat/x", locked: "on a disk" },
    { ...entry, path: "/work/old", detached: true, locked: "" },
    { ...entry, path: "/work/gone", branch: "gone", prunable: true },
  ], JSON.stringify(end));
});

test("with -z a path can hold line breaks, and nothing is no worktree", () => {
  assert.deepEqual(worktreeList("worktree /work/a\n\nbare\0HEAD 1\0detached\0\0"), [{ ...entry, path: "/work/a\n\nbare", detached: true }]);
  assert.deepEqual(worktreeList(""), []);
});
