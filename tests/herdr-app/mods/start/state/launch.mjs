#!/usr/bin/env node
// The accounts that a session can start in: their usage, the one of the project, and what a session from another one costs.
import assert from "node:assert/strict";
import { choicesOf, ready, startable } from "../../../support/accounts.mjs";
import { find, text } from "../../../support/herdr.mjs";
import { app, session } from "../support/host.mjs";
import { ACCOUNTS, repoTest } from "../support/repo.mjs";

const LOW = "Claude Code · low", TEAM = "Claude Code · team", CODEX = "Codex · team";
const broken = { code: 1, stdout: "", stderr: "workbench: Cannot read the account of this project: project-accounts.json is not valid\n" };
const away = { tool: "claude", id: "claude-team", problem: "another person or team is signed in to it" };
/** The list that the sidebar read, which knows no project. */
const saved = choicesOf(ACCOUNTS);
/** The name of the account with the highlight. */
const at = (ui) => ui.row()?.split(",")[0];
/** Where and in which account the popup started since the last look. */
const started = () => app.runs.splice(0).map(([, { folder, argv }]) => [folder, argv.at(-1)]);

await repoTest("a menu opens the accounts for a new session from its own, with what each one costs", async ({ accounts, launch }) => {
  launch.accounts = [
    startable("claude-default", 10, 20, "3h"), startable("claude-2"),
    startable("agy-default", null, null, null, { pools: [{ label: "Other models", fiveHour: 5, week: 6, resets: null }] }), startable("codex-default"),
  ];
  const from = (step, profile) => accounts({ step, session: { id: "abc", title: "Fix it", profile } });
  const fork = from("fork", "claude-default");
  assert.equal(fork.view.steps.title(), "Fork “Fix it”");
  assert.match(fork.text(), /Loading the accounts…/);
  await fork.settle();
  const rows = fork.rows();
  assert.deepEqual(rows.map((row) => row.split(",")[0]), ["Claude Code · default", "Claude Code · 2", "Antigravity · default", "Codex · default", "Connect account…"]);
  assert.match(rows[0], /^Claude Code · default, an exact fork, 5-hour 10%, week 20%, resets 3h$/);
  assert.match(rows[1], /this account gets a copy of the history, 5-hour unknown/);
  assert.match(rows[2], /uses the quota of this account at once/);
  assert.equal(at(fork), "Claude Code · default");
  assert.match(fork.text(), /Same account 5h week resets .*Other account, same history .*Other tool, reads the history \(uses quota\) .*Other models 5% 6%/);

  const summary = from("summary", "codex-default");
  await summary.settle();
  assert.equal(summary.view.steps.title(), "New session from “Fix it”");
  assert.equal(at(summary), "Codex · default");
  const note = "Codex · default writes a summary with its quota. The new session can also read the transcript.";
  assert.ok(summary.text().includes(note));
  assert.ok(JSON.stringify(summary.draw()).split(note).length === 3, "also in the name of the list");
  assert.doesNotMatch(summary.text(), /Same account/);

  for (const step of ["fork", "summary"]) {
    const gone = from(step, "claude-9");
    await gone.settle();
    assert.deepEqual(gone.rows(), ["Connect account…"]);
    assert.match(gone.text(), /Claude Code · 9 is not connected Reconnect it in Accounts\./);
  }
});

await repoTest("the popup starts on the account of the project, also from the saved list of the sidebar", async ({ accounts, launch, launched }) => {
  for (const props of [{}, { profiles: saved }]) {
    launch.project = ready("claude-team");
    const ui = accounts(props);
    assert.equal(ui.row(), undefined, "no highlight while Enter waits for the setting");
    ui.key("enter");
    assert.deepEqual(started(), [], "nothing starts before the setting is read");
    await ui.settle();
    assert.equal(ui.row(), `${TEAM}, account of this project, 5-hour 60%, week 30%, resets 3h`);
    assert.match(ui.text(), /Claude Code · team Project 60% 30%/);
    ui.key("enter");
    await ui.settle();
    assert.deepEqual(started(), [["/w", "claude-team"]]);
    // With accounts of two tools, the one with the lowest usage is first.
    launch.project = ready("claude-team", "codex-team");
    const two = accounts(props);
    await two.settle();
    assert.equal(at(two), CODEX);
    two.key("up");
    two.key("enter");
    await two.settle();
    assert.deepEqual(started(), [["/w", "claude-team"]]);
    launch.project = [];
    const none = accounts(props);
    await none.settle();
    assert.equal(at(none), LOW);
    none.key("enter");
    await none.settle();
    assert.deepEqual(started(), [["/w", "claude-low"]]);
  }
  assert.deepEqual([...new Set(launched.map(([args]) => args))].sort(), ["profiles /w", "project /w"]);
});

