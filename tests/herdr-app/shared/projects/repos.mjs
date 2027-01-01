#!/usr/bin/env node
// Which repos the projects folder has, in which order, and how a pin is kept.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fakeHerdr, realExec } from "../../support/herdr.mjs";
import { scratch } from "../../support/scratch.mjs";

const root = `${scratch}/Private [root]`, src = `${root}/projects`, app = { env: process.env };
fakeHerdr(app, { appHome: () => `${root}/herdr-app` });
const { readRepos, setPin } = await import("../../../../herdr-app/shared/projects/repos.js");
const file = `${root}/pins`, pins = () => readFileSync(file, "utf8");
const keys = async () => (await readRepos()).map(({ key }) => key);

/** Makes checkouts below the projects folder: a clone, or with `worktree` one whose .git is a file. */
const clone = (path) => mkdirSync(`${src}/${path}/.git/refs`, { recursive: true });
function worktree(path) {
  mkdirSync(`${src}/${path}`, { recursive: true });
  writeFileSync(`${src}/${path}/.git`, "gitdir: x");
}

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  app.exec = realExec(app);
  app.read = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  app.write = async (path, text, expected) => {
    if ((existsSync(path) ? pins() : null) !== expected) throw Error("stale");
    writeFileSync(path, text);
  };
});

test("the pinned repos come first in their own order, and the others by name", async () => {
  for (const path of ["kit/repo-10/main", "kit/repo-9/main", "Acme/api/main", "zed/site/main"]) clone(path);
  writeFileSync(file, "zed/site\ngone/repo\nkit/repo-10\nzed/site\n../escape\nno-slash\n");
  assert.deepEqual((await readRepos()).map(({ key, label, pinned }) => [key, label, pinned]),
    [["zed/site", "site", true], ["kit/repo-10", "repo-10", true], ["Acme/api", "api", false], ["kit/repo-9", "repo-9", false]]);
});

test("a repo opens in its primary clone, else in its first checkout", async () => {
  for (const path of ["kit/a/feat-10", "kit/a/feat-9", "kit/b/a-branch", "kit/b/z-branch"]) worktree(path);
  clone("kit/b/main");
  assert.deepEqual((await readRepos()).map(({ path }) => path), [`${src}/kit/a/feat-9`, `${src}/kit/b/main`]);
});

test("links, files, hidden folders and folders without a checkout are no repos", async () => {
  clone("kit/real/main");
  clone("kit/real/main/packages"); // deeper than a checkout
  for (const path of [".hidden/a/main", "kit/.hidden/main", "kit/only-hidden/.cache", "kit/empty"]) mkdirSync(`${src}/${path}`, { recursive: true });
  writeFileSync(`${src}/kit/real/notes`, "");
  clone("kit/line/a\nb");
  symlinkSync(`${src}/kit`, `${src}/linked`);
  symlinkSync(`${src}/kit/real`, `${src}/kit/alias`);
  assert.deepEqual((await readRepos()).map(({ path }) => path), [`${src}/kit/real/main`]);
  rmSync(src, { recursive: true });
  assert.deepEqual(await readRepos(), [], "without the folder there is none");
});

test("a list that cannot be read says why, and one closed folder hides only itself", async () => {
  app.exec = async () => ({ code: 1, stdout: "", stderr: "find: .: Permission denied\n" });
  await assert.rejects(readRepos(), /Permission denied/);
  app.exec = async () => ({ code: 1, stdout: "./kit/a/main\0", stderr: "find: ./b: Permission denied\n" });
  assert.deepEqual(await keys(), ["kit/a"]);
});

test("a pin is kept in its file, once and in order", async () => {
  assert.deepEqual(await setPin("kit/b", true), ["kit/b"]);
  assert.deepEqual(await setPin("kit/a", true), ["kit/b", "kit/a"]);
  await setPin("kit/a", true);
  assert.equal(pins(), "kit/b\nkit/a\n");
  assert.deepEqual(await setPin("kit/b", false), ["kit/a"]);
  await setPin("kit/gone", false);
  assert.equal(pins(), "kit/a\n");
  for (const key of ["../a", "a", "a/b/c", "a/b c", "a/b\nc/d", "./x"]) await assert.rejects(setPin(key, true), /only owner\/repo/, key);
});

test("two pins at the same time are both kept, and a disk that is full says so", async () => {
  await Promise.all([setPin("kit/a", true), setPin("kit/b", true)]);
  assert.deepEqual(pins().trim().split("\n").sort(), ["kit/a", "kit/b"]);
  app.write = async () => { throw Error("No space left on device"); };
  await assert.rejects(setPin("kit/c", true), /No space left/);
});
