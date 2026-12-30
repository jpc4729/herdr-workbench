// A made-up repository for the tests of the popup: what Git, Worktrunk, GitHub and the launcher say of it.
import assert from "node:assert/strict";
import { app, command, context, open, popupTest } from "./host.mjs";

/** The accounts that the launcher lists. */
export const ACCOUNTS = "claude-low\tLow\tclaude\t10\t20\t3h\t1\nclaude-team\tTeam\tclaude\t60\t30\t3h\t0\ncodex-team\tTeam\tcodex\t40\t5\t3h\t0\n";

/** Lets each read that is ready go on, while others still wait. */
export const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A test on such a repository. `replies` takes the place of an answer by its name, also with a promise, `calls` has the reads of Git and its tools, and
 * `count` how many of each there were. `launched` has what the launcher was asked, and `launch` its answers. `advance` moves the clock.
 */
export const repoTest = (name, run) => popupTest(name, async () => {
  const { now } = Date, storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage"), writes = [];
  const calls = [], launched = [], replies = {}, timers = new Set(), cx = context();
  const launch = { profiles: ACCOUNTS, repos: "", project: { code: 0, stdout: "", stderr: "" }, write: { code: 0, stdout: "", stderr: "" } };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => null, setItem: (k) => writes.push(k), removeItem: (k) => writes.push(k),
  } });
  let time = now();
  Date.now = () => time;
  cx.timer.after = (ms, fn, options) => {
    const timer = { due: time + ms, fn, owner: options?.owner, cancel: () => timers.delete(timer) };
    timers.add(timer);
    return timer;
  };
  const advance = (ms) => {
    time += ms;
    for (const timer of timers) if (timer.due <= time) {
      timer.cancel();
      if (timer.owner === null) timer.fn(cx);
    }
  };
  /** The launcher: a list, or a choice that it writes. @returns {Promise<object>} */
  const launcher = async (args, cwd) => {
    launched.push([args.join(" "), cwd]);
    const list = args[0] === "--list" ? args[1] : null, reply = await (list === "project-accounts" ? launch.project : list ? launch[list] : launch.write);
    return typeof reply === "string" ? { code: 0, stdout: reply, stderr: "" } : reply;
  };
  app.exec = async (cmd, args, options) => {
    if (cmd === command) return launcher(args, options?.cwd);
    if (cmd === "python3" && args.at(-1).endsWith("/modules")) return { code: 0, stdout: "", stderr: "" };
    if (cmd === "/bin/test") return { code: await (replies.folder ?? 0), stdout: "", stderr: "" };
    if (cmd === "test") return { code: 1, stdout: "", stderr: "" }; // the folder of a new worktree is free
    const path = options?.cwd ?? args[1], root = path.replace(/\/(linked|main)$/, "");
    const op = cmd === "gh" ? (args[1] !== "list" ? "browse" : args.includes("--head") ? "head" : "prs")
      : cmd === "env" ? "url" : cmd === "wt" ? (args.includes("prune") ? "prune" : args[2] === "list" ? "wt" : "default") : args[2];
    calls.push({ op, path, args });
    const stdout = {
      worktree: `worktree ${root}/main\nbranch refs/heads/main\n\nworktree ${root}/linked\nbranch refs/heads/feat/x\n`,
      "for-each-ref": "refs/heads/feat/x\t\t\t\tabc123\n", remote: "origin\n", config: "false\n",
      url: "git@github.com:kit/aspen.git\n", default: "main\n", "rev-list": "0\n", "rev-parse": `${path}/.git\n`,
      status: "", wt: '{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}',
      prune: "[]", head: "[]", prs: '[{"number":7,"headRefName":"feat/x","state":"OPEN"}]', browse: "",
      "merge-base": { code: 1, stdout: "", stderr: "" },
    };
    if (args[0] === "--git-dir") return { code: 1, stdout: "", stderr: "" };
    const reply = await (replies[op] ?? stdout[op]);
    return typeof reply === "string" ? { code: 0, stdout: reply, stderr: "" } : reply;
  };
  const count = (...ops) => ops.map((op) => calls.filter((c) => c.op === op).length);
  /** The popup at a step of the repo `repo`, which is also its folder. */
  const at = (repo, step = "checkouts", more = {}) => open({ repo, step, path: `/${repo}/linked`, worktree: `/${repo}/linked`, branch: "feat/x", ...more }, cx);
  /** The popup with the accounts for the folder /w. */
  const accounts = (more = {}) => open({ folder: "/w", label: "w", ...more }, cx);
  try {
    await run({ at, accounts, cx, count, replies, calls, launched, launch, advance });
    assert.deepEqual(writes, [], "opening a popup never writes hints to storage");
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    Date.now = now;
  }
});
