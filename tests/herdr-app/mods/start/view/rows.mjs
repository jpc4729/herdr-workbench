#!/usr/bin/env node
// The rows of each step, the rules of the cursor, and what Git, Worktrunk, GitHub and the launcher say about them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { branchList, checkouts, newWorktreeArgs, pullRequests, stateHint, worktreeFacts } from "../../../../../herdr-app/mods/start/worktree/branches.js";
import { sessionsAt } from "../../../../../herdr-app/mods/start/worktree/actions.js";
import { choices, cursorAt, enters, expandHome, listLines, moved, repos, startAt, withPins } from "../../../../../herdr-app/mods/start/model.js";
import { forkProfiles, otherClaudeProfiles, profiles } from "../../../../../herdr-app/mods/start/profiles.js";
import { firstStep, keyHints } from "../../../../../herdr-app/mods/start/view/steps.js";

const root = "/Volumes/Test Disk/Private Workbench";
const src = `${root}/projects/`;
const command = `${root}/bin/workbench`;
const connect = { action: "connect" };
test("the popup opens at the step requested by each sidebar button", () => {
  const repo = "demo/aspen", folder = `${src}demo/aspen/main`;
  assert.equal(firstStep({ open: [] }), "repos");
  assert.equal(firstStep({ repo, path: folder }), "checkouts");
  assert.equal(firstStep({ repo, path: folder, step: "checkouts" }), "checkouts");
  assert.equal(firstStep({ repo, path: folder, step: "branch" }), "branch");
  assert.equal(firstStep({ repo, folder }), "profiles");
  assert.equal(firstStep({ step: "continue", folder }), "continue");
  for (const step of ["fork", "summary", "combine"]) assert.equal(firstStep({ step, folder }), step);
  // A worktree's actions also open for a repo outside managed projects.
  assert.equal(firstStep({ step: "actions", repo: null, path: folder, worktree: "/tmp/aspen/feat-x" }), "actions");
  assert.equal(firstStep({ step: "actions", repo, path: folder, worktree: null, branch: "feat/x" }), "actions");
  assert.equal(firstStep({ step: "actions", repo: null }), "repos");
});

test("a first connection needs neither a repo nor an existing account", () => {
  assert.deepEqual(choices("repos", []), [connect, { action: "empty" }]);
  assert.deepEqual(choices("profiles", profiles(""), "", { folder: "/work" }), [connect, { action: "terminal" }, { action: "resume" }]);
  assert.deepEqual(choices("providers"), [
    { provider: "claude", label: "Claude Code" },
    { provider: "codex", label: "Codex" },
    { provider: "agy", label: "Antigravity" },
    { provider: "grok", label: "Grok" },
  ]);
});

test("Esc stays on Connect account when the list arrives during provider selection", () => {
  const target = { folder: "/work" };
  const [pending] = choices("profiles", null, "", target);
  const accounts = profiles("codex-default\tCodex\tcodex\nclaude-1\tClaude\tclaude\t\t\t\t1");
  const rows = choices("profiles", accounts, "", target);
  assert.equal(cursorAt(rows, pending, accounts.picked), 2);
  assert.equal(cursorAt(rows, null, accounts.picked), 1);
  const projects = choices("repos", repos("demo/aspen\taspen\t/a\nacme/api\tapi\t/b"));
  assert.equal(cursorAt(projects, connect, 0), 2);
  assert.equal(cursorAt(projects, { repo: { key: "acme/api" } }, 0), 1);
});

test("git checkouts keep their order and open state, skipping prunable worktrees", () => {
  const porcelain = [
    `worktree ${src}kit/aspen/main`, "HEAD aaa", "branch refs/heads/main", "",
    `worktree ${src}kit/aspen/feat-x`, "HEAD bbb", "branch refs/heads/feat/x", "",
    `worktree ${src}kit/aspen/review`, "HEAD ccc", "detached", "",
    `worktree ${src}kit/aspen/gone`, "HEAD ddd", "branch refs/heads/fix/gone", "prunable gitdir file points to non-existent location", "",
  ].join("\n");
  assert.deepEqual(checkouts(porcelain, [`${src}kit/aspen/feat-x`]), [
    { path: `${src}kit/aspen/main`, branch: "main", folder: "main", primary: true, open: false },
    { path: `${src}kit/aspen/feat-x`, branch: "feat/x", folder: "feat-x", primary: false, open: true },
    { path: `${src}kit/aspen/review`, branch: null, folder: "review", primary: false, open: false },
  ]);
});

