#!/usr/bin/env node
// The accounts that a session can start in: their usage, the one of the project, and what a session from another one costs.
import assert from "node:assert/strict";
import { find, text } from "../../support/herdr.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { app, root } from "./support/host.mjs";
import { ACCOUNTS, repoTest } from "./support/repo.mjs";

const accountsMod = `${root}/herdr-app/mods/workbench-accounts/scripts`;
mkdirSync(accountsMod, { recursive: true });
writeFileSync(`${accountsMod}/session.py`, "");

const LOW = "Claude Code · low", TEAM = "Claude Code · team", CODEX = "Codex · team";
const ready = (...ids) => ids.map((id) => `${id.split("-")[0]}\t${id}\tready\n`).join("");
const broken = { code: 3, stdout: "", stderr: "workbench: cannot read the account of this project: project-accounts.json is not valid\n" };
/** The name of the account with the highlight. */
const at = (ui) => ui.row()?.split(",")[0];
/** Where and in which account the popup started since the last look. */
const started = () => app.runs.splice(0).map(([, { folder, argv }]) => [folder, argv.at(-1)]);

await repoTest("a menu opens the accounts for a new session from its own, with what each one costs", async ({ accounts, launch }) => {
  launch.profiles = "claude-default\tDefault\tclaude\t10\t20\t3h\t1\nclaude-2\tTeam\tclaude\nagy-default\tAgy\tagy\n\tOther models\tagy\t5\t6\ncodex-default\tCodex\tcodex\n";
  const from = (step, profile) => accounts({ step, session: { id: "abc", title: "Fix it", profile } });
  const fork = from("fork", "claude-default");
  assert.equal(fork.view.title(), "Fork “Fix it”");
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
  assert.equal(summary.view.title(), "New session from “Fix it”");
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
  for (const props of [{}, { profileTsv: ACCOUNTS }]) {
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
    launch.project = "";
    const none = accounts(props);
    await none.settle();
    assert.equal(at(none), LOW);
    none.key("enter");
    await none.settle();
    assert.deepEqual(started(), [["/w", "claude-low"]]);
  }
  assert.ok(launched.filter(([args]) => args === "--list project-accounts").every(([, cwd]) => cwd === "/w"));
});

await repoTest("a cached list missing the project account cannot silently start another account", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profileTsv: ACCOUNTS.split("\n")[0] + "\n" });
  await ui.settle();
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), []);
  assert.equal(ui.row(), undefined);
  assert.equal(ui.get("rs-project-problem").$role, "alert");
  ui.choose(LOW);
  await ui.settle();
  assert.deepEqual(started(), [["/w", "claude-low"]]);
});

await repoTest("a cursor that moved stays when the setting arrives", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profileTsv: ACCOUNTS });
  ui.key("down");
  ui.key("down");
  await ui.settle();
  assert.equal(at(ui), CODEX);
});

await repoTest("with an account of the project that cannot start, Enter takes no other one before the user moves, and the popup says why", async ({ accounts, launch }) => {
  const away = "claude\tclaude-team\tanother person or team is signed in to it\n";
  for (const [project, why] of [
    [() => away, /Claude Code · team is the account of this project, but it cannot start: another person or team is signed in to it\. Repair it, or move to another account and press Enter\./],
    [() => broken, /cannot read the account of this project: project-accounts\.json is not valid\. Repair it/],
    [() => Promise.reject(Error("no such folder")), /cannot read the account of this project: no such folder/],
  ]) {
    for (const props of [{}, { profileTsv: ACCOUNTS }]) {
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
  // An account of the project that is ready needs no choice.
  launch.project = `${away}codex\tcodex-team\tready\n`;
  const ui = accounts();
  await ui.settle();
  assert.equal(at(ui), CODEX);
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), [["/w", "codex-team"]]);
});

await repoTest("an older launcher has no setting", async ({ accounts, launch }) => {
  launch.project = { code: 1, stdout: "", stderr: "workbench: cannot use --list project-accounts. See workbench --help\n" };
  const ui = accounts();
  await ui.settle();
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), [["/w", "claude-low"]]);
});