await repoTest("the list of the folder takes the place of a cached one that misses the account of the project", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profiles: choicesOf(ACCOUNTS.slice(0, 1)) });
  ui.key("enter");
  await ui.settle();
  assert.deepEqual([started(), at(ui)], [[], TEAM]);
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), [["/w", "claude-team"]]);
});

await repoTest("a cursor that moved stays when the setting arrives", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profiles: saved });
  ui.key("down");
  ui.key("down");
  await ui.settle();
  assert.equal(at(ui), CODEX);
});

await repoTest("with an account of the project that cannot start, Enter takes no other one before the user moves, and the popup says why", async ({ accounts, launch }) => {
  for (const [project, why] of [
    [() => [away], /Claude Code · team is the account of this project, but it cannot start\. Another person or team is signed in to it\. Repair it, or move to another account and press Enter\./],
    [() => broken, /Cannot read the account of this project: project-accounts\.json is not valid\. Repair it/],
  ]) {
    for (const props of [{}, { profiles: saved }]) {
      launch.project = { then: (...fns) => Promise.resolve(project()).then(...fns) };
      const ui = accounts(props);
      await ui.settle();
      assert.match(ui.text(), why);
      assert.equal(find(ui.draw(), "rs-project-problem").$role, "alert");
      // A late warning must leave the same account under the pointer.
      assert.ok(find(ui.get("rs-list").kids[0], "rs-profiles-0"));
      ui.key("enter");
      ui.key("enter", true);
      assert.deepEqual([ui.row(), started()], [undefined, []]);
      ui.key("down");
      ui.key("enter");
      await ui.settle();
      assert.deepEqual(started(), [["/w", "claude-low"]]);
    }
  }
  // The list of the sidebar stays if that of the folder does not come.
  launch.accounts = { code: 1, stdout: "", stderr: "workbench: The account folder is not safe\n" };
  const cached = accounts({ profiles: saved });
  await cached.settle();
  assert.match(cached.text(), /The account folder is not safe\. Repair it/);
  assert.equal(cached.row(), undefined);
  launch.accounts = ACCOUNTS;
  // An account of the project that is ready needs no choice.
  launch.project = [away, ...ready("codex-team")];
  const ui = accounts();
  await ui.settle();
  assert.equal(at(ui), CODEX);
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), [["/w", "codex-team"]]);
});

await repoTest("⌃S and the button set and clear the account of the project, and the cursor stays", async ({ accounts, launch, launched, cx }) => {
  const ui = accounts();
  await ui.settle();
  ui.key("down");
  launched.length = 0;
  ui.key("ctrl-s", true);
  await ui.settle();
  assert.deepEqual(launched, [], "a held key writes nothing");
  launch.project = ready("claude-team");
  ui.key("ctrl-s");
  ui.key("ctrl-s");
  await ui.settle();
  assert.deepEqual(launched, [["project /w use claude-team", undefined]], "one write at a time");
  assert.match(ui.row(), /^Claude Code · team, account of this project/);
  launched.length = 0;
  launch.project = [];
  const button = ui.get("project-claude-team");
  assert.match(button.$accessibility_label, /^Stop using Claude Code · team for this project/);
  assert.match(ui.text(), /⌃S stop for this project/);
  button.$on_click({}, cx);
  await ui.settle();
  assert.deepEqual(launched, [["project /w clear claude", undefined]]);
  assert.doesNotMatch(ui.row(), /account of this project/);
  assert.match(ui.text(), /⌃S use for this project/);
  // A write that fails changes nothing and says so.
  launched.length = 0;
  launch.write = { code: 1, stdout: "", stderr: "workbench: Cannot use codex-team: its tool does not tell who is signed in\n" };
  ui.key("down");
  ui.key("ctrl-s");
  await ui.settle();
  assert.equal(launched.length, 1);
  assert.deepEqual([app.notices[0].title, at(ui)], [`Cannot use ${CODEX} for this project`, CODEX]);
  assert.match(app.notices[0].body, /does not tell who is signed in/);
  ui.key("down");
  ui.key("ctrl-s");
  await ui.settle();
  assert.equal(launched.length, 1, "Connect account has no setting");
});