test("branch search keeps checkouts first and distinguishes remotes with the same branch", () => {
  const checkout = { path: `${src}kit/aspen/feat-login`, branch: "feat/login" };
  const local = [checkout];
  const refs = [
    "refs/heads/feat/login", "refs/remotes/origin/feat/login",
    "refs/remotes/origin/HEAD", "refs/remotes/origin/fix/a/b",
    "refs/remotes/team/fork/fix/a/b",
  ].join("\n");
  const list = branchList(local, refs, "origin\nteam\nteam/fork\n", `${src}kit/aspen`);
  const origin = { remote: { branch: "fix/a/b", base: "origin/fix/a/b", remote: "origin" } };
  const fork = { remote: { branch: "fix/a/b", base: "team/fork/fix/a/b", remote: "team/fork" } };
  assert.deepEqual(choices("checkouts", list), [{ checkout }, origin, fork, { action: "branch" }]);
  assert.deepEqual(choices("checkouts", list, "fork fab"), [fork, { action: "branch" }, { action: "create", name: "fork fab" }]);
});

test("a local branch without a checkout shows once, under Local branches, tracked or not", () => {
  const refs = [
    "refs/heads/main\t\trefs/remotes/origin/main\t",
    "refs/heads/topic\t\trefs/remotes/other/topic\t[ahead 2]",
    "refs/heads/feat/solo\t\t\t",
    "refs/heads/-x\t\t\t", "refs/heads/feat/a{b}\t\t\t", "refs/heads/feat-taken\t\t\t",
    "refs/remotes/origin/main", "refs/remotes/origin/topic", "refs/remotes/other/topic",
  ].join("\n");
  const local = [
    { path: `${src}kit/aspen`, branch: "main", primary: true },
    { path: `${src}kit/aspen/feat-taken`, branch: null },
  ];
  const { branches, remote } = branchList(local, refs, "origin\nother\n", `${src}kit/aspen`);
  assert.deepEqual(branches, [{ branch: "topic", existing: true }, { branch: "feat/solo", existing: true }]);
  assert.deepEqual(remote, []);
  assert.deepEqual(newWorktreeArgs(branches[0], "claude-work", `${src}kit/aspen`, command).slice(3, 9), ["wt", "switch", "topic", "--path", `${src}kit/aspen/topic`, "--no-cd"]);
});

test("the branch list groups worktrees, local and remote branches under headers the cursor skips", () => {
  const main = { path: `${src}kit/aspen`, branch: "main", primary: true };
  const feat = { path: `${src}kit/aspen/feat-x`, branch: "feat/x", primary: false };
  const topic = { branch: "topic", existing: true };
  const fix = { branch: "fix/a", base: "origin/fix/a", remote: "origin" };
  const list = { local: [main, feat], branches: [topic], remote: [fix] };
  const rows = choices("checkouts", list, "");
  assert.deepEqual(rows, [{ checkout: main }, { checkout: feat }, { branch: topic }, { remote: fix }, { action: "branch" }]);
  assert.deepEqual(listLines(rows), [
    { header: "Worktrees" }, { at: 0 }, { at: 1 }, { header: "Local branches" }, { at: 2 }, { header: "Remote branches" }, { at: 3 },
  ]);
  assert.deepEqual(listLines(choices("checkouts", list, "fix")), [{ header: "Remote branches" }, { at: 0 }]);
});