await repoTest("⌃S and the button set and clear the account of the project, and the cursor stays", async ({ accounts, launch, launched, cx }) => {
  const ui = accounts();
  await ui.settle();
  ui.key("down");
  launched.length = 0;
  ui.key("ctrl-s", true);
  await ui.settle();
  assert.deepEqual(launched, [], "a held key writes nothing");
  ui.key("ctrl-s");
  ui.key("ctrl-s");
  launch.project = ready("claude-team");
  await ui.settle();
  assert.deepEqual(launched, [["--project-account claude-team", "/w"], ["--list project-accounts", "/w"]], "one write at a time");
  assert.match(ui.row(), /^Claude Code · team, account of this project/);
  launched.length = 0;
  launch.project = "";
  const button = ui.get("project-claude-team");
  assert.match(button.$accessibility_label, /^Stop using Claude Code · team for this project/);
  assert.match(ui.text(), /⌃S stop for this project/);
  button.$on_click({}, cx);
  await ui.settle();
  assert.deepEqual(launched[0], ["--project-account claude --clear", "/w"]);
  assert.doesNotMatch(ui.row(), /account of this project/);
  assert.match(ui.text(), /⌃S use for this project/);
  // A write that fails changes nothing and says so.
  launched.length = 0;
  launch.write = { code: 1, stdout: "", stderr: "workbench: cannot use codex-team: its tool does not tell who is signed in\n" };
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
  assert.deepEqual([ui.view.title(), at(ui)], ["api › new feat/new", TEAM]);
  ui.key("ctrl-s");
  await ui.settle();
  assert.deepEqual([...new Set(launched.map(([, cwd]) => cwd))], ["/org/api/main"]);
  ui.key("enter");
  await ui.settle();
  const [[name, { folder, argv }]] = app.runs;
  assert.deepEqual([name, folder, argv.slice(3, 7)], ["space.new", "/org/api/main", ["wt", "switch", "-c", "feat/new"]]);
});

await repoTest("a session continues in the account of the project if it can, and says that the original stays", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ step: "continue", session: { target: "/t.jsonl", title: "Fix it", profile: "claude-low" } });
  await ui.settle();
  assert.equal(at(ui), TEAM);
  assert.match(ui.text(), /Copies the session to the account that you choose and resumes it there\. The original stays\..*↵ continue/);
  assert.equal(ui.shows("project-claude-team"), false, "only the accounts of a folder have the button");
  launch.profiles = "claude-low\tLow\tclaude\t10\t20\t3h\t1\n";
  const alone = accounts({ step: "continue", session: { target: "/t.jsonl", title: "Fix it", profile: "claude-low" } });
  await alone.settle();
  assert.match(alone.text(), /No other Claude account/);
});

await repoTest("with no accounts the popup says so, and a list that cannot load offers to try again and the terminal", async ({ accounts, launch }) => {
  launch.profiles = "";
  const none = accounts();
  await none.settle();
  assert.match(none.text(), /No accounts connected/);
  assert.deepEqual(none.rows(), ["Connect account…", "New terminal", "Resume a session…"]);
  launch.profiles = { code: 2, stdout: "", stderr: "workbench: cannot read the accounts\n" };
  const failed = accounts();
  await failed.settle();
  assert.match(text(failed.draw()), /Cannot load the accounts Cannot read the accounts\./);
  assert.equal(failed.rows()[0], "Try again");
  failed.choose("New terminal");
  assert.deepEqual(app.runs, [["space.new", { folder: "/w", machine: "" }]]);
});

await repoTest("a cached choice is unavailable until project identity is known", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ profileTsv: ACCOUNTS });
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
  const ui = accounts({ profileTsv: ACCOUNTS });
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
  launch.project = "claude\tclaude-team\tanother person or team is signed in to it\n";
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(started(), []);
  assert.match(ui.text(), /another person or team/);
  assert.equal(ui.row(), undefined);
});

await repoTest("Continue rechecks the project account before copying a session", async ({ accounts, launch }) => {
  launch.project = ready("claude-team");
  const ui = accounts({ step: "continue", session: { target: "/t.jsonl", title: "Fix it", profile: "claude-low" } });
  await ui.settle();
  launch.project = "claude\tclaude-team\tanother person or team is signed in to it\n";
  ui.key("enter");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(ui.text(), /another person or team/);
});

await repoTest("Continue only preselects a project account that can receive the copy", async ({ accounts, launch }) => {
  const props = { step: "continue", session: { target: "/t.jsonl", title: "Fix it", profile: "claude-other" } };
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
