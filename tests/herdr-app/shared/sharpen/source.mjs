#!/usr/bin/env node
// What Sharpen and Notes ask about a session and a run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const { checkSession, helper } = await import("../../../../herdr-app/shared/sharpen/programs.js");
const { RepoSource, SessionSource } = await import("../../../../herdr-app/shared/sharpen/source.js");
const answer = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
const cx = { notify() {}, spawn: (fn) => { void fn(cx); } }, settled = () => new Promise((resolve) => setImmediate(resolve));
const repo = (name) => ({ code: 0, stdout: `/src/${name}\n/src/${name}/.git\n`, stderr: "" });
/** The shown terminal is in this folder. */
const at = (cwd) => Object.assign(app, {
  spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }], terminals: [{ address: "t1", foreground: { pid: 7 } }],
  panes: [{ pane: "p", tab: "t", focused: true, terminal: "t1", cwd, title: "Fix", program: { key: "claude", name: "Claude Code", agent: true } }],
});

test("one program waits for a run as long as Herdr allows, and other questions get a minute", async () => {
  const asked = [];
  app.exec = async (_command, args, { timeout }) => { asked.push([args[2], timeout]); return answer(null); };
  await helper("wait", "a");
  await helper("stop", "a");
  assert.deepEqual(asked, [["wait", 600_000], ["stop", 60_000]]);
});

test("a session with no reply is new, and another one that Sharpen cannot read says why", async () => {
  const session = { profile: "claude-work", id: "a" }, source = new SessionSource(checkSession), target = { terminal: "t1", name: "Fix it", live: { tool: "claude" } };
  const look = async (said) => {
    app.exec = async (_command, args) => answer(args.includes("session") ? said : { live: [session] });
    const { state, reason } = await source.look(target);
    return [state, reason];
  };
  assert.deepEqual(await look({ readable: false, new: true, reason: "No reply.", last: "" }), ["new", "No reply."]);
  assert.deepEqual(await look({ readable: false, new: false, reason: "It is gone.", last: "" }), ["closed", "It is gone."]);
  assert.equal((await look({ readable: true, new: false, reason: "", last: "Done" }))[0], "ready");
});

test("only the latest look at the repo or the session counts, also if an older one answers after it", async () => {
  at("/repo");
  const session = new SessionSource(async () => ({ readable: true, new: false, reason: "", last: "" }));
  for (const [source, reply, seen] of [[new RepoSource(), repo, (found) => found.repo.name], [session, (id) => answer({ live: [{ profile: "claude-work", id }] }), (found) => found.session.id]]) {
    const answers = [];
    app.exec = () => new Promise((resolve) => { answers.push(resolve); });
    source.now(cx);
    source.forget();
    source.now(cx);
    for (const [i, name] of [[1, "new"], [0, "old"]]) { answers[i](reply(name)); await settled(); }
    assert.equal(seen(source.found), "new");
  }
});

test("a switch back to a folder shows its repo at once, and a long session keeps no endless list of them", async () => {
  const source = new RepoSource(), go = async (cwd) => { at(cwd); source.now(cx); const { state } = source.found; await settled(); return state; };
  app.exec = async (_command, args) => repo(args[1].slice(1));
  assert.deepEqual([await go("/a"), await go("/b"), await go("/a"), source.found.repo.name], ["looking", "looking", "ready", "a"]);
  for (let i = 0; i < 400; i++) await go(`/${i}`);
  assert(source.seen.size <= 200);
});
