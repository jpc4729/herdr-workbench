#!/usr/bin/env node
// The popup at the repos, the actions and the cleanup: its rows, keys, reads and what each choice starts.
import assert from "node:assert/strict";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { scratch } from "../../support/scratch.mjs";
import { app, command, names, open, popupTest } from "./support/host.mjs";
import { repoTest, turn } from "./support/repo.mjs";

const REPOS = "kit/aspen\tAspen\t/org/aspen/main\t1\nacme/api\tBackend\t/org/api/main\t0\n";
const MERGED = '{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}';
const started = (more) => ["space.new", { folder: "/w", machine: "", argv: [command, "--here", ...more] }];

await repoTest("the repos say that they load, that none matches, and why a folder cannot open", async ({ cx, launch, replies }) => {
  const list = Promise.withResolvers();
  launch.repos = list.promise;
  const ui = open({}, cx);
  assert.match(ui.text(), /Start in a repo or folder.*Loading the repos….*Esc close/);
  assert.equal(ui.row(), undefined, "no row has the highlight while Enter waits for the list");
  ui.key("enter");
  assert.deepEqual([ui.view.step, app.runs], ["repos", []], "Enter does not take a row that was there before the list");
  list.resolve(REPOS);
  await ui.settle();
  assert.match(ui.row(), /^Aspen, kit, pinned/);
  assert.deepEqual(names(ui), ["Aspen", "Backend", "Connect account…", "New empty space"]);
  ui.type("zebra");
  assert.match(ui.text(), /Nothing here has “zebra”\..*New empty space.*Esc clear/);
  ui.key("enter");
  assert.deepEqual([ui.row(), app.runs], [undefined, []], "Enter opens no empty space by surprise");
  ui.key("escape");
  assert.deepEqual([ui.view.query, app.closed], ["", []], "the first Esc clears the text");
  assert.match(ui.text(), /Esc close/);
  replies.folder = 1;
  ui.type("~/nowhere");
  assert.match(ui.row(), /^~\/nowhere, Open folder/);
  ui.key("enter");
  await ui.settle();
  assert.match(ui.text(), /Cannot open this folder Enter an existing folder that you can access\./);
  replies.folder = 0;
  ui.key("enter");
  await ui.settle();
  assert.deepEqual([ui.view.step, ui.view.target.folder], ["profiles", "/home/me/nowhere"]);
  ui.key("escape");
  assert.equal(ui.view.step, "repos");
  launch.repos = "";
  const none = open({}, cx);
  await none.settle();
  assert.match(none.text(), /No repos yet Type a folder path to open it\./);
});

await repoTest("a list that cannot load says why and loads again from its first row", async ({ cx, launch, at, replies, calls }) => {
  launch.repos = { code: 1, stdout: "", stderr: "workbench: no projects folder\n" };
  const ui = open({}, cx);
  await ui.settle();
  assert.match(ui.text(), /Cannot load the repos .*[Nn]o projects folder\..*↵ try again/);
  assert.match(ui.row(), /^Try again/);
  launch.repos = REPOS;
  ui.key("enter");
  assert.match(ui.text(), /Loading the repos…/);
  await ui.settle();
  assert.match(ui.row(), /^Aspen/);
  assert.equal(ui.rows().includes("Try again"), false);
  replies.worktree = { code: 128, stdout: "", stderr: "fatal: not a git repository\n" };
  const branches = at("org/broken");
  await branches.settle();
  assert.match(branches.text(), /Cannot load the branches .*[Nn]ot a git repository/);
  delete replies.worktree;
  calls.length = 0;
  branches.choose("Try again");
  await branches.settle();
  assert.deepEqual(names(branches).slice(0, 2), ["main", "feat/x"]);
});

