#!/usr/bin/env node
// What a discard takes away, and what it refuses, in real repositories.
import assert from "node:assert/strict";
import { chmodSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { changes, disk, drop, repo, staged } from "../../../support/hosts/changes.mjs";

const { discard, planDiscard } = await import("../../../../../herdr-app/mods/changes/data/discard.js");
const { stage } = await import("../../../../../herdr-app/mods/changes/data/stage.js");

// Each test has its own repository, so they can wait for Git at the same time.
describe("Discard in Git", { concurrency: 8 }, () => {
  test("discard: a tracked file comes back from Git, and a new one goes to the Trash", async () => {
    const { root, git, write, read, status, at, trashed, inTrash } = repo();
    write("a", "changed");
    await drop(at, changes("a"));
    assert.equal(read("a"), "one\ntwo\nthree\n");
    rmSync(join(root, "a"));
    await drop(at, changes("a", "D"));
    assert.equal(read("a"), "one\ntwo\nthree\n");
    // The staged version stays.
    write("a", "staged");
    git("add", "a");
    write("a", "later");
    assert.equal((await planDiscard(at, changes("a"))).partial, true);
    await drop(at, changes("a"));
    assert.deepEqual([read("a"), status()], ["staged", ["M  a"]]);
    write("a", "later");
    await drop(at, staged("a"));
    assert.deepEqual([read("a"), status()], ["one\ntwo\nthree\n", []]);
    git("rm", "-q", "a");
    await drop(at, staged("a", "D"));
    assert.deepEqual([read("a"), status()], ["one\ntwo\nthree\n", []]);
    assert.deepEqual(trashed, []);
    for (const name of ["-new\nfile", "*", "dir/new"]) {
      write(name, name);
      write("keep", "keep");
      await drop(at, changes(name, "U"));
      assert.deepEqual([trashed.at(-1), inTrash(trashed.length), status()], [name, name, ["?? keep"]]);
    }
    // A new file that is staged, also only with --intent-to-add.
    for (const [add, row] of [[["add"], staged("n", "A")], [["add", "-N"], changes("n", "A")]]) {
      write("n", "text");
      git(...add, "n");
      await drop(at, row);
      assert.deepEqual([trashed.at(-1), inTrash(trashed.length), status()], ["n", "text", ["?? keep"]]);
    }
    // If the Trash fails, nothing changes.
    write("n", "text");
    git("add", "n");
    at.broken = true;
    await assert.rejects(drop(at, staged("n", "A")), { message: "The volume has no Trash." });
    assert.deepEqual([read("n"), status()], ["text", ["?? keep", "A  n"]]);
    at.broken = false;
    // An edit after the question is not lost.
    write("a", "seen");
    const { stamp } = await planDiscard(at, changes("a"));
    write("a", "newer");
    await assert.rejects(discard(at, changes("a"), stamp), /changed/);
    assert.equal(read("a"), "newer");
    // The name of a staged deletion can be a new file.
    git("reset", "-q", "--hard");
    git("rm", "-q", "--cached", "a");
    write("a", "mine");
    await assert.rejects(planDiscard(at, staged("a", "D")), /Unstage/);
    await drop(at, changes("a", "U"));
    assert.deepEqual([trashed.at(-1), status()], ["a", ["?? keep", "D  a"]]);
    // Git does not list an ignored file with that name.
    write("a", "secret");
    write(".git/info/exclude", "/a\n");
    await assert.rejects(planDiscard(at, staged("a", "D")), /still in the folder/);
    assert.deepEqual([read("a"), status()], ["secret", ["?? keep", "D  a"]]);
    // Nor one that comes between the check and the write.
    rmSync(join(root, "a"));
    const { stamp: gone } = await planDiscard(at, staged("a", "D"));
    at.before = (args) => { if (args.includes("checkout-index")) write("a", "late"); };
    await discard(at, staged("a", "D"), gone).catch(() => {});
    at.before = null;
    assert.equal(read("a"), "late");
    // A new staged file without its copy in the folder: no commit has it.
    write("lost", "text");
    git("add", "lost");
    rmSync(join(root, "lost"));
    const plan = await planDiscard(at, staged("lost", "A"));
    assert.deepEqual([plan.trash, plan.lost], [false, true]);
  });
  test("on a disk that ignores capitals, the old name of a renamed file is the new file", async () => {
    const { git, write, read, at } = repo();
    git("mv", "a", "A");
    write("A", "edited");
    if (existsSync(join(at.root, "a"))) await assert.rejects(planDiscard(at, staged("a", "D")), /still in the folder/);
    assert.equal(read("A"), "edited");
  });
  test("on another machine, only what Git has can go", async () => {
    const { write, read, status, at, trashed } = repo({ on: "vps" });
    write("a", "changed");
    write("new", "new");
    await drop(at, changes("a"));
    assert.equal(read("a"), "one\ntwo\nthree\n");
    await assert.rejects(planDiscard(at, changes("new", "U")), /only on this Mac/);
    await stage(at, changes("new", "U"));
    await assert.rejects(planDiscard(at, staged("new", "A")), /only on this Mac/);
    assert.deepEqual([status(), trashed], [["A  new"], []]);
  });

  test("an edit after the question that Git would not store is not lost with a discard, and neither is another link", async () => {
    const { root, git, write, read, at } = repo();
    git("config", "core.autocrlf", "input");
    write("a", "one\nTWO\nthree\n");
    const { stamp } = await planDiscard(at, changes("a"));
    write("a", "one\r\nTWO\r\nthree\r\n");
    await assert.rejects(discard(at, changes("a"), stamp), /changed since/);
    assert.equal(read("a"), "one\r\nTWO\r\nthree\r\n");
    const link = (to) => { rmSync(join(root, "link"), { force: true }); symlinkSync(to, join(root, "link")); };
    link("missing");
    const plan = await planDiscard(at, changes("link", "U"));
    link("missing too");
    await assert.rejects(discard(at, changes("link", "U"), plan.stamp), /changed since/);
  });
  test("an edit while Git unstages a file is not lost with the discard", async () => {
    const { git, write, read, at } = repo();
    write("a", "staged");
    git("add", "a");
    const { stamp } = await planDiscard(at, staged("a"));
    at.before = (args) => { if (args.includes("update-index")) write("a", "newer"); };
    await assert.rejects(discard(at, staged("a"), stamp), /stays in the folder/);
    assert.equal(read("a"), "newer");
  });
  test("another staged version or mode that came during a discard is not lost with it", async () => {
    const { root, git, write, read, at } = repo();
    write("a", "staged");
    git("add", "a");
    const { stamp } = await planDiscard(at, staged("a"));
    at.before = (args) => {
      if (!args.includes("ls-tree")) return;
      write("a", "another");
      git("add", "a");
      write("a", "staged");
    };
    await assert.rejects(discard(at, staged("a"), stamp), /Nothing was discarded/);
    assert.deepEqual([git("show", ":a"), read("a")], ["another", "staged"]);
    at.before = null;
    git("add", "a");
    const now = (await planDiscard(at, staged("a"))).stamp;
    at.before = (args) => { if (args.includes("update-index")) chmodSync(join(root, "a"), 0o755); };
    await assert.rejects(discard(at, staged("a"), now), /stays in the folder/);
    assert.equal(read("a"), "staged");
  });
  test("an edit of a new file while Git lists the index is not discarded", async () => {
    const { write, read, at, trashed } = repo();
    write("n", "text");
    const { stamp } = await planDiscard(at, changes("n", "U"));
    at.before = (args) => { if (args.includes("ls-files")) write("n", "newer"); };
    await assert.rejects(discard(at, changes("n", "U"), stamp), /Nothing was discarded/);
    assert.deepEqual([read("n"), trashed], ["newer", []]);
  });
  test("another staged version of a new file that came during a discard stays", async () => {
    const { git, write, read, status, at, trashed } = repo(), stageOther = () => { write("n", "other"); git("add", "n"); write("n", "text"); };
    write("n", "text");
    git("add", "n");
    const { stamp } = await planDiscard(at, staged("n", "A"));
    at.before = (args) => { if (args.includes("ls-files")) { at.before = null; stageOther(); } };
    await assert.rejects(discard(at, staged("n", "A"), stamp), /Nothing was discarded/);
    assert.deepEqual([git("show", ":n"), read("n"), trashed], ["other", "text", []]);
    git("add", "n");
    let looks = 0;
    at.before = (args) => { if (args.includes("ls-files") && ++looks === 2) stageOther(); };
    await assert.rejects(discard(at, staged("n", "A"), stamp), /is in the Trash.*that one stays/);
    assert.deepEqual([git("show", ":n"), trashed.length, status().length], ["other", 1, 1]);
  });
  test("a file that Git or the disk cannot read is not discarded", async () => {
    const { root, write, read, at } = repo(), { exec } = at;
    write("a", "mine");
    for (const fails of ["hash-object", "sh"]) {
      at.exec = (command, args, options) => [command, ...args].includes(fails) ? { code: 128, stdout: "", stderr: "fatal: no" } : exec(command, args, options);
      await assert.rejects(planDiscard(at, changes("a")), fails);
    }
    at.exec = exec;
    rmSync(join(root, "a"));
    symlinkSync("missing", join(root, "a"));
    await drop(at, changes("a", "T"));
    assert.equal(read("a"), "one\ntwo\nthree\n", "a link to nothing is no failure");
  });
});
