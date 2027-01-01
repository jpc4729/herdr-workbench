#!/usr/bin/env node
// Commit, undo and amend, in real repositories.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { until } from "../../../support/herdr.mjs";
import { changes, env, repo, staged } from "../../../support/hosts/changes.mjs";

const { amend, commit, undo } = await import("../../../../../herdr-app/mods/changes/data/commit.js");
const { CommitError } = await import("../../../../../herdr-app/mods/changes/model/words.js");
const { stage } = await import("../../../../../herdr-app/mods/changes/data/stage.js");
const { stagedNow } = await import("../../../../../herdr-app/mods/changes/data/git.js");
const { history, messages } = await import("../../../../../herdr-app/mods/changes/data/history.js");
const { readCommit } = await import("../../../../../herdr-app/mods/changes/diff/data/diff.js");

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
describe("Commits in Git", { concurrency: 8 }, () => {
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
    assert.match((await readCommit(at, git("rev-parse", "HEAD").trim())).lines.join("\n"), /^\+x$/m, "the first commit has a diff too");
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

  test("a commit during whose hook Herdr quits still gives the checkout its new index", async () => {
    const { root, git, write, status, at } = repo(), { exec } = at;
    write(".git/hooks/pre-commit", "#!/bin/sh\nsleep 0.3\necho checked\n");
    chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
    // The program goes on with closed pipes, and nobody gets its answer. The same without the pipes if only a window closes.
    const closing = () => new Promise((ended) => {
      at.exec = (command, args, options) => args.includes("commit") ? new Promise(() => {
        const child = spawn(command, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout.destroy();
        child.stderr.destroy();
        child.on("exit", ended);
      }) : exec(command, args, options);
    });
    write("a", "mine");
    write("new", "new");
    let end = closing();
    commit(at, "mine", "changes");
    await end;
    assert.deepEqual([git("log", "-1", "--format=%s"), status()], ["mine\n", []]);
    write("a", "better");
    git("add", "a");
    end = closing();
    amend(at, git("rev-parse", "HEAD").trim(), "better", await stagedNow(at));
    await end;
    assert.deepEqual([git("log", "--format=%s"), status()], ["better\nfirst\n", []]);
    assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index.")), []);
  });
  test("Git ends before the time limit of Herdr, which ends only its shell, and commits nothing later", async () => {
    const { root, git, write, status, at } = repo(), { exec } = at;
    write(".git/short/sleep", "#!/bin/sh\nexec /bin/sleep 0.3\n");
    write(".git/hooks/pre-commit", "#!/bin/sh\n/bin/sleep 1\ntouch .git/late\n");
    for (const file of [".git/short/sleep", ".git/hooks/pre-commit"]) chmodSync(join(root, file), 0o755);
    at.exec = (command, args, options) => exec("env", [`PATH=${root}/.git/short:${env.PATH}`, command, ...args], options);
    write("a", "mine");
    await assert.rejects(commit(at, "mine", "changes"), { message: "Git was stopped. A commit can take ten minutes." });
    await until(() => existsSync(join(root, ".git/late")), "the end of the hook");
    assert.deepEqual([git("log", "--format=%s"), status()], ["first\n", [" M a"]]);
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
});