await repoTest("⌃S and the pin of a row pin a repo once, and the cursor stays on it", async ({ cx, launch, launched }) => {
  launch.repos = REPOS;
  const ui = open({}, cx);
  await ui.settle();
  ui.key("down");
  assert.match(ui.text(), /↵ open ⌃S pin/);
  launch.write = "kit/aspen\nacme/api\n";
  launched.length = 0;
  ui.key("ctrl-s", true);
  ui.key("ctrl-s");
  ui.key("ctrl-s");
  await ui.settle();
  assert.deepEqual(launched.map(([args]) => args), ["--pin acme/api"], "one write at a time, and none for a held key");
  assert.match(ui.row(), /^Backend, acme, pinned/);
  assert.equal(app.shared["workbench-start.pinsChanged"], 1, "Spaces reads its pins again");
  const pin = ui.get("pin-acme/api");
  assert.match(pin.$accessibility_label, /^Unpin/);
  assert.equal(pin.$tab_stop, false, "Tab does not stop at each row");
  // A pin that cannot be written changes nothing and says so.
  launch.write = { code: 1, stdout: "", stderr: "workbench: the disk is full\n" };
  pin.$on_click({}, cx);
  await ui.settle();
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Cannot unpin acme/api", "the disk is full"]);
  assert.match(ui.row(), /^Backend, acme, pinned/);
});

await repoTest("each step that a menu opens shares its worktrees and Worktrunk's read in the primary checkout", async ({ at, cx, count, calls }) => {
  const list = at("org/list"), cleanup = at("org/cleanup", "cleanup"), actions = at("org/actions", "actions");
  await cx.settle();
  assert.deepEqual(count("worktree", "wt", "prs", "head"), [3, 3, 2, 1]);
  assert.ok(calls.filter(({ op }) => ["wt", "prs", "head", "prune"].includes(op)).every(({ path }) => path.endsWith("/main")));
  assert.equal(names(list).at(-1), "Clean up 1 merged…");
  assert.deepEqual(cleanup.rows(), ["feat/x, changes, skipped"]);
  assert.match(actions.text(), /merged into main/);
});

await repoTest("closing the owner of a stalled read cannot leave the next popup checking forever", async ({ at, count, replies, advance }) => {
  replies.wt = new Promise(() => {});
  const first = at("org/stalled");
  await turn();
  first.key("escape");
  const next = at("org/stalled", "actions");
  await turn();
  assert.match(next.rows()[1], /^Remove and delete branch, checking, unavailable/);
  assert.deepEqual(count("wt"), [1]);
  advance(60_000);
  await turn();
  assert.match(next.rows()[1], /^Remove and delete unmerged branch…/, "it asks first when Worktrunk gave no answer");
  delete replies.wt;
  const retry = at("org/stalled", "actions");
  await turn();
  assert.equal(names(retry)[1], "Remove and delete branch");
  assert.deepEqual(count("wt"), [2]);
});

await repoTest("Esc goes back to the Clean up row while the cleanup still loads", async ({ at, replies }) => {
  const ui = at("org/escape");
  await ui.settle();
  const worktree = Promise.withResolvers();
  replies.worktree = worktree.promise;
  ui.choose("Clean up 1 merged…");
  await turn();
  assert.match(ui.text(), /Loading the merged branches….*Esc back/);
  ui.key("escape");
  assert.match(ui.row(), /^Clean up 1 merged…/);
  worktree.resolve("worktree /org/escape/main\nbranch refs/heads/main\n");
  await ui.settle();
  assert.match(ui.row(), /^Clean up 1 merged…/);
});