test("typed text that names no branch exactly offers to create it, with the cursor there when nothing matches", () => {
  const list = { local: [{ path: "/a", branch: "main" }], branches: [{ branch: "feat/old-one", existing: true }], remote: [{ branch: "fix/a", base: "origin/fix/a", remote: "origin" }] };
  for (const exact of ["main", "feat/old-one", "fix/a", "origin/fix/a", " main "]) {
    assert.equal(choices("checkouts", list, exact).some((r) => r.action === "create"), false, exact);
  }
  const partial = choices("checkouts", list, "feat/old");
  assert.deepEqual(partial.slice(-2), [{ action: "branch" }, { action: "create", name: "feat/old" }]);
  assert.equal(startAt(partial), 0);
  const none = choices("checkouts", list, "feat/new-thing");
  assert.deepEqual(none, [{ action: "branch" }, { action: "create", name: "feat/new-thing" }]);
  assert.equal(startAt(none), 1);
  assert.equal(startAt(choices("repos", [], "zz")), -1, "Enter opens no empty space by surprise");
});

test("the profiles of a folder with sessions also go to each session, and the cursor stays on the profile", () => {
  const list = profiles("claude-work\twork\tclaude\t\t\t\t\ncodex-1\tcodex\tcodex\t\t\t\t1");
  const here = { path: "/a", title: "fix login", status: "idle", pane: "p1", space: "s1" };
  const sessions = sessionsAt([here, { ...here, path: "/b" }], "/a");
  assert.deepEqual(sessions, [here]);
  const rows = choices("profiles", list, "", { folder: "/a", sessions });
  assert.deepEqual(rows.map((r) => r.profile?.id ?? r.session?.title ?? r.action), ["claude-work", "codex-1", "connect", "fix login", "terminal", "resume"]);
  assert.equal(rows[list.picked].profile.id, "codex-1");
  assert.deepEqual(sessionsAt(undefined, "/a"), []);
  assert.equal(choices("profiles", list, "", { folder: "/a", branch: "feat/x-y", sessions }).some((r) => r.session), false);
});

test("git gives each local branch its remote, a gone upstream and the commits not pushed", () => {
  const refs = [
    "refs/heads/feat/x\t\trefs/remotes/team/fork/feat/x\t[ahead 3, behind 1]",
    "refs/heads/gone\t\trefs/remotes/origin/gone\t[gone]",
    "refs/heads/solo\t\t\t", "refs/heads/stacked\t\trefs/heads/main\t[ahead 1]",
    "refs/remotes/origin/main\t\t\t",
  ].join("\n");
  const { upstreams } = branchList([], refs, "origin\nteam\nteam/fork\n", `${src}kit/aspen`);
  assert.deepEqual([...upstreams], [
    ["feat/x", { remote: "team/fork", head: "feat/x", gone: false, ahead: 3 }],
    ["gone", { remote: "origin", head: "gone", gone: true, ahead: 0 }],
  ]);
});

test("wt list gives each branch, or detached worktree, its merged and changes facts", () => {
  const json = JSON.stringify({ items: [
    { branch: "main", worktree: { path: "/a", main: true, changes: { staged: false, modified: false } }, display: { state: "is_main" } },
    { branch: "feat/x", worktree: { path: "/a/x", changes: { staged: false, untracked: true } }, display: { state: "ahead" } },
    { branch: "done", worktree: null, display: { state: "integrated" } },
    { branch: "fresh", display: { state: "empty" } },
    { branch: null, worktree: { path: "/a/d", detached: true, changes: null } },
    { branch: "theirs", remote: "origin", display: { state: "integrated" } },
  ] });
  assert.deepEqual([...worktreeFacts(json)], [
    ["main", { merged: false, changes: false }],
    ["feat/x", { merged: false, changes: true }],
    ["done", { merged: true, changes: false }],
    ["fresh", { merged: true, changes: false }],
    ["/a/d", { merged: false, changes: false }],
  ]);
  assert.throws(() => worktreeFacts("not json"));
});