await repoTest("a new worktree takes the account of its repository, and starts from its primary clone", async ({ at: popup, launch, launched }) => {
  launch.project = ready("claude-team");
  const ui = popup("org/api", "branch");
  ui.type("feat/new");
  ui.key("enter");
  await ui.settle();
  assert.deepEqual([ui.view.steps.title(), at(ui)], ["api › new feat/new", TEAM]);
  ui.key("ctrl-s");
  await ui.settle();
  assert.deepEqual(launched.map(([args]) => args), ["profiles /org/api/main", "project /org/api/main clear claude"]);
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(launched.slice(2), [["check-start claude-team", "/org/api/main"], ["project /org/api/main", undefined]]);
  const [[name, { folder, argv }]] = app.runs;
  assert.equal(argv[1], `HERDR_WORKBENCH_START=${session("start", "claude-team").join("\n")}`);
  assert.deepEqual([name, folder, argv.slice(2, 6)], ["space.new", "/org/api/main", ["wt", "switch", "-c", "feat/new"]]);
});

await repoTest("a session continues in the account of the project if it can, and says that the original stays", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ step: "continue", session: { id: "abc", title: "Fix it", profile: "claude-low" } });
  await ui.settle();
  assert.equal(at(ui), TEAM);
  assert.match(ui.text(), /Copies the session to the account that you choose and resumes it there\. The original stays\..*↵ continue/);
  assert.equal(ui.shows("project-claude-team"), false, "only the accounts of a folder have the button");
  launch.accounts = ACCOUNTS.slice(0, 1);
  const alone = accounts({ step: "continue", session: { id: "abc", title: "Fix it", profile: "claude-low" } });
  await alone.settle();
  assert.match(alone.text(), /No other Claude account/);
});

await repoTest("with no accounts the popup says so, and a list that cannot load offers to try again and the terminal", async ({ accounts, launch }) => {
  launch.accounts = [];
  const none = accounts();
  await none.settle();
  assert.match(none.text(), /No accounts connected/);
  assert.deepEqual(none.rows(), ["Connect account…", "New terminal", "Resume a session…"]);
  launch.accounts = { code: 1, stdout: "", stderr: "workbench: cannot read the accounts\n" };
  const failed = accounts();
  await failed.settle();
  assert.match(text(failed.draw()), /Cannot load the accounts Cannot read the accounts\./);
  assert.equal(failed.rows()[0], "Try again");
  failed.choose("New terminal");
  assert.deepEqual(app.runs, [["space.new", { folder: "/w", machine: "" }]]);
});

await repoTest("a cached choice is unavailable until project identity is known", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profiles: saved });
  assert.match(ui.text(), /Checking the project account/);
  const pending = ui.get("rs-profiles-0");
  assert.equal(pending.$disabled, true);
  ui.choose(LOW);
  await ui.settle();
  assert.deepEqual(started(), []);
  assert.equal(at(ui), TEAM);
  // The project's button must not shift the usage values under a different heading.
  assert.equal(pending.kids.at(-1).$w, ui.get("rs-profiles-0").kids.at(-1).$size);
});

await repoTest("a narrow popup keeps the account names distinct and leaves space for a late warning", async ({ accounts, launch }) => {
  launch.project = broken;
  const ui = accounts({ profiles: saved });
  ui.view.openingSize = { width: 320, height: 255 };
  const height = ui.get("rs-list").$max_h;
  await ui.settle();
  assert.ok(ui.get("rs-list").$max_h + ui.get("rs-warning").$max_h <= height);
  assert.match(ui.text(), /claude-low .*claude-team/);
  assert.ok(ui.rows()[0].startsWith(LOW));
});

await repoTest("Enter rechecks the project identity immediately before launch", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts();
  await ui.settle();
  launch.project = [away];
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), []);
  assert.match(ui.text(), /Another person or team/);
  assert.equal(ui.row(), undefined);
});

await repoTest("Continue rechecks the project account before copying a session", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ step: "continue", session: { id: "abc", title: "Fix it", profile: "claude-low" } });
  await ui.settle();
  launch.project = [away];
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(ui.text(), /Another person or team/);
});

await repoTest("Continue only preselects a project account that can receive the copy", async ({ accounts, launch }) => {
  const props = { step: "continue", session: { id: "abc", title: "Fix it", profile: "claude-other" } };
  launch.project = ready("claude-team", "codex-team");
  const two = accounts(props);
  await two.settle();
  assert.equal(at(two), TEAM);
  launch.project = broken;
  const failed = accounts(props);
  await failed.settle();
  assert.equal(failed.row(), undefined);
  assert.equal(failed.get("rs-project-problem").$role, "alert");
});
