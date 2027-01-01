#!/usr/bin/env node
// Stage and unstage, in real repositories.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { changes, drop, env, repo, staged } from "../../../support/hosts/changes.mjs";

const { commit, undo } = await import("../../../../../herdr-app/mods/changes/data/commit.js");
const { planDiscard } = await import("../../../../../herdr-app/mods/changes/data/discard.js");
const { stage, unstage, stageAll, unstageAll } = await import("../../../../../herdr-app/mods/changes/data/stage.js");
const { stagedNow } = await import("../../../../../herdr-app/mods/changes/data/git.js");
const { history } = await import("../../../../../herdr-app/mods/changes/data/history.js");
const { fileDiff, readCommit } = await import("../../../../../herdr-app/mods/changes/diff/data/diff.js");
const { diffRows } = await import("../../../../../herdr-app/mods/changes/diff/model/rows.js");
const { splitStatus } = await import("../../../../../herdr-app/shared/git/checkout/letters.js");

// Each test has its own repository, so they can wait for Git at the same time.
describe("Stage in Git", { concurrency: 8 }, () => {
  test("the two letters of a file, for what is staged and what is not", () => {
    assert.deepEqual([splitStatus("D "), splitStatus("RM"), splitStatus(" A"), splitStatus("DU")], [{ staged: "D", changes: null }, { staged: "M", changes: "M" }, { staged: null, changes: "A" }, { staged: null, changes: "!" }]);
  });
  test("stage and unstage take exactly the path of the row, whatever its name is", async () => {
    for (const empty of [false, true]) {
      const { git, write, status, at } = repo({ empty });
      const names = ["-f", "*", ":(glob)**", "with space", "new\nline", "\"quote\"\\", "é 日本", "deep/er/x", "a,b", "tab\t."];
      for (const name of names) write(name, name);
      write("other", "stays");
      for (const name of names) {
        await stage(at, changes(name, "U"));
        assert.deepEqual(status().filter((line) => line.startsWith("A")), [`A  ${name}`], name);
        assert.equal(git("show", `:./${name}`), name);
        await unstage(at, staged(name, "A"));
        assert.deepEqual(status().filter((line) => !line.startsWith("??")), [], name);
      }
    }
  });
  test("a rename is a deleted and a new file, and each stages on its own", async () => {
    const { git, write, status, at } = repo();
    git("mv", "a", "moved");
    assert.deepEqual(status(), ["A  moved", "D  a"]);
    await unstage(at, staged("a", "D"));
    assert.deepEqual(status(), [" D a", "A  moved"]);
    await stage(at, changes("a", "D"));
    await stage(at, changes("a", "D"));
    assert.deepEqual(status(), ["A  moved", "D  a"], "twice is no error");
    // Some lines are staged and others are not. Unstage keeps the file.
    write("dir/b", "staged\n");
    await stage(at, changes("dir/b"));
    write("dir/b", "later\n");
    assert.ok(status().includes("MM dir/b"));
    await unstage(at, staged("dir/b"));
    assert.ok(status().includes(" M dir/b"));
    // A folder with the name of a deleted file has other files, which stay as they are.
    git("reset", "-q", "--hard");
    rmSync(join(at.root, "a"));
    write("a/inside", "mine");
    await stage(at, changes("a", "D"));
    assert.deepEqual(status(), ["?? a/inside", "D  a"]);
    await unstage(at, staged("a", "D"));
    await assert.rejects(drop(at, changes("a", "D")), /./, "Git must not overwrite the folder");
    assert.equal(readFileSync(join(at.root, "a/inside"), "utf8"), "mine");
    // The same if a file took the place of the folder.
    rmSync(join(at.root, "dir"), { recursive: true });
    write("dir", "mine too");
    await assert.rejects(drop(at, changes("dir/b", "D")), /./);
    assert.equal(readFileSync(join(at.root, "dir"), "utf8"), "mine too");
  });
  test("no stage or unstage drops another staged file whose path is in the way", async () => {
    const { git, write, at } = repo();
    rmSync(join(at.root, "a"));
    write("a/inside", "mine");
    await stage(at, changes("a", "D"));
    await stage(at, changes("a/inside", "U"));
    write("a/inside", "later");
    await assert.rejects(unstage(at, staged("a", "D")));
    assert.equal(git("show", ":a/inside"), "mine");
    rmSync(join(at.root, "a"), { recursive: true });
    write("a", "a file again");
    await assert.rejects(stage(at, changes("a", "U")));
    assert.equal(git("show", ":a/inside"), "mine");
  });
  test("an unstage that cannot read the last commit does not take the file out of Git", async () => {
    const { git, write, at, status } = repo(), { exec } = at;
    write("a", "changed");
    git("add", "a");
    at.exec = (command, args, options) => args.includes("rev-parse") ? { code: 128, stdout: "", stderr: "fatal: bad object" } : exec(command, args, options);
    await assert.rejects(unstage(at, staged("a")), /bad object/);
    assert.deepEqual(status(), ["M  a"]);
  });
  test("an executable bit and a link stage as they are", async () => {
    const { root, git, write, at } = repo();
    write("run", "x");
    chmodSync(join(root, "run"), 0o755);
    symlinkSync("nowhere", join(root, "link"));
    for (const name of ["run", "link"]) await stage(at, changes(name, "U"));
    assert.deepEqual(git("ls-files", "-s", "run", "link").split("\n").filter(Boolean).map((line) => line.slice(0, 6)), ["120000", "100755"]);
    await drop(at, staged("link", "A"));
    assert.throws(() => lstatSync(join(root, "link")));
  });

  test("all files of a group. A conflict stays as it is", async () => {
    for (const empty of [false, true]) {
      const { git, write, read, status, at } = repo({ empty });
      if (!empty) git("rm", "-q", "--cached", "dir/b");
      write("a", "changed");
      write("n", "new");
      const before = status().filter((line) => !line.includes("dir"));
      await stageAll(at);
      assert.ok(status().every((line) => line[1] === " "));
      await unstageAll(at);
      assert.deepEqual([status(), read("a")], [before, "changed"]);
    }
    const { git, write, status, at } = repo();
    git("switch", "-qc", "side");
    write("a", "side\n");
    git("commit", "-qam", "side");
    git("switch", "-q", "main");
    write("a", "main\n");
    git("commit", "-qam", "main");
    assert.throws(() => git("merge", "side"));
    for (const all of [stageAll, unstageAll]) await assert.rejects(all(at), /conflict/);
    // A repository in a folder would become only a link.
    const outer = repo();
    mkdirSync(join(outer.root, "own"));
    execFileSync("git", ["init", "-q"], { cwd: join(outer.root, "own"), env });
    await assert.rejects(stageAll(outer.at), /^Error: own\/ is a Git repository/);
    assert.deepEqual([status(), existsSync(join(at.root, ".git/MERGE_HEAD"))], [["UU a"], true]);
  });

  test("a conflict is staged only as resolved, and it blocks a commit and a discard", async () => {
    const { git, write, status, at } = repo();
    git("switch", "-qc", "side");
    write("a", "side\n");
    git("commit", "-qam", "side");
    git("switch", "-q", "main");
    write("a", "main\n");
    git("commit", "-qam", "main");
    assert.throws(() => git("merge", "side"));
    assert.deepEqual(status(), ["UU a"]);
    await assert.rejects(planDiscard(at, changes("a", "!")), /conflict/);
    await assert.rejects(commit(at, "no", "changes"), /conflict/);
    assert.deepEqual(status(), ["UU a"], "the commit did not mark it as resolved");
    const rows = diffRows((await fileDiff(at, changes("a", "!"))).split("\n"));
    assert.ok(rows.some((row) => row.kind === "+" && row.text.startsWith("<<<<<<<")));
    const [{ id }] = (await history(at, 1)).commits;
    await assert.rejects(undo(at, id), /MERGE_HEAD/);
    // A row from before the merge asks nothing, so it must change nothing.
    for (const [act, row] of [[stage, changes("a")], [unstage, staged("a")]]) await assert.rejects(act(at, row), /has a conflict now/);
    assert.deepEqual(status(), ["UU a"]);
    write("a", "both\n");
    await stage(at, { group: "conflicts", path: "a" });
    assert.deepEqual(status(), ["M  a"]);
    await commit(at, "merge", "staged");
    const [merge] = (await history(at, 1)).commits;
    assert.equal(merge.parents.length, 2);
    assert.match((await readCommit(at, merge.id)).lines.join("\n"), /^-main\n\+both$/m, "a merge shows what it brought to its branch");
  });

  test("a submodule and a repository in a folder have changes of their own", async () => {
    const inner = repo(), { root, git, write, status, at, trashed } = repo();
    git("submodule", "add", "-q", inner.root, "sub");
    git("commit", "-qm", "sub");
    write("sub/a", "dirty");
    await assert.rejects(stage(at, changes("sub")), /submodule/);
    await assert.rejects(planDiscard(at, changes("sub")), /submodule/);
    execFileSync("git", ["commit", "-qam", "inner"], { cwd: join(root, "sub"), env });
    await stage(at, changes("sub"));
    assert.deepEqual(status(), ["M  sub"]);
    git("config", "submodule.sub.ignore", "all");
    assert.match(await stagedNow(at), /\0sub\0$/, "Amend names a staged submodule that the user hides");
    git("config", "--unset", "submodule.sub.ignore");
    await unstage(at, staged("sub"));
    assert.deepEqual(status(), [" M sub"]);
    mkdirSync(join(root, "own"));
    execFileSync("git", ["init", "-q"], { cwd: join(root, "own"), env });
    write("own/file", "x");
    assert.ok(status().includes("?? own/"));
    await assert.rejects(stage(at, changes("own/", "U")), /its own/);
    await assert.rejects(planDiscard(at, changes("own/", "U")), /its own/);
    assert.deepEqual(trashed, []);
  });

  test("a linked checkout stages, unstages and commits its own index, including part of a file", async () => {
    const { root, at, git, write } = repo(), linked = root + " linked";
    git("worktree", "add", "-qb", "linked", linked);
    const there = { ...at, root: linked }, run = (...args) => git("-C", linked, ...args);
    write("a", "main copy");
    git("add", "a");
    writeFileSync(join(linked, "a"), "selected");
    await stageAll(there);
    await unstageAll(there);
    assert.equal(run("diff", "--cached", "--name-only"), "");
    await stage(there, changes("a"));
    writeFileSync(join(linked, "a"), "later");
    await commit(there, "selected", "staged");
    assert.deepEqual([run("show", "HEAD:a"), run("status", "--porcelain")], ["selected", " M a\n"]);
    await commit(there, "rest", "changes");
    assert.deepEqual([run("show", "HEAD:a"), run("status", "--porcelain")], ["later", ""]);
    assert.deepEqual([git("show", ":a"), git("log", "--format=%s")], ["main copy", "first\n"]);
    assert.deepEqual(readdirSync(run("rev-parse", "--absolute-git-dir").trim()).filter(name => name.startsWith("index.")), []);
  });
});

test("Unstage all cannot follow a missing checkout into its parent", async () => {
  const { root, at, git, write } = repo();
  write("nested/a", "only copy");
  git("add", "nested/a");
  rmSync(join(root, "nested/a"));
  await assert.rejects(unstageAll({ ...at, root: join(root, "nested") }));
  assert.equal(git("show", ":nested/a"), "only copy");
});