test("gh keeps one pull request per branch: an open one, else the newest, with where each merged or closed one ended", () => {
  const prs = pullRequests(JSON.stringify([
    { number: 9, state: "CLOSED", headRefName: "feat/x", headRefOid: "c9", isCrossRepository: false, isDraft: false, url: "u9" },
    { number: 4, state: "OPEN", headRefName: "feat/x", headRefOid: "c4", isCrossRepository: false, isDraft: true, url: "u4" },
    { number: 7, state: "MERGED", headRefName: "fix/y", headRefOid: "c7", isCrossRepository: false, isDraft: false, url: "u7" },
    { number: 8, state: "CLOSED", headRefName: "fix/y", headRefOid: "c8", isCrossRepository: false, isDraft: false, url: "u8" },
    { number: 3, state: "OPEN" },
  ]));
  assert.deepEqual([...prs], [
    ["feat/x", { number: 4, state: "OPEN", draft: true, url: "u4", endedAt: ["c9"] }],
    ["fix/y", { number: 8, state: "CLOSED", draft: false, url: "u8", endedAt: ["c7", "c8"] }],
  ]);
});

test("each branch row shows one state hint, by priority", () => {
  const checkout = (branch, more = {}) => ({ checkout: { path: `/a/${branch}`, branch, primary: false, ...more } });
  const facts = {
    upstreams: new Map([
      ["merged", { remote: "origin", gone: true, ahead: 2 }], ["gone", { remote: "origin", gone: true, ahead: 0 }],
      ["dirty", { remote: "origin", gone: false, ahead: 1 }], ["ahead", { remote: "origin", gone: false, ahead: 4 }],
      ["open", { remote: "origin", gone: false, ahead: 0 }], ["closed", { remote: "origin", gone: false, ahead: 0 }],
      ["synced", { remote: "fork", gone: false, ahead: 0 }],
    ]),
    wt: new Map([["merged", { merged: true, changes: true }], ["dirty", { merged: false, changes: true }], ["/a/head", { merged: false, changes: true }]]),
    prs: new Map([["viaPr", { number: 5, state: "MERGED" }], ["open", { number: 12, state: "OPEN" }], ["closed", { number: 2, state: "CLOSED" }], ["fix/r", { number: 6, state: "OPEN" }]]),
  };
  const hint = (row) => stateHint(row, facts);
  assert.deepEqual(hint(checkout("main", { primary: true })), { text: "primary", tone: "dim" });
  assert.deepEqual(hint(checkout("merged")), { text: "merged", tone: "done" });
  assert.deepEqual(hint({ branch: { branch: "viaPr", existing: true } }), { text: "merged", tone: "done" });
  assert.deepEqual(hint(checkout("gone")), { text: "upstream gone", tone: "muted" });
  assert.deepEqual(hint(checkout("dirty")), { text: "changes", tone: "working" });
  assert.deepEqual(hint(checkout("ahead")), { text: "4 unpushed", tone: "working" });
  assert.deepEqual(hint({ branch: { branch: "solo", existing: true } }), { text: "local only", tone: "muted" });
  assert.deepEqual(hint(checkout("open")), { text: "PR #12", tone: "muted" });
  assert.deepEqual(hint(checkout("closed")), { text: "PR closed", tone: "muted" });
  assert.deepEqual(hint(checkout("synced")), { text: "fork", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/r", base: "origin/fix/r", remote: "origin" } }), { text: "PR #6", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/r", base: "fork/fix/r", remote: "fork" } }), { text: "fork", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/s", base: "origin/fix/s", remote: "origin" } }), { text: "origin", tone: "muted" });
  assert.deepEqual(hint({ checkout: { path: "/a/head", branch: null, primary: false } }), { text: "changes", tone: "working" });
  assert.deepEqual(stateHint({ checkout: { path: "/a/d", branch: null, primary: false } }, {}), { text: "detached", tone: "muted" });
  // Before wt, gh and git's upstreams load, a row shows only what it knows.
  assert.equal(stateHint(checkout("solo"), {}), null);
});

test("agy's second quota belongs to the selected profile", () => {
  const list = profiles([
    "codex-default\tCodex\tcodex\t\t\t\t",
    "agy-1\tagy · Gemini\tagy\t5\t20\t3d\t1",
    "\tClaude/GPT\t\t70\t90\t4h\t",
  ].join("\n"));
  assert.equal(list.picked, 1);
  assert.deepEqual(list.rows, [
    { id: "codex-default", label: "Codex · default", tool: "codex", fiveHour: null, week: null, resets: null, pools: [] },
    { id: "agy-1", label: "Antigravity · 1 · Gemini", tool: "agy", fiveHour: 5, week: 20, resets: "3d", pools: [
      { label: "Claude/GPT", tool: "", fiveHour: 70, week: 90, resets: "4h" },
    ] },
  ]);
});

test("continue offers only other Claude profiles and keeps the suggested one when possible", () => {
  const list = profiles([
    "claude-1\tClaude\tclaude\t\t\t\t",
    "codex-default\tCodex\tcodex\t\t\t\t",
    "claude-default\tClaude\tclaude\t5\t20\t3d\t1",
    "claude-2\tClaude\tclaude\t\t\t\t",
  ].join("\n"));
  const [work, , def, second] = list.rows;
  const other = otherClaudeProfiles(list, "claude-2");
  assert.equal(other.picked, 1);
  assert.deepEqual(choices("continue", other), [{ profile: work }, { profile: def }, connect]);
  assert.deepEqual(otherClaudeProfiles(list, "claude-default"), { rows: [work, second], picked: 0 });
  const only = otherClaudeProfiles(profiles("claude-1\tClaude\tclaude\t\t\t\t1\n"), "claude-1");
  assert.deepEqual(only, { rows: [], picked: 0 });
  assert.deepEqual(choices("continue", only), [connect]);
});

test("a new session from another one starts with its own account, and the list says which accounts can fork it", () => {
  const list = profiles(["codex-default", "claude-1", "agy-default", "claude-default", "codex-2"]
    .map((id, i) => `${id}\tx\t${id.split("-")[0]}\t\t\t\t${i === 0 ? 1 : ""}`).join("\n"));
  const ids = ({ rows }) => rows.map((r) => r.id);
  const claude = forkProfiles(list, "claude-default"), codex = forkProfiles(list, "codex-2");
  assert.deepEqual([ids(claude), claude.exact, claude.picked], [["claude-default", "claude-1", "codex-default", "agy-default", "codex-2"], 2, 0]);
  assert.deepEqual([ids(codex), codex.exact], [["codex-2", "codex-default", "claude-1", "agy-default", "claude-default"], 1]);
  const headers = (step, list) => choices(step, list).map((r) => r.header ?? "");
  assert.deepEqual(headers("fork", claude), ["Same account", "Other account, same history", "Other tool, reads the history (uses quota)", "", "", ""]);
  assert.deepEqual(headers("fork", codex), ["Same account", "Other account or tool, reads the history (uses quota)", "", "", "", ""]);
  assert.deepEqual(headers("summary", codex), ["", "", "", "", "", ""]);
  assert.deepEqual(choices("fork", codex).at(-1), connect);
  for (const step of ["fork", "summary", "combine"]) {
    assert.equal(enters({ at: 0, count: 2, held: true, step }), false, "the held Enter of a menu starts nothing");
    assert.equal(enters({ at: 0, count: 2, step }), true);
  }
  // Each account can read several sessions, so the usual one stays first.
  assert.deepEqual(choices("combine", list), [...list.rows.map((profile) => ({ profile })), connect]);
  const gone = forkProfiles(list, "claude-9");
  assert.deepEqual(gone, { rows: [], picked: 0, exact: 0 });
  for (const step of ["fork", "summary"]) for (const none of [gone, null]) assert.deepEqual(choices(step, none), [connect]);
});

test("a stale profile list cannot offer another provider as a Claude destination", () => {
  const list = profiles([
    "claude\tClaude\tclaude",
    "claude-\tClaude\tclaude",
    "codex-1\tCodex\tclaude\t\t\t\t1",
    "claude-default\tClaude\tclaude",
    "claude-1\tClaude\tclaude",
    "claude-1\tClaude\tclaude",
  ].join("\n"));
  const other = otherClaudeProfiles(list, "claude-default");
  assert.deepEqual(other.rows.map((row) => row.id), ["claude-1"]);
});

test("discarded accounts do not give their extra quota to the previous row", () => {
  const list = profiles([
    "agy-1\tGemini\tagy",
    "claude-default\tClaude\tclaude",
    "agy-1\tGemini\tagy",
    "\tClaude/GPT\tagy\t70\t90\t4h",
  ].join("\n"));
  assert.deepEqual(list.rows.map((row) => row.pools), [[], []]);
});

test("repo search matches terms across owner and label and preserves the pinned order", () => {
  const rows = repos("demo/aspen\taspen\t/tmp/a\t1\nacme/api\tBackend\t/tmp/b\t0");
  const aspen = { key: "demo/aspen", label: "aspen", path: "/tmp/a", pinned: true };
  const api = { key: "acme/api", label: "Backend", path: "/tmp/b", pinned: false };
  assert.deepEqual(choices("repos", rows, "ACME bnd"), [{ repo: api }, { action: "empty" }]);
  assert.deepEqual(choices("repos", rows, "sa"), [{ action: "empty" }]);
  assert.deepEqual(choices("repos", rows, ""), [{ repo: aspen }, { repo: api }, connect, { action: "empty" }]);
});

test("pin changes follow all keys from workbench, skip missing repos and keep unpinned order", () => {
  const rows = repos("demo/api\tapi\t/a\t1\nacme/api\tapi\t/b\t0\nacme/site\tsite\t/c\t0");
  const pinned = withPins(rows, "acme/site\nother/site\ndemo/api\n");
  assert.deepEqual(pinned, [{ ...rows[2], pinned: true }, rows[0], rows[1]]);
  assert.deepEqual(withPins(rows, "acme/api\n"), [{ ...rows[1], pinned: true }, { ...rows[0], pinned: false }, rows[2]]);
  assert.deepEqual(withPins(rows, ""), [{ ...rows[0], pinned: false }, rows[1], rows[2]]);
});

test("a folder replaces the repo rows and Empty space even before discovery finishes", () => {
  const rows = repos("acme/api\tBackend\t/tmp/b\t0");
  for (const folder of ["~", "~/.", "~/projects", "/", "/api", "/tmp/a $(echo hi) "]) {
    assert.deepEqual(choices("repos", null, folder), [{ folder }]);
    assert.deepEqual(choices("repos", rows, folder), [{ folder }]);
  }
  assert.deepEqual(choices("repos", rows, "ac/ap"), [{ repo: rows[0] }, { action: "empty" }]);
  assert.equal(expandHome("~", "/home/me"), "/home/me");
  assert.equal(expandHome("~/", "/home/me"), "/home/me");
  assert.equal(expandHome("~/.", "/home/me"), "/home/me");
  assert.equal(expandHome("~/a $(echo hi) ", "/home/me"), "/home/me/a $(echo hi) ");
  assert.equal(expandHome("/tmp/a b", "/home/me"), "/tmp/a b");
});

test("only existing folders offer Terminal and Resume a session", () => {
  const profile = { id: "codex-2" };
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { folder: "/tmp/a" }), [{ profile }, connect, { action: "terminal" }, { action: "resume" }]);
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { branch: "fix/bug-one" }), [{ profile }, connect]);
});

