#!/usr/bin/env node
// What the Git panel does in Git, in real repositories.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { changes, disk, drop, env, repo, staged } from "../../../support/hosts/changes.mjs";

const { CommitError, amend, commit, commitDiff, discard, fileDiff, history, messages, planDiscard, stage, stageAll, stagedNow, toggleChange, discardChange, undo, unstage, unstageAll } = await import("../../../../../herdr-app/mods/changes/git/commands.js");
const { changeStarts, diffRows } = await import("../../../../../herdr-app/mods/changes/diff/diff.js");
const { bodyOf } = await import("../../../../../herdr-app/mods/changes/diff/patch.js");
const { splitStatus } = await import("../../../../../herdr-app/shared/git/checkout/letters.js");

const take = async (at, row, number, discards = false) => (discards ? discardChange : toggleChange)({ ...at, ...disk }, row, bodyOf(await fileDiff(at, row)), number);

// Keep the wrapper process alive. Also exercise the fallback on Git versions
// that do have configurable hooks.
function wrapGit({ root, at, write }, old) {
  write(".git/old/git", `#!/bin/sh
${old ? 'case " $* " in *" hook list "*) exit 129 ;; esac' : ""}
PATH=\${PATH#*:} git "$@"
exit $?
`);
  chmodSync(join(root, ".git/old/git"), 0o755);
  const execute = at.exec;
  at.exec = (command, args, options) => execute("env", [`PATH=${root}/.git/old:${env.PATH}`, command, ...args], options);
}

