#!/usr/bin/env node
// One change of a file, staged or discarded, in real repositories.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { changes, disk, env, repo, staged } from "../../../../support/hosts/changes.mjs";

const { toggleChange, discardChange } = await import("../../../../../../herdr-app/mods/changes/diff/data/change.js");
const { fileDiff } = await import("../../../../../../herdr-app/mods/changes/diff/data/diff.js");
const { changeStarts, diffRows } = await import("../../../../../../herdr-app/mods/changes/diff/model/rows.js");
const { bodyOf } = await import("../../../../../../herdr-app/mods/changes/diff/model/diff.js");

const take = async (at, row, number, discards = false) => (discards ? discardChange : toggleChange)({ ...at, ...disk }, row, bodyOf(await fileDiff(at, row)), number);

// Each test has its own repository, so they can wait for Git at the same time.
describe("One change in Git", { concurrency: 8 }, () => {
  for (const first of [7, 8, 9]) test(`any change of any file, against a model that knows nothing of diffs but their rows (${first})`, async () => {
    const { git, write, read, at } = repo(), row = changes("a");
    let seed = first;
    const random = (n) => (seed = seed * 48271 % 2147483647) % n;
    const text = () => Array.from({ length: random(9) }, () => `${["", "x", "x", "y"][random(4)]}\n`).join("") + ["", "", "x"][random(3)];
    for (let i = 0; i < 8; i++) {
      const [before, after] = [text(), text()];
      write("a", before);
      git("add", "a");
      write("a", after);
      const rows = diffRows(bodyOf(await fileDiff(at, row)).split("\n")), starts = changeStarts(rows);
      if (!starts.length) continue;
      const number = random(starts.length);
      await take(at, row, number);
      const one = git("show", ":a");
      assert.equal(read("a"), after);
      // Without the change, the index is back. With the others too, it has the whole file.
      await take(at, row, 0, true).catch((e) => assert.ok(starts.length === 1 && /changed since/.test(e.message), e.message));
      if (starts.length === 2) assert.equal(read("a"), one, "the file without the other change has only this one");
      write("a", after);
      for (let left = starts.length - 1; left > 0; left--) await take(at, row, random(left));
      assert.equal(git("show", ":a"), after);
    }
  });
  test("one change of a file: the others near it stay as they are, whatever the user's settings are", async () => {
    const { root, git, write, read, at } = repo();
    for (const [name, value] of [["diff.context", "0"], ["diff.suppressBlankEmpty", "true"], ["diff.noprefix", "true"], ["apply.whitespace", "error"], ["apply.ignoreWhitespace", "change"]]) git("config", name, value);
    const path = "dir/a \"b\"\té", index = () => git("show", `:./${path}`);
    const old = "1\n\n3\n4\n5\n6 \n7\n", now = "one\n\n3\nfour \n4\n6 \nseven";
    write(path, old);
    chmodSync(join(root, path), 0o755);
    git("add", "-A");
    git("commit", "-qm", "old");
    write(path, now);
    const diff = bodyOf(await fileDiff(at, changes(path)));
    assert.equal(changeStarts(diffRows(diff.split("\n"))).length, 4);
    // Each change alone, in the index and then in the file.
    const alone = ["one\n\n3\n4\n5\n6 \n7\n", "1\n\n3\nfour \n4\n5\n6 \n7\n", "1\n\n3\n4\n6 \n7\n", "1\n\n3\n4\n5\n6 \nseven"];
    const without = ["1\n\n3\nfour \n4\n6 \nseven", "one\n\n3\n4\n6 \nseven", "one\n\n3\nfour \n4\n5\n6 \nseven", "one\n\n3\nfour \n4\n6 \n7\n"];
    for (let i = 0; i < 4; i++) {
      await take(at, changes(path), i);
      assert.deepEqual([index(), read(path)], [alone[i], now], `stage change ${i}`);
      await take(at, staged(path), 0);
      assert.deepEqual([index(), read(path)], [old, now], `unstage change ${i}`);
      git("add", "-A");
      await take(at, staged(path), i);
      assert.deepEqual([index(), read(path)], [without[i], now], `unstage change ${i} of all`);
      git("reset", "-q");
      await take(at, changes(path), i, true);
      assert.deepEqual([index(), read(path), lstatSync(join(root, path)).mode & 0o100], [old, without[i], 0o100], `discard change ${i}`);
      write(path, now);
    }
    // A file that has no lines on one side.
    write(path, "");
    git("add", "-A");
    write(path, "x\ny");
    await take(at, changes(path), 0);
    assert.equal(index(), "x\ny");
    write(path, "");
    await take(at, changes(path), 0);
    assert.equal(index(), "");
    // What the user did not see stays, and so does text that a patch would break.
    git("checkout", "-q", "HEAD", "--", path);
    write(path, now);
    const seen = bodyOf(await fileDiff(at, changes(path)));
    write(path, `new\n${now}`);
    for (const text of [seen, ""]) for (const act of [toggleChange, discardChange]) await assert.rejects(act({ ...at, ...disk }, changes(path), text, 0), /changed since/);
    assert.deepEqual([read(path), index()], [`new\n${now}`, old]);
    writeFileSync(join(root, path), Buffer.from([0xe9, 10]));
    await assert.rejects(take(at, changes(path), 0), /not UTF-8/);
    write(path, `${"x".repeat(50_000)}\n`);
    await assert.rejects(take(at, changes(path), 0), /too large/);
    assert.equal(index(), old);
  });
  test("lines that repeat, and a write of an agent between the read and the write: Git would take another place", async () => {
    const { root, git, write, read, status, at } = repo(), block = (n) => `{\n  v = ${n}\n}\n`, file = (...list) => list.map(block).join("");
    const real = { ...at, ...disk }, row = changes("r"), index = () => git("show", ":r");
    write("r", file(3, 3, 3, 3));
    git("add", "r");
    git("commit", "-qm", "r");
    write("r", file(9, 9, 9, 3));
    const seen = bodyOf(await fileDiff(at, row)), late = file(7, 9, 9, 9, 3);
    let reads = 0;
    await assert.rejects(discardChange({ ...real, read: async (path) => { if (++reads === 2) write("r", late); return disk.read(path); } }, row, seen, 1), /changed since/);
    assert.equal(read("r"), late);
    write("r", file(9, 9, 9, 3));
    await assert.rejects(discardChange({ ...real, write: async (...args) => { write("r", late); return disk.write(...args); } }, row, seen, 1), /stale/);
    assert.equal(read("r"), late);
    write("r", file(9, 9, 9, 3));
    const other = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: root, env, input: file(7, 3, 3, 3, 3), encoding: "utf8" }).trim();
    const { exec } = at;
    await assert.rejects(toggleChange({ ...at, exec: async (command, ...rest) => { if (command === "sh") git("update-index", "--cacheinfo", `100644,${other},r`); return exec(command, ...rest); } }, row, seen, 1), /changed since/);
    assert.equal(index(), file(7, 3, 3, 3, 3), "the index of the agent stays");
    git("reset", "-q", "--hard");

    // A file that went away or came back since: no patch for it.
    write("a", "changed\n");
    const old = bodyOf(await fileDiff(at, changes("a")));
    rmSync(join(root, "a"));
    for (const text of [old, bodyOf(await fileDiff(at, changes("a")))]) for (const act of [toggleChange, discardChange]) await assert.rejects(act(real, changes("a"), text, 0), /was deleted/);
    assert.deepEqual(status(), [" D a"]);
    git("reset", "-q", "--hard");
    write("n", "new\n");
    git("add", "n");
    await assert.rejects(toggleChange(at, staged("n"), bodyOf(await fileDiff(at, staged("n"))), 0), /changed since/);
    assert.deepEqual(status(), ["A  n"]);
    git("rm", "-qf", "n");

    // A file that Git stores in another form can lose more than the change. Staging it is safe.
    git("config", "filter.strip.clean", "grep -v OUTPUT || true");
    write(".git/info/attributes", "a filter=strip\ncrlf text=auto\n");
    write("a", "one\nOUTPUT of a long run\ntwo\nTHREE\n");
    await assert.rejects(take(at, changes("a"), 0, true), /stores it/);
    assert.equal(read("a"), "one\nOUTPUT of a long run\ntwo\nTHREE\n");
    await take(at, changes("a"), 0);
    assert.deepEqual([git("show", ":a"), read("a")], ["one\ntwo\nTHREE\n", "one\nOUTPUT of a long run\ntwo\nTHREE\n"]);
    // Also if only the old lines have another form.
    git("config", "filter.hide.clean", "sed s/hunter2/%PASS%/");
    git("config", "filter.hide.smudge", "sed s/%PASS%/hunter2/");
    write(".git/info/attributes", "secret filter=hide\n");
    write("secret", "pass=hunter2\n");
    git("add", "secret");
    write("secret", "pass=other\n");
    await assert.rejects(take(at, changes("secret"), 0, true), /stores it/);
    assert.equal(read("secret"), "pass=other\n");
    write(".git/info/attributes", "");
    // And if they are not UTF-8, which Herdr cannot give back.
    writeFileSync(join(root, "latin"), Buffer.from([0x63, 0xe9, 10]));
    git("add", "latin");
    write("latin", "cé\n");
    await assert.rejects(take(at, changes("latin"), 0, true), /not UTF-8/);
    assert.equal(read("latin"), "cé\n");
    // Line ends that Git keeps as they are stay so.
    write("dos", "1\r\n2\r\n3\n");
    git("add", "dos");
    write("dos", "one\r\n2\r\nthree\r\n");
    await take(at, changes("dos"), 0, true);
    assert.equal(read("dos"), "1\r\n2\r\nthree\r\n");
    // A link and a type change have one change each.
    symlinkSync("x", join(root, "link"));
    git("add", "link");
    rmSync(join(root, "link"));
    symlinkSync("y", join(root, "link"));
    await assert.rejects(take(at, changes("link"), 0, true), /only one change/);
    rmSync(join(root, "link"));
    write("link", "x");
    await assert.rejects(take(at, changes("link"), 0), /only one change/);
  });
});
