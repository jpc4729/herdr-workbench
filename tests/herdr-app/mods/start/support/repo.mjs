// A made-up repository for the tests of the popup: what Git, Worktrunk, GitHub and the accounts say of it.
import assert from "node:assert/strict";
import { accountsScript, startable } from "../../../support/accounts.mjs";
import { checkouts, listsCheckouts } from "../../../support/projects.mjs";
import { app, context, open, popupTest, root } from "./host.mjs";

/** The accounts that can start. */
export const ACCOUNTS = [startable("claude-low", 10, 20, "3h"), startable("claude-team", 60, 30, "3h"), startable("codex-team", 40, 5, "3h")];

/** Lets each read that is ready go on, while others still wait. */
export const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A test on such a repository. `replies` takes the place of an answer by its name, also with a promise, `calls` has the reads of Git and its tools, and
 * `count` how many of each there were. `launched` has what the scripts of the accounts were asked, `launch` their answers and the repos, and `pins` the file of the pins. `advance` moves the clock.
 */
export const repoTest = (name, run) => popupTest(name, async () => {
  const { now } = Date, storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage"), writes = [];
  const calls = [], launched = [], replies = {}, cx = context();
  const launch = { accounts: ACCOUNTS, repos: checkouts(), project: [], write: "", check: "" };
  const pins = { text: "kit/aspen\n", writes: [], full: false };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => null, setItem: (k) => writes.push(k), removeItem: (k) => writes.push(k),
  } });
  let time = now();
  Date.now = () => time;
  const advance = (ms) => { time += ms; };
  const result = (reply) => typeof reply === "string" ? { code: 0, stdout: reply, stderr: "" } : reply;
  app.read = async (path) => path === `${root}/pins` ? pins.text : null;
  app.write = async (_path, text) => {
    if (pins.full) throw Error("the disk is full");
    pins.writes.push(pins.text = text);
  };
  app.exec = async (cmd, args, options) => {
    if (listsCheckouts(cmd, args)) return launch.repos;
    if (cmd === "/usr/bin/python3" && args.at(-1).endsWith("/modules")) return { code: 0, stdout: "", stderr: "" };
    if (cmd === "/usr/bin/python3") {
      const asked = args.slice(2);
      launched.push([asked.join(" "), options?.cwd]);
      if (args[1].endsWith("/accounts.py")) return accountsScript(asked, launch);
      return result(await (asked[0] === "check-start" ? launch.check : launch.write));
    }
    if (cmd === "/bin/test") return { code: await (replies.folder ?? 0), stdout: "", stderr: "" };
    if (cmd === "test") return { code: 1, stdout: "", stderr: "" }; // the folder of a new worktree is free
    const path = options?.cwd ?? args[1], repo = path.replace(/\/(linked|main)$/, "");
    const op = cmd === "gh" ? (args[1] !== "list" ? "browse" : args.includes("--head") ? "head" : "prs")
      : cmd === "env" ? "url" : cmd === "wt" ? (args.includes("prune") ? "prune" : args[2] === "list" ? "wt" : "default") : args[2];
    calls.push({ op, path, args });
    const stdout = {
      worktree: `worktree ${repo}/main\nbranch refs/heads/main\n\nworktree ${repo}/linked\nbranch refs/heads/feat/x\n`,
      "for-each-ref": "refs/heads/feat/x\t\t\t\tabc123\n", remote: "origin\n", config: "false\n",
      url: "git@github.com:kit/aspen.git\n", default: "main\n", "rev-list": "0\n", "rev-parse": `${path}/.git\n`,
      status: "", wt: '{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}',
      prune: "[]", head: "[]", prs: '[{"number":7,"headRefName":"feat/x","state":"OPEN"}]', browse: "",
      "merge-base": { code: 1, stdout: "", stderr: "" },
    };
    if (args[0] === "--git-dir") return { code: 1, stdout: "", stderr: "" };
    const reply = await (replies[op] ?? stdout[op]);
    return result(reply);
  };
  const count = (...ops) => ops.map((op) => calls.filter((c) => c.op === op).length);
  /** The popup at a step of the repo `repo`, which is also its folder. */
  const at = (repo, step = "checkouts", more = {}) => open({ repo, step, path: `/${repo}/linked`, worktree: `/${repo}/linked`, branch: "feat/x", ...more }, cx);
  /** The popup with the accounts for the folder /w. */
  const accounts = (more = {}) => open({ folder: "/w", label: "w", ...more }, cx);
  try {
    await run({ at, accounts, cx, count, replies, calls, launched, launch, pins, advance });
    assert.deepEqual(writes, [], "opening a popup never writes hints to storage");
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    Date.now = now;
  }
});