// Each test has its own repository, so they can wait for Git at the same time.
describe("Changes in Git", { concurrency: 8 }, () => {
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
    await assert.rejects(drop(at, staged("n", "A")), /no room/);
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
    assert.match(await commitDiff(at, merge.id), /^-main\n\+both$/m, "a merge shows what it brought to its branch");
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

  test("a commit has only the staged files, or all of them. Its message can have more lines", async () => {
    const { git, write, status, at } = repo({ empty: true });
    assert.deepEqual([await history(at, 5), await messages(at)], [{ commits: [], more: false }, []]);
    write("x", "x");
    write("y", "y");
    await stage(at, changes("x", "U"));
    await commit(at, "feat: x\n\nWhy.\n# 12 is no comment", "staged");
    assert.deepEqual([git("log", "-1", "--format=%B").trim(), status()], ["feat: x\n\nWhy.\n# 12 is no comment", ["?? y"]]);
    const { commits: [first] } = await history(at, 5);
    await assert.rejects(undo(at, first.id), /first commit/);
    assert.equal(git("rev-parse", "HEAD").trim(), first.id);
    await stage(at, changes("y", "U"));
    await amend(at, first.id, "", await stagedNow(at));
    assert.deepEqual([git("log", "--format=%s").trim(), git("ls-files").trim()], ["feat: x", "x\ny"], "but it can be amended");
    assert.match(await commitDiff(at, git("rev-parse", "HEAD").trim()), /^\+x$/m, "the first commit has a diff too");
  });

  test("the history says what no remote has, and only that can be undone or amended", async () => {
    const { root, git, write, read, status, at } = repo();
    execFileSync("git", ["init", "-q", "--bare", `${root} remote`], { env });
    git("remote", "add", "origin", `${root} remote`);
    assert.deepEqual((await history(at, 5)).commits.map((c) => c.pushed), [false], "a remote without a fetch");
    git("push", "-qu", "origin", "main");
    write("a", "two");
    await commit(at, "second\n\nbody", "changes");
    write("a", "three");
    // Files that somebody staged after the panel looked mean a choice.
    git("add", "a");
    await assert.rejects(commit(at, "third", "changes"), /staged by now/);
    git("reset", "-q");
    await commit(at, "third\nwith a body", "changes");
    assert.equal(git("log", "-1", "--format=%s|%b").trim(), "third|with a body", "the first line is the subject");
    await amend(at, (await history(at, 1)).commits[0].id, "third", "");
    const { commits, more } = await history(at, 2);
    assert.deepEqual([commits.map((c) => [c.subject, c.pushed, c.author]), more], [[["third", false, "Ann"], ["second", false, "Ann"]], true]);
    assert.ok(Math.abs(commits[0].at - Date.now()) < 60000);
    assert.deepEqual((await history(at, 9)).commits.map((c) => c.pushed), [false, false, true]);
    assert.deepEqual(await messages(at), ["third", "second\n\nbody", "first"]);
    await assert.rejects(undo(at, commits[1].id), /changed/, "only the last one");
    assert.equal(await undo(at, commits[0].id), "third");
    assert.deepEqual([read("a"), status(), git("log", "--format=%s").trim()], ["three", ["M  a"], "second\nfirst"]);
    // Amend takes only what the question named.
    const [last] = (await history(at, 1)).commits, seen = await stagedNow(at);
    write("late", "late");
    git("add", "late");
    await assert.rejects(amend(at, last.id, "better", seen), /not the same/);
    git("rm", "-q", "--cached", "late");
    await amend(at, last.id, "better\n\nbody", seen);
    assert.deepEqual([git("log", "--format=%s").trim(), git("show", "HEAD:a"), status()], ["better\nfirst", "three", ["?? late"]]);
    git("push", "-q", "origin", "main");
    const [pushed] = (await history(at, 1)).commits;
    await assert.rejects(undo(at, pushed.id), /already/);
    await assert.rejects(amend(at, pushed.id, "x", ""), /already/);
    // The same without an upstream, because another branch of the remote has the commit.
    git("branch", "--unset-upstream");
    await assert.rejects(undo(at, pushed.id), /already/);
    assert.equal(git("rev-parse", "HEAD").trim(), pushed.id);
  });

  test("“Commit all” takes no repository in a folder, because Git would store only a link to it", async () => {
    const { root, git, write, status, at } = repo(), before = git("rev-parse", "HEAD");
    git("worktree", "add", "-q", "tree");
    write("a", "changed");
    await assert.rejects(commit(at, "all", "changes"), /^Error: tree\/ is a Git repository of its own/);
    assert.deepEqual([git("rev-parse", "HEAD"), status()], [before, [" M a", "?? tree/"]]);
    git("worktree", "remove", "--force", join(root, "tree"));
    await commit(at, "all", "changes");
    assert.deepEqual(status(), []);
  });
  test("a failed commit shows the end of what its hooks printed, and a hook has ten minutes", async () => {
    const { root, git, write, at } = repo(), { exec } = at, times = [];
    at.exec = (command, args, options) => { if (args.includes("commit")) times.push(options.timeout); return exec(command, args, options); };
    const hook = (...lines) => { write(".git/hooks/pre-commit", `#!/bin/sh\n${lines.join("\n")}\n`); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755); };
    const fails = async (run) => { let message; await assert.rejects(run, (e) => { message = e.message; return e instanceof CommitError; }); return message.split("\n"); };
    hook("echo 'trim trailing whitespace.....Passed'", "printf '10%%\\r100%%\\n\\n'", "printf '\\033[31mx.js: \\033]8;;http://x\\033\\\\no semicolon\\033]8;;\\033\\\\\\033[0m\\n'", "exit 1");
    write("a", "changed");
    const [last] = (await history(at, 1)).commits, said = ["trim trailing whitespace.....Passed", "100%", "x.js: no semicolon"];
    assert.deepEqual(await fails(commit(at, "all", "changes")), said);
    assert.deepEqual(await fails(amend(at, last.id, "", await stagedNow(at))), said);
    assert.deepEqual(times, [600000, 600000]);
    hook("i=0; while [ $i -lt 99 ]; do i=$((i + 1)); echo line $i; done; exit 1");
    const long = await fails(commit(at, "all", "staged"));
    assert.deepEqual([long.length, long[0], long[1], long.at(-1)], [41, "…", "line 60", "line 99"]);
    // Git says on stdout that there is nothing to commit, after a hook that passed.
    hook("echo Passed");
    git("reset", "-q", "--hard");
    assert.match((await fails(commit(at, "none", "changes"))).at(-1), /^nothing to commit/);
  });
  test("a commit counts as made if only the hook after it took too long", async () => {
    const { git, write, at } = repo(), late = { ...at, exec: (command, args, options) => at.exec(command, args, options).then((r) => args.includes("commit") ? Promise.reject(Error("too long")) : r) };
    write("a", "mine\n");
    await commit(late, "fix: mine", "changes");
    assert.deepEqual([git("log", "-1", "--format=%s").trim(), git("status", "--porcelain")], ["fix: mine", ""]);
    const [{ id }] = (await history(at, 1)).commits;
    await amend(late, id, "fix: better", "");
    assert.equal(git("log", "-1", "--format=%s").trim(), "fix: better");
    write(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
    chmodSync(join(at.root, ".git/hooks/pre-commit"), 0o755);
    write("a", "more\n");
    await assert.rejects(commit(late, "fix: more", "changes"), /too long/);
    // An agent commits while a hook before the commit takes too long. That is not the commit of the user.
    write("b", "agent\n");
    const other = { ...at, exec: async (command, args, options) => {
      if (!args.includes("commit")) return at.exec(command, args, options);
      git("commit", "-qnm", "agent", "--allow-empty", "--only");
      throw Error("too long");
    } };
    git("add", "a");
    await assert.rejects(commit(other, "fix: more", "staged"), /too long/);
    const [{ id: last }] = (await history(at, 1)).commits;
    await assert.rejects(amend(other, last, "", await stagedNow(at)), /too long/);
  });

  for (const fails of [false, true]) test("Commit all cannot take an independent staging immediately after add, even if a hook " + (fails ? "fails" : "passes"), async () => {
    const { root, at, git, write } = repo(), { exec } = at;
    write("a", "mine");
    if (fails) {
      write(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
      chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    }
    let staged = false;
    at.exec = async (command, args, options) => {
      const result = await exec(command, args, options);
      if (!staged && args.includes("add") && args.includes("-A")) {
        write("other", "only copy");
        git("add", "other");
        rmSync(join(root, "other"));
        staged = true;
      }
      return result;
    };
    await assert.rejects(commit(at, "mine", "changes"));
    assert.ok(staged);
    assert.equal(git("show", ":other"), "only copy");
    assert.equal(git("diff", "--cached", "--name-only"), "other\n");
    assert.equal(git("log", "-1", "--format=%s").trim(), "first");
  });

  test("a failed Commit all preserves independently staged content, even on a path it staged", async () => {
    const { root, at, git, write } = repo();
    write("a", "mine");
    at.before = (args) => {
      if (!args.includes("commit")) return;
      at.before = null;
      for (const path of ["a", "other"]) {
        write(path, "only copy");
        git("add", path);
        rmSync(join(root, path));
      }
      throw Error("commit failed");
    };
    await assert.rejects(commit(at, "mine", "changes"), /commit failed/);
    assert.equal(git("show", ":a"), "only copy");
    assert.equal(git("show", ":other"), "only copy");
  });

  for (const fails of [false, true]) test("staging in a hook and in another process both survive a commit that " + (fails ? "fails" : "succeeds"), async () => {
    const { root, at, write, git } = repo();
    write("a", "mine");
    write(".git/hooks/pre-commit", `#!/bin/sh
set -e
test "$(git show :a)" = mine
echo hook > hook
git add hook
rm hook
unset GIT_INDEX_FILE
echo independent > other
git add other
rm other
exit ${fails ? 1 : 0}
`);
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    const result = commit(at, "mine", "changes");
    if (fails) await assert.rejects(result, CommitError);
    else assert.equal(await result, undefined);
    assert.equal(git("show", ":other"), "independent\n");
    assert.equal(git("show", ":hook"), "hook\n");
    assert.equal(git("diff", "--cached", "--name-only"), fails ? "hook\nother\n" : "other\n");
    assert.equal(git("show", "HEAD:a"), fails ? "one\ntwo\nthree\n" : "mine");
    assert.equal(git("ls-tree", "--name-only", "HEAD", "--", "other"), "");
    assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), []);
  });

  test("a branch switch or an index lock just before the commit stops it without removing anyone's lock", async () => {
    for (const lock of [true, false]) {
      const { root, at, git, write, read } = repo();
      write("a", "mine");
      git("branch", "other");
      at.before = (args) => {
        if (!args.includes("commit")) return;
        at.before = null;
        if (lock) write(".git/index.lock", "busy");
        else git("symbolic-ref", "HEAD", "refs/heads/other");
      };
      await assert.rejects(commit(at, "mine", "changes"), /changed/);
      assert.equal(git("log", "--all", "--format=%s"), "first\n");
      assert.equal(git("diff", "--cached", "--name-only"), "");
      if (lock) assert.equal(read(".git/index.lock"), "busy");
      assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), lock ? ["index.lock"] : []);
    }
  });

  for (const mode of ["", " through a wrapper", " on older Git"]) test("a hook that moves HEAD to another branch at the same tip cannot redirect the commit" + mode, async () => {
    const fixture = repo(), { root, at, write, git } = fixture;
    if (mode) wrapGit(fixture, mode === " on older Git");
    git("branch", "other");
    write("a", "mine");
    write(".git/hooks/pre-commit", "#!/bin/sh\ngit symbolic-ref HEAD refs/heads/other\n");
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    await assert.rejects(commit(at, "mine", "changes"), /changed/);
    assert.equal(git("symbolic-ref", "HEAD"), "refs/heads/other\n");
    assert.equal(git("log", "--all", "--format=%s"), "first\n");
    assert.equal(git("diff", "--cached", "--name-only"), "");
    assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), []);
  });

  for (const old of [false, true]) test("the user's transaction hook can veto a commit, and hooks can update other refs" + (old ? " on older Git" : ""), async () => {
    const fixture = repo(), { root, at, write, read, git } = fixture;
    if (old) wrapGit(fixture, true);
    git("config", "core.hooksPath", ".git/my hooks");
    const hook = (name, body) => {
      write(".git/my hooks/" + name, "#!/bin/sh\nset -e\n" + body + "\n");
      chmodSync(join(root, ".git/my hooks/" + name), 0o755);
    };
    hook("pre-commit", `test "$(git config core.hooksPath)" = ".git/my hooks"
git update-ref refs/test/before HEAD`);
    hook("post-commit", "git update-ref refs/test/after HEAD");
    hook("reference-transaction", `if [ "$1" = prepared ]; then
  while read -r old new ref; do
    echo "$ref" >> .git/seen
    if [ "$ref" = refs/heads/main ] && [ -e .git/veto ]; then echo "veto" >&2; exit 1; fi
  done
fi`);
    write("a", "mine");
    write(".git/veto", "stop");
    await assert.rejects(commit(at, "mine", "changes"), /veto/);
    assert.equal(git("log", "--format=%s"), "first\n");
    rmSync(join(root, ".git/veto"));
    await commit(at, "mine", "changes");
    assert.equal(git("rev-parse", "refs/test/before"), git("rev-parse", "HEAD^"));
    assert.equal(git("rev-parse", "refs/test/after"), git("rev-parse", "HEAD"));
    assert.equal(read(".git/seen").split("\n").filter(line => line === "refs/heads/main").length, 2);
    assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), []);
  });

  test("Amend carries Git notes to the new commit", async () => {
    const { at, git } = repo();
    git("config", "notes.rewriteRef", "refs/notes/commits");
    git("config", "notes.rewrite.amend", "true");
    git("notes", "add", "-m", "keep", "HEAD");
    await amend(at, git("rev-parse", "HEAD").trim(), "better", "");
    assert.equal(git("notes", "show", "HEAD"), "keep\n");
    assert.equal(git("log", "-1", "--format=%s"), "better\n");
  });

  test("a post-commit hook can leave intent to add without changing the tree", async () => {
    const { root, at, write, git, status } = repo();
    write("a", "mine");
    git("add", "a");
    write(".git/hooks/post-commit", "#!/bin/sh\necho next > next\ngit add -N next\n");
    chmodSync(join(root, ".git/hooks/post-commit"), 0o755);
    await commit(at, "mine", "staged");
    assert.deepEqual(status(), [" A next"]);
  });

  test("a failed staged commit keeps intent to add from its hook", async () => {
    const { root, at, write, git, status } = repo();
    write("a", "mine");
    git("add", "a");
    write(".git/hooks/pre-commit", "#!/bin/sh\necho next > next\ngit add -N next\nexit 1\n");
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    await assert.rejects(commit(at, "mine", "staged"), CommitError);
    assert.deepEqual(status(), [" A next", "M  a"]);
  });

  for (const action of ["refresh", "stage", "fail", "fail all"]) test("the recovery index keeps intent to add after a hook and a live index change: " + action, async () => {
    const { root, at, write, git } = repo(), fails = action.startsWith("fail"), all = action === "fail all";
    write("a", "mine");
    if (!all) git("add", "a");
    const hook = ".git/hooks/" + (fails ? "pre-commit" : "post-commit");
    write(hook, `#!/bin/sh
set -e
echo next > next
git add -N next
${all ? "echo also > also; git add also" : ""}
unset GIT_INDEX_FILE
${action === "refresh" ? "touch -t 200101010000 dir/b; git status --porcelain" : "echo other > other; git add other; rm other"}
exit ${fails ? 1 : 0}
`);
    chmodSync(join(root, hook), 0o755);
    const result = commit(at, "mine", all ? "changes" : "staged");
    let note;
    if (fails) await assert.rejects(result, error => { note = error.message; return error instanceof CommitError; });
    else note = await result;
    assert.equal(git("show", "HEAD:a"), fails ? "one\ntwo\nthree\n" : "mine");
    if (action !== "refresh") assert.equal(git("show", ":other"), "other\n");
    if (all) assert.equal(git("diff", "--cached", "--name-only"), "other\n");
    assert.match(note, /separate index is in/);
    const saved = { ...env, GIT_INDEX_FILE: note.match(/separate index is in (.*)\.$/)[1] };
    assert.equal(execFileSync("git", ["status", "--porcelain", "--", "next"], { cwd: root, env: saved, encoding: "utf8" }), " A next\n");
    assert.equal(existsSync(join(root, ".git/index.lock")), false);
  });

  test("a conflicting hook and live edit keep both staged copies for recovery", async () => {
    const { root, at, write, git } = repo();
    write("a", "mine");
    write(".git/hooks/pre-commit", `#!/bin/sh
set -e
echo hook > extra
git add extra
unset GIT_INDEX_FILE
echo independent > extra
git add extra
rm extra
exit 1
`);
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    await assert.rejects(commit(at, "mine", "changes"), (error) => {
      const [copy] = readdirSync(join(root, ".git")).filter(name => name.startsWith("index.workbench."));
      assert.ok(copy && error.message.includes(copy));
      const saved = { ...env, GIT_INDEX_FILE: join(root, ".git", copy, "index") };
      assert.equal(execFileSync("git", ["show", ":extra"], { cwd: root, env: saved, encoding: "utf8" }), "hook\n");
      return true;
    });
    assert.equal(git("show", ":extra"), "independent\n");
    assert.equal(git("diff", "--cached", "--name-only"), "extra\n");
    assert.equal(existsSync(join(root, ".git/index.lock")), false);
  });

  test("a late edit cannot get into Commit staged or Amend", async () => {
    for (const edit of [false, true]) {
      const { root, at, write, git } = repo();
      write("a", "mine");
      git("add", "a");
      const before = git("rev-parse", "HEAD").trim(), selection = await stagedNow(at);
      at.before = (args) => {
        if (!args.includes("commit")) return;
        at.before = null;
        write("a", "only copy");
        git("add", "a");
        rmSync(join(root, "a"));
      };
      await assert.rejects(edit ? amend(at, before, "amended", selection) : commit(at, "mine", "staged"), /changed/);
      assert.equal(git("rev-parse", "HEAD").trim(), before);
      assert.equal(git("show", ":a"), "only copy");
      assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), []);
    }
  });

  test("the final root check preserves a trailing newline and catches a redirected worktree", async () => {
    const { root, at, write, git } = repo(), folder = join(root, "checkout\n");
    write("checkout\n/a", "selected");
    git("-C", folder, "init", "-qb", "main", "--template=");
    await commit({ ...at, root: folder }, "selected", "changes");
    assert.equal(git("-C", folder, "show", "HEAD:a"), "selected");
    write("checkout\n/a", "changed");
    at.before = (args) => {
      if (args.includes("commit")) git("-C", folder, "config", "core.worktree", join(root, "dir"));
    };
    await assert.rejects(commit({ ...at, root: folder }, "wrong root", "changes"), /changed/);
    assert.equal(git("-C", folder, "show", "HEAD:a"), "selected");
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

  test("“Commit all” that fails leaves nothing staged, so that the next one takes the repaired files", async () => {
    for (const empty of [false, true]) {
      const { root, git, write, status, at } = repo({ empty }), { exec } = at;
      const hook = (text) => { write(".git/hooks/pre-commit", `#!/bin/sh\n${text}\n`); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755); };
      write("a", "bad\n");
      write("new", "new\n");
      // As a pattern, this name means another file.
      write(".gitignore", "*marked\n");
      write(":(top)marked", "marked\n");
      git("--literal-pathspecs", "add", "-f", "-N", ":(top)marked");
      const before = status();
      hook("grep -q bad a || exit 0; echo good > a; echo repaired a; exit 1");
      await assert.rejects(commit(at, "all", "changes"), { message: "repaired a" });
      assert.deepEqual([status(), await stagedNow(at)], [before, ""]);
      await commit(at, "all", "changes");
      assert.deepEqual([git("show", "HEAD:a"), git("show", "HEAD::(top)marked"), git("log", "-1", "--format=%s").trim(), status()], ["good\n", "marked\n", "all", []]);
      // After the time limit, a hook can still hold the index.
      write("a", "again\n");
      at.exec = async (command, args, options) => {
        if (!args.includes("commit")) return exec(command, args, options);
        write(".git/index.lock", "");
        throw Error("git timed out after 600s");
      };
      await assert.rejects(commit(at, "late", "changes"), { message: "git timed out after 600s" });
      assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), ["index.lock"]);
      rmSync(join(root, ".git/index.lock"));
      assert.deepEqual(status(), [" M a"]);
    }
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
  test("Undo takes back only the commit of the question, also if an agent commits right before the write", async () => {
    const { root, git, write, read, status, at } = repo();
    write("a", "mine");
    await commit(at, "mine", "changes");
    const [mine] = (await history(at, 1)).commits;
    at.before = (args) => {
      if (!args.includes("reset") && !args.includes("update-ref")) return;
      at.before = null;
      git("commit", "-q", "--allow-empty", "-m", "of the agent");
    };
    await assert.rejects(undo(at, mine.id), /^Error: The last commit changed/);
    assert.equal(git("log", "--format=%s").trim(), "of the agent\nmine\nfirst");
    // A merge goes back to the first parent, and a detached HEAD moves alone.
    git("reset", "-q", "--hard", mine.id);
    git("switch", "-qc", "side", "HEAD~1");
    write("side", "side");
    await commit(at, "side", "changes");
    git("switch", "-q", "main");
    git("merge", "-q", "--no-edit", "side");
    git("switch", "-q", "--detach");
    const merge = git("rev-parse", "main").trim();
    await undo(at, merge);
    assert.deepEqual([git("rev-parse", "HEAD", "main").trim().split("\n"), read("side"), status()], [[mine.id, merge], "side", ["A  side"]]);
    // As with git reset, not over a conflict, such as one from a stash.
    git("reset", "-q", "--hard");
    write("a", "stashed");
    git("stash", "-q");
    write("a", "other");
    await commit(at, "other", "changes");
    assert.throws(() => git("stash", "pop"));
    await assert.rejects(undo(at, git("rev-parse", "HEAD").trim()), /conflict/);
    assert.equal(existsSync(join(root, ".git/MERGE_HEAD")), false);
  });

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
    const [{ id }] = (await history(at, 1)).commits, rows = diffRows((await commitDiff(at, id)).replace(/\n$/, "").split("\n"));
    assert.deepEqual(rows.filter((row) => row.kind === "file").map((row) => [row.path, row.text.replace(row.path, "").replace(/^.* · /, ""), row.gone]).sort(), [
      ["bin", "binary", false], ["dir/new name", "was old name", false], ["empty", "new", false], ["gone", "deleted", true], ["new\nline é%41", "new line é%41", false], ["sql", "", false],
    ]);
    const sql = rows.slice(rows.findIndex((row) => row.path === "sql"));
    assert.deepEqual(sql.slice(2, 4).map((row) => [row.kind, row.text, row.number]), [["-", "-- drop", 1], ["-", "keep", 2]]);
    assert.ok(sql.some((row) => row.kind === "+" && row.text === "++ add"));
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