await repoTest("the cleanup shows the reviewed branches before the hints, and keeps the cursor when skipped rows arrive", async ({ at, count, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prune = JSON.stringify([{ kind: "worktree", branch: "ready", path: "/org/preview/ready" }]);
  const ui = at("org/preview", "cleanup");
  await turn();
  assert.deepEqual(count("worktree", "wt", "status", "prune"), [1, 1, 1, 1]);
  assert.deepEqual(ui.rows(), ["ready, merged, checked", "Remove 1 worktree and its branch"]);
  ui.key("down");
  wt.resolve(MERGED);
  await ui.settle();
  assert.deepEqual(ui.rows(), ["ready, merged, checked", "feat/x, changes, skipped", "Remove 1 worktree and its branch"]);
  assert.match(ui.row(), /^Remove 1 worktree/);
});

await repoTest("late hints keep the branch of the cleanup that the pointer unchecked", async ({ at, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prune = JSON.stringify([{ branch: "one" }, { branch: "two" }]);
  const ui = at("org/click", "cleanup");
  await turn();
  ui.choose("two");
  assert.match(ui.row(), /^two, merged, not checked/);
  wt.resolve('{"items":[]}');
  await ui.settle();
  assert.match(ui.row(), /^two, merged, not checked/);
  assert.match(ui.rows()[0], /^one, merged, checked/);
});

await repoTest("Space checks a branch of the cleanup, and ⌘↵ sends the checked ones from any row, once", async ({ at, replies }) => {
  replies.wt = '{"items":[]}';
  replies.prune = JSON.stringify([{ branch: "feat/x" }, { branch: "two" }]);
  replies["for-each-ref"] = "refs/heads/feat/x\t\t\t\tabc123\nrefs/heads/two\t\t\t\tdef456\n";
  const ui = at("org/send", "cleanup", { engine: "c1" });
  await ui.settle();
  assert.match(ui.text(), /Removes each worktree and deletes its merged branch\..*↵ uncheck ⌘↵ remove/);
  ui.key("space");
  ui.key("space", true);
  assert.match(ui.row(), /^feat\/x, merged, not checked/);
  ui.key("cmd-enter", true);
  assert.deepEqual(app.runs, [], "a held key removes nothing");
  ui.key("cmd-enter");
  ui.key("cmd-enter");
  assert.deepEqual(app.runs, [["workbench-spaces.worktree-c1"]]);
  assert.deepEqual(app.shared["workbench-spaces.worktree-c1"].branches.map((c) => c.branch), ["two"]);
  // With no sidebar that could run it, nothing is sent and the popup says so.
  const alone = at("org/send", "cleanup");
  await alone.settle();
  app.runs.length = 0;
  alone.key("cmd-enter");
  assert.deepEqual(app.runs, []);
  assert.match(alone.text(), /Nothing was removed Show the Spaces sidebar/);
});

await repoTest("a cleanup with nothing to remove waits for the skipped worktrees, and says when the merged ones are too new", async ({ at, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  const ui = at("org/skipped", "cleanup");
  await turn();
  assert.match(ui.text(), /Loading the merged branches…/);
  wt.resolve(MERGED);
  await ui.settle();
  assert.deepEqual(ui.rows(), ["feat/x, changes, skipped"]);
  assert.doesNotMatch(ui.text(), /Loading|No merged/);
  replies.wt = '{"items":[{"branch":"feat/x","display":{"state":"integrated"}}]}';
  const young = at("org/young", "cleanup");
  await young.settle();
  assert.match(young.text(), /1 merged branch is less than a day old/);
  replies.wt = '{"items":[]}';
  const none = at("org/none", "cleanup");
  await none.settle();
  assert.match(none.text(), /No merged worktrees or branches/);
});

await repoTest("closing one popup keeps pending and fresh hints for the next, and the local rows show before either hint", async ({ at, count, replies }) => {
  const wt = Promise.withResolvers(), prs = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prs = prs.promise;
  const first = at("org/slow");
  await turn();
  first.key("escape");
  const next = at("org/slow");
  await turn();
  assert.equal(names(next)[0], "main");
  assert.deepEqual(count("worktree", "wt", "prs"), [2, 1, 1]);
  wt.resolve(MERGED);
  await turn();
  assert.equal(names(next).at(-1), "Clean up 1 merged…");
  assert.equal(names(first).at(-1), "New worktree…", "a closed popup receives no late updates");
  prs.resolve('[{"number":8,"headRefName":"feat/x","state":"OPEN"}]');
  await next.settle();
  const again = at("org/slow");
  await again.settle();
  assert.deepEqual(count("worktree", "wt", "prs"), [3, 1, 1]);
  assert.equal(again.view.hints.prs.get("feat/x").number, 8);
});

await repoTest("expired or failed hints are read again by source, and an older answer cannot replace a newer one", async ({ cx, at, count, launch, replies, advance }) => {
  const old = Promise.withResolvers(), changed = '{"items":[{"branch":"feat/x","worktree":{"changes":{"modified":true}}}]}';
  launch.repos = "org/retry\tRetry\t/org/retry/main\t0\n";
  replies.wt = old.promise;
  const ui = open({}, cx);
  await ui.settle();
  ui.key("enter");
  await turn();
  ui.key("escape");
  advance(120_000);
  replies.wt = "invalid json";
  ui.key("enter");
  await turn();
  assert.deepEqual(count("wt", "prs"), [2, 2]);
  assert.equal(names(ui).at(-1), "New worktree…");
  ui.key("escape");
  delete replies.wt;
  ui.key("enter");
  await turn();
  old.resolve(changed);
  await ui.settle();
  assert.equal(names(ui).at(-1), "Clean up 1 merged…");
  const again = at("org/retry");
  await again.settle();
  assert.equal(names(again).at(-1), "Clean up 1 merged…");
  assert.deepEqual(count("wt", "prs"), [3, 2]);
});

await repoTest("fresh hints never take the place of a cleanup's preview, a status or the check of one branch's PR", async ({ at, count, replies }) => {
  const ui = at("org/operations");
  await ui.settle();
  ui.key("down");
  ui.key("cmd-k");
  await ui.settle();
  assert.match(ui.text(), /no PR/);
  ui.key("escape");
  replies.status = "?? new\n";
  replies.head = '[{"number":21,"headRefName":"feat/x","state":"OPEN","isCrossRepository":false}]';
  ui.key("cmd-k");
  await ui.settle();
  assert.match(ui.text(), /aspen|operations › feat\/x.*1 changed file.*PR #21 open/);
  for (let i = 0; i < 2; i++) {
    ui.key("escape");
    ui.choose("Clean up 1 merged…");
    await ui.settle();
  }
  assert.deepEqual(count("worktree", "status", "head", "wt", "prs"), [5, 2, 2, 1, 1]);
});

await repoTest("the actions of a pull request name the reviewed repository, and each runs once", async ({ at, replies, calls }) => {
  const browsed = () => calls.filter((c) => c.op === "browse").map((c) => c.args);
  replies["for-each-ref"] = "refs/heads/feat/x\t\trefs/remotes/origin/feat/x\t\tabc123\nrefs/remotes/origin/feat/x\t\t\t\tabc123\n";
  const none = at("org/pr", "actions");
  await none.settle();
  none.choose("Create PR");
  none.choose("Create PR");
  await none.settle();
  assert.deepEqual(browsed(), [["pr", "create", "--web", "--head", "feat/x", "--repo", "github.com/kit/aspen"]]);
  replies.head = '[{"number":12,"headRefName":"feat/x","state":"OPEN","isCrossRepository":false}]';
  replies.browse = { code: 1, stdout: "", stderr: "no browser\n" };
  const ui = at("org/pr", "actions");
  await ui.settle();
  ui.choose("Open PR #12 in browser");
  await ui.settle();
  assert.deepEqual(browsed()[1], ["pr", "view", "12", "--web", "--repo", "github.com/kit/aspen"]);
  assert.equal(app.notices.at(-1).title, "Cannot open PR #12");
});

await repoTest("a removal that loses work asks first, starts on going back, and sends what the question said", async ({ at, replies }) => {
  replies.status = " M a.js\n";
  const ui = at("org/loss", "actions", { engine: "c1" });
  await ui.settle();
  ui.choose("Remove worktree, keep branch…");
  assert.match(ui.text(), /Discard 1 changed file\?.*Worktrunk saves them.*M a\.js.*↵ choose Esc back/);
  assert.equal(ui.row(), "Back, keep everything");
  ui.key("enter");
  assert.deepEqual([ui.view.step, app.runs], ["actions", []]);
  ui.choose("Remove worktree, keep branch…");
  ui.key("down");
  ui.key("enter", true);
  assert.deepEqual(app.runs, [], "a held Enter confirms nothing");
  ui.key("enter");
  assert.deepEqual(app.runs, [["workbench-spaces.worktree-c1"]]);
  assert.deepEqual(app.shared["workbench-spaces.worktree-c1"].accept, { changes: true, unmerged: false, submodules: false });
});

await repoTest("the actions count a session in a folder inside the worktree, which the remove closes", async ({ at }) => {
  const nested = { path: "/org/nested/linked/web", title: "fix login", status: "idle", pane: "p1", space: "s1" };
  const ui = at("org/nested", "actions", { sessions: [nested] });
  await ui.settle();
  assert.match(ui.text(), /Sessions here: fix login \(idle\)/);
  assert.ok(ui.rows().includes("Remove worktree, keep branch, closes 1 space"), ui.rows().join(" | "));
  ui.choose("Go to “fix login”");
  assert.deepEqual([app.runs, app.closed], [[["pane.focus", { pane: "p1" }]], ["o1"]]);
});

await repoTest("a second Enter or click before the popup closes starts or opens nothing more", async ({ cx, accounts }) => {
  /** Chooses the row twice, and gives what ran. */
  const twice = async (props, name, act = (ui) => ui.choose(name)) => {
    Object.assign(app, { runs: [], overlays: [], closed: [] });
    const ui = props.folder ? accounts(props) : open(props, cx);
    await ui.settle();
    if (name === null) ui.choose("Connect account…");
    act(ui);
    act(ui);
    await ui.settle();
    return app.runs;
  };
  const w = { folder: "/w" }, team = "Claude Code · team";
  assert.deepEqual(await twice(w, "New terminal"), [["space.new", { folder: "/w", machine: "" }]]);
  assert.deepEqual(await twice(w, "Resume a session…"), []);
  assert.deepEqual(app.overlays.map((o) => o.props), [{ step: "search", recent: true, query: "repo:/w/ ", agents: [{}] }]);
  assert.deepEqual(await twice(w, team), [], "a stale choice cannot start a missing script");
  assert.equal(app.notices.at(-1).title, "Cannot start Claude");
  assert.deepEqual(await twice({ ...w, step: "continue", session: { target: "/saved", title: "Fix", profile: "claude-low" } }, team), [started(["--session", "/saved", "--account", "claude-team"])]);
  for (const step of ["fork", "summary"]) {
    const props = { ...w, step, session: { id: "abc", title: "Fix", profile: "codex-team" } };
    assert.deepEqual(await twice(props, team), [started([`--${step}`, "abc", "--from", "codex-team", "--account", "claude-team"])]);
  }
  const from = [{ id: "a1", profile: "claude-low", folder: "/w" }, { id: "b2", profile: "codex-team", folder: "/x" }];
  assert.deepEqual(await twice({ ...w, step: "combine", session: { title: "2 sessions", from } }, team),
    [started(["--combine", "--account", "claude-team", "a1", "claude-low", "/w", "b2", "codex-team", "/x"])]);
  assert.deepEqual(await twice({}, "New empty space"), [["space.new"]]);
  assert.deepEqual(await twice({}, null, (ui) => ui.choose("Codex")), []);
  const [connect] = app.overlays;
  assert.deepEqual([app.overlays.length, app.closed.length, connect.mod, connect.props], [1, 1, "workbench-accounts", { connect: "codex" }], "Accounts opens at the login of the tool");
});

await popupTest("Esc closes the providers back to the list that loaded under them", async () => {
  const list = Promise.withResolvers();
  app.exec = async () => ({ code: 0, stdout: await list.promise, stderr: "" });
  const ui = open();
  ui.choose("Connect account…");
  assert.deepEqual([ui.view.title(), names(ui)], ["Connect an account", ["Claude Code", "Codex", "Antigravity", "Grok"]]);
  assert.match(ui.rows()[2], /May share the keyring/);
  list.resolve(REPOS);
  await ui.settle();
  ui.key("escape");
  assert.match(ui.row(), /^Connect account…/);
  assert.equal(names(ui)[0], "Aspen");
});

/** Normal Herdr with the Accounts mod in a disposable home. */
function accountsHome(name) {
  const home = scratch + "/" + name, root = home + "/.local/share/herdr-workbench";
  app.appHome = home + "/.config/herdr-app";
  const mod = app.appHome + "/mods/workbench-accounts/scripts", script = mod + "/session.py";
  mkdirSync(root + "/bin", { recursive: true });
  mkdirSync(mod, { recursive: true });
  writeFileSync(script, "");
  return { root, script, foreground: mod + "/foreground.zsh", bin: root + "/bin" };
}

await repoTest("without the launcher a branch cannot start a worktree before its account fails", async ({ at }) => {
  accountsHome("standalone");
  const execute = app.exec;
  app.exec = async (name, args, options) => {
    if (name === "python3" && args.at(-1) === "profiles") return { code: 0, stdout: "claude-team\tClaude Code\tclaude\t\t\t\t0\n", stderr: "" };
    if (name.endsWith("/bin/workbench")) throw Error("The launcher is unavailable.");
    return execute(name, args, options);
  };
  const ui = at("org/api", "branch");
  ui.type("feat/new");
  ui.key("enter");
  await ui.settle();
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(ui.text(), /launcher/);
});

for (const failure of ["disappears", "fails"]) await repoTest("a worktree cannot start if the launcher " + failure + " after the list loads", async ({ at }) => {
  const { bin } = accountsHome(failure), execute = app.exec;
  writeFileSync(bin + "/workbench", "");
  app.exec = (name, args, options) => execute(name.endsWith("/bin/workbench") ? command : name, args, options);
  const ui = at("org/api", "branch");
  ui.type("feat/new");
  ui.key("enter");
  await ui.settle();
  assert.ok(ui.rows().length);
  if (failure === "disappears") renameSync(bin + "/workbench", bin + "/gone");
  else app.exec = async () => ({ code: 1, stdout: "", stderr: "launcher failed" });
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(app.notices[0].body, /launcher/);
});

await repoTest("Start lists and opens a ready Claude account without the launcher", async ({ accounts }) => {
  const { root, script, foreground } = accountsHome("ready");
  writeFileSync(foreground, "");
  app.exec = async (name, args) => {
    assert.deepEqual([name, ...args], ["python3", "-ISB", script, "profiles"]);
    return { code: 0, stdout: "claude-team\tClaude Code\tclaude\t\t\t\t0\n", stderr: "" };
  };
  const ui = accounts();
  await ui.settle();
  ui.choose("Claude Code · team");
  ui.choose("Claude Code · team");
  await ui.settle();
  assert.deepEqual(app.runs, [["space.new", { folder: "/w", machine: "", argv: ["/bin/zsh", "-dfim", foreground, "python3", "start", "claude-team"] }]]);

  symlinkSync(root + "/missing", root + "/project-accounts.json");
  const invalid = accounts();
  await invalid.settle();
  invalid.key("enter");
  await invalid.settle();
  assert.equal(app.runs.length, 1, "a broken preference must require an explicit account");
  assert.equal(invalid.get("rs-project-problem").$role, "alert");
});

await repoTest("an installed launcher still owns recovery for direct Claude starts", async ({ accounts }) => {
  const { bin, script, foreground } = accountsHome("launcher"), execute = app.exec;
  writeFileSync(bin + "/workbench", "");
  writeFileSync(foreground, "");
  app.exec = (name, args, options) => execute(name === bin + "/workbench" ? command : name, args, options);
  const ui = accounts();
  await ui.settle();
  ui.choose("Claude Code · team");
  await ui.settle();
  assert.deepEqual(app.runs, [["space.new", { folder: "/w", machine: "", argv: ["python3", "-ISB", script, "start", "claude-team"] }]]);
});

await repoTest("a case variant of a project mapping still requires explicit selection", async ({ accounts }) => {
  const { root } = accountsHome("case");
  writeFileSync(root + "/Project-accounts.json", "{}");
  app.exec = async () => ({ code: 0, stdout: "claude-default\tClaude Code\tclaude\t\t\t\t1\n", stderr: "" });
  const ui = accounts();
  await ui.settle();
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.equal(ui.get("rs-project-problem").$role, "alert");
});

await repoTest("a listed account with invalid launch options cannot start a worktree", async ({ at, launch }) => {
  const ui = at("org/test", "branch");
  ui.type("feat/new");
  ui.key("enter");
  await ui.settle();
  launch.write = { code: 1, stdout: "", stderr: "Invalid options" };
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(app.notices[0].body, /Invalid options/);
});

for (const check of ["check-start", "project-accounts"]) await repoTest("a launcher lost during " + check + " cannot open a worktree", async ({ at }) => {
  const { bin } = accountsHome("late-" + check), execute = app.exec;
  writeFileSync(bin + "/workbench", "");
  let checking = false;
  app.exec = async (name, args, options) => {
    const reply = await execute(name.endsWith("/bin/workbench") ? command : name, args, options);
    if (checking && args.includes(check)) renameSync(bin + "/workbench", bin + "/gone");
    return reply;
  };
  const ui = at("org/api", "branch");
  ui.type("feat/new");
  ui.key("enter");
  await ui.settle();
  checking = true;
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(app.notices[0].body, /launcher/);
});