test("wt uses the managed project path and keeps templates and quotes out of the shell", () => {
  const bin = "/home/me's {{ branch }}/Private Workbench/bin/workbench";
  assert.deepEqual(newWorktreeArgs({ branch: "feat/token-refresh" }, "grok-1", `${src}demo/aspen`, bin), [
    "env", "HERDR_WORKBENCH_ACCOUNT=grok-1", `HERDR_WORKBENCH_BIN=${bin}`, "wt", "switch", "-c", "feat/token-refresh",
    "--path", `${src}demo/aspen/feat-token-refresh`, "--no-cd", "-x", "zsh", "--", "-fc",
    'set -- "$HERDR_WORKBENCH_BIN" "$HERDR_WORKBENCH_ACCOUNT"; unset HERDR_WORKBENCH_BIN HERDR_WORKBENCH_ACCOUNT; "$1" --here --start "$2"; exec zsh -i',
  ]);
});

test("wt creates a local branch from the chosen remote and keeps both names out of the shell", () => {
  const args = newWorktreeArgs({ branch: "fix/a;$x", base: "fork/fix/a;$x" }, "claude-1", `${src}demo/aspen`, command);
  assert.deepEqual(args.slice(3, 14), [
    "wt", "switch", "-c", "fix/a;$x", "--base", "fork/fix/a;$x", "--path", `${src}demo/aspen/fix-a;$x`, "--no-cd", "-x", "zsh",
  ]);
  assert.doesNotMatch(args.at(-1), /\$x/);
});

test("a local branch whose worktree folder is gone says so, after merged and before upstream gone and local only", () => {
  const branch = (name, gone) => ({ branch: { branch: name, existing: true, gone } });
  const upstreams = new Map([["gone-up", { remote: "origin", gone: true, ahead: 0 }]]);
  const wt = new Map([["solo", { merged: false, changes: false }], ["done", { merged: false, changes: false }], ["gone-up", { merged: false, changes: false }]]);
  assert.deepEqual(stateHint(branch("solo", { merged: false }), { upstreams, wt }), { text: "folder gone", tone: "muted" });
  assert.deepEqual(stateHint(branch("gone-up", { merged: false }), { upstreams, wt }), { text: "folder gone", tone: "muted" });
  assert.deepEqual(stateHint(branch("done", { merged: true }), { upstreams, wt }), { text: "merged", tone: "done" });
});

test("the footer names only the keys that do something with the row", () => {
  const hints = (step, row, more = {}) => keyHints({ step, row, esc: "back", ...more });
  const repo = { key: "kit/a", pinned: true }, profile = { id: "claude-1", project: false };
  assert.deepEqual(hints("repos", { repo }, { esc: "close" }), ["↵ open", "⌃S unpin", "Esc close"]);
  assert.deepEqual(hints("repos", { repo: { ...repo, pinned: false } }, { esc: "clear" }), ["↵ open", "⌃S pin", "Esc clear"]);
  assert.deepEqual(hints("repos", undefined), ["Esc back"], "none with no row, as while the list loads");
  assert.deepEqual(hints("checkouts", { branch: { branch: "topic" } }), ["↵ open", "⌘K actions", "Esc back"]);
  assert.deepEqual(hints("checkouts", { checkout: { primary: true } }), ["↵ open", "Esc back"], "the primary checkout has no actions");
  assert.deepEqual(hints("profiles", { profile }), ["↵ start", "⌃S use for this project", "Esc back"]);
  assert.deepEqual(hints("profiles", { profile: { ...profile, project: true } }), ["↵ start", "⌃S stop for this project", "Esc back"]);
  assert.deepEqual(hints("fork", { profile }), ["↵ fork", "Esc back"], "only the accounts of a folder have a project");
  assert.deepEqual(hints("actions", { act: "remove", off: "checking" }), ["Esc back"]);
  assert.deepEqual(hints("cleanup", { prune: {}, checked: true }, { runs: true }), ["↵ uncheck", "⌘↵ remove", "Esc back"]);
  assert.deepEqual(hints("cleanup", { act: "cleanup" }, { runs: true }), ["↵ remove", "Esc back"]);
  assert.deepEqual(hints("repos", { action: "retry" }), ["↵ try again", "Esc back"]);
});

test("the arrows go around the ends and come in from no row, and Enter waits for the list", () => {
  assert.deepEqual([moved(2, 3, "down"), moved(0, 3, "up"), moved(-1, 3, "down"), moved(-1, 3, "up")], [0, 2, 0, 2]);
  assert.equal(enters({ at: 0, count: 2, loading: true }), false);
  assert.equal(enters({ at: -1, count: 2 }), false);
  assert.equal(enters({ at: 0, count: 2 }), true);
});
