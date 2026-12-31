#!/usr/bin/env node
// The pull request in the Git panel, with a fake Git, a fake `gh` and a clock of its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, Changes, cx, focus, reset } from "../../../support/hosts/changes.mjs";
import { onClock, panel } from "../../../support/clock.mjs";
import { find, text } from "../../../support/herdr.mjs";

const { FIELDS, failedPull, openPull } = await import("../../../../../herdr-app/shared/git/pull/model.js");

const COMMIT = "1234567".padEnd(40, "0"), OTHER = "89abcde".padEnd(40, "0"), PAGE = "https://github.com/kit/aspen/actions/runs/1";
const run = (conclusion = "SUCCESS", name = "test", more = {}) => ({ name, workflowName: "CI", status: "COMPLETED", conclusion, detailsUrl: PAGE, ...more });
/** A pull request as `gh pr list` gives it. */
const pull = (more = {}) => ({ number: 128, title: "Export orders as CSV", state: "OPEN", headRefName: "feat/x", headRefOid: COMMIT, isCrossRepository: false, statusCheckRollup: [run()], ...more });
const failures = (count) => Array.from({ length: count }, (_, i) => run("FAILURE", `job ${i + 1}`));
const answer = (...pulls) => ({ code: 0, stdout: JSON.stringify(pulls), stderr: "" });

const onTime = (fn) => () => onClock(app, cx, fn);
/** Shows this folder in the terminal. */
const visit = (cwd) => { app.panes[0].cwd = cwd; focus(app.panes[0]); };
/** A new panel on /w. `app.git` says what Git knows, and `app.gh` answers for GitHub. */
function panelOn() {
  const view = new Changes();
  view.init({}, cx);
  const get = (id) => find(view.render(cx), id);
  return { view, get, words: () => text(get("changes-pull")) };
}
/** `git` changes what Git knows. */
async function open(pass, { git = {}, ...more } = {}) {
  for (const key of ["herdr.repoStatus.v2", "workbench.pulls.v1", "workbench.git.facts"]) globalThis[Symbol.for(key)].clear();
  visit("/w");
  reset({
    git: { ref: "refs/heads/feat/x", upstream: "origin/feat/x", track: "", commit: COMMIT, remoteRef: "refs/heads/feat/x", url: "git@github.com:kit/aspen.git", ...git },
    gh: async () => answer(pull()), asked: [], urls: [], calls: [],
    exec: async (command, args, options) => {
      app.calls.push([command, options]);
      if (command === "gh") {
        app.asked.push([Date.now(), args, options]);
        return app.gh();
      }
      const { ref, upstream, track, commit, remoteRef, url } = app.git, has = (word) => args.includes(word);
      const stdout = has("--verify") ? commit : has("--show-toplevel") ? `${options.cwd}\n` : has("symbolic-ref") ? ref : has("get-url") ? `${url}\n`
        : has("for-each-ref") ? [upstream, track, upstream && "origin", upstream && remoteRef, commit].join("\t") : "";
      return { code: has("symbolic-ref") && !ref || has("get-url") && !url ? 1 : 0, stdout, stderr: "" };
    }, ...more,
  });
  cx.open_url = (url) => app.urls.push(url);
  const shown = panelOn();
  await pass(3000);
  return shown;
}

test("the pull request shows below the branch, and its button opens the page", onTime(async (pass) => {
  const { view, get, words } = await open(pass);
  assert.equal(words(), "#128 Export orders as CSV Open PR CI passed");
  assert.equal(get("changes-pull-title").$tooltip, "#128 Export orders as CSV");
  const ids = view.render(cx).kids.map((kid) => kid.$id);
  assert.equal(ids.indexOf("changes-pull"), ids.indexOf("changes-branch") + 1);
  app.runs = [];
  get("changes-pull-open").$on_click({}, cx);
  assert.deepEqual([app.urls, app.runs], [["https://github.com/kit/aspen/pull/128"], []], "a key leaves the keyboard on the button");
  get("changes-pull-open").$on_mouse_down.left({}, cx);
  get("changes-pull-open").$on_click({}, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "p1" }]], "a click leaves it in the terminal");
  assert.deepEqual(app.asked.map(([, ...call]) => call), [[["pr", "list", "--state", "open", "--head", "feat/x", "--json", FIELDS, "--limit", "30", "--repo", "github.com/kit/aspen"], { timeout: 15000 }]]);
}));

test("the CI is in words, and each failed check opens its own page", onTime(async (pass) => {
  const { view, get } = await open(pass);
  globalThis.fakeHerdr.theme = () => ({ blocked: "red", muted: "gray" });
  try {
    const ci = async (...statusCheckRollup) => {
      app.gh = async () => answer(pull({ statusCheckRollup }));
      await pass(61000);
      const line = get("changes-pull-ci");
      return [text(line), line.$text_color];
    };
    assert.deepEqual(await ci(), ["No CI checks", "gray"]);
    assert.deepEqual(await ci(run(), run(undefined, "lint", { status: "IN_PROGRESS", conclusion: "" })), ["CI is running", "gray"]);
    assert.deepEqual(await ci(run(), { context: "deploy", state: "PENDING" }), ["CI is running", "gray"]);
    assert.deepEqual(await ci(run("CANCELLED"), run(), run("SKIPPED", "docs")), ["CI passed", "gray"], "a newer run cancels an older one");
    const site = { context: "ci/site", state: "ERROR", targetUrl: "https://ci.example/7" };
    assert.deepEqual(await ci(run(), run("FAILURE", "e2e"), site, run("SUCCESS", "lint")), ["CI: 2 of 4 checks failed", "red"]);
    const row = (at) => get(`changes-pull-check-${at}`);
    assert.deepEqual([text(row(0)), text(row(1)), row(2), get("changes-pull-more")], ["CI / e2e", "ci/site", undefined, undefined]);
    row(0).$on_click({}, cx);
    row(1).$on_click({}, cx);
    assert.deepEqual(app.urls, [PAGE, "https://ci.example/7"]);
    assert.deepEqual([view.stops(), row(0).$accessibility_label], [["history"], "Open the page of the failed check CI / e2e"], "the arrow keys stay in the list");
    await ci(run("FAILURE", "none", { detailsUrl: undefined }), run("FAILURE", "http", { detailsUrl: "http://ci.example" }), run("FAILURE", "script", { detailsUrl: "javascript:alert(1)" }), run("FAILURE", "two lines", { detailsUrl: "https://ci.example/\nx" }));
    for (const at of [0, 1, 2, 3]) assert.deepEqual([Boolean(row(at)), row(at).$on_click], [true, undefined], "no page to open");
  } finally { globalThis.fakeHerdr.theme = () => ({}); }
}));

test("at most five failed checks have a line", onTime(async (pass) => {
  const { get } = await open(pass);
  const lines = async (count) => {
    app.gh = async () => answer(pull({ statusCheckRollup: failures(count) }));
    await pass(61000);
    return [text(get("changes-pull-check-4")), get("changes-pull-check-5"), text(get("changes-pull-more"))];
  };
  assert.deepEqual(await lines(5), ["CI / job 5", undefined, ""]);
  assert.deepEqual(await lines(8), ["CI / job 5", undefined, "And 3 more"]);
}));

test("a text of GitHub is one line with no control characters", () => {
  const parse = (more) => openPull(JSON.stringify([pull(more)]), { repo: "kit/aspen", head: "feat/x" });
  const { title, ci } = parse({ title: " One\n\ttwo\u001b[31m \u202ethree\u0000 ", statusCheckRollup: [run("FAILURE", "a\r\nb\u0007")] });
  assert.deepEqual([title, ci.failed[0].name], ["One two [31m three", "CI / a b"]);
  assert.equal([...parse({ title: "😀".repeat(200) }).title].length, 160);
  assert.equal(parse({ statusCheckRollup: [run("FAILURE", "", { workflowName: "" })] }).ci.failed[0].name, "A check with no name");
  for (const more of [{ number: "1; rm" }, { headRefOid: "main" }]) assert.equal(parse(more).state, "unknown");
  // The newest one of this branch, and never one of a fork.
  const all = [pull({ number: 7 }), pull(), pull({ number: 200, isCrossRepository: true }), pull({ number: 201, headRefName: "y" }), pull({ number: 202, state: "CLOSED" })];
  assert.equal(openPull(JSON.stringify(all), { repo: "kit/aspen", head: "feat/x" }).number, 128);
});

test("a pull request on another commit says so", onTime(async (pass) => {
  const { get } = await open(pass);
  const line = async (git) => { Object.assign(app.git, git); app.change(["/w/.git/HEAD"]); await pass(11000); return text(get("changes-pull-commit")); };
  assert.equal(get("changes-pull-commit"), undefined);
  assert.equal(await line({ commit: OTHER, track: "ahead 1" }), "The pull request does not have your last commit yet.");
  assert.equal(await line({ track: "behind 2" }), "The pull request is on another commit than this checkout.");
  assert.equal(await line({ track: "" }), "The pull request is on another commit than this checkout.");
  assert.equal(await line({ commit: COMMIT }), "");
}));

test("without an open pull request, or before the first answer, there is nothing", onTime(async (pass) => {
  const wait = Promise.withResolvers();
  const { get } = await open(pass, { gh: () => wait.promise });
  assert.deepEqual([Boolean(get("changes-branch")), get("changes-pull")], [true, undefined], "the first read");
  app.redraws = 0;
  wait.resolve(answer());
  await pass(2000);
  assert.deepEqual([get("changes-pull"), app.redraws], [undefined, 0], "no open one");
}));

for (const git of [{ url: "git@gitlab.com:kit/aspen.git" }, { url: "" }, { track: "gone" }, { ref: "" }, { upstream: "origin/main", remoteRef: "refs/heads/main" }]) test(`nobody asks GitHub, and nothing shows (${JSON.stringify(git)})`, onTime(async (pass) => {
  const { get } = await open(pass, { git });
  assert.deepEqual([Boolean(get("changes-branch")), get("changes-pull"), app.asked], [true, undefined, []]);
}));

for (const [gh, reason] of [
  [async () => { throw Error("`herdr.exec`: cannot run gh: No such file or directory (os error 2)"); }, "GitHub CLI (gh) is not installed"],
  [async () => ({ code: 4, stdout: "", stderr: "secret words" }), "Not signed in to GitHub. Run gh auth login"],
  [async () => { throw Error("`herdr.exec`: gh took longer than 15 s and was stopped"); }, "GitHub cannot be reached"],
  [async () => ({ code: 1, stdout: "", stderr: "secret words" }), failedPull(1, "").text],
  [async () => ({ code: 0, stdout: "no JSON", stderr: "" }), failedPull(0, "").text],
]) test(`a failed read gives one line, and the next one can work (${reason})`, onTime(async (pass) => {
  const { get, words } = await open(pass, { gh });
  assert.deepEqual([words(), get("changes-pull-open")], [reason, undefined]);
  app.gh = async () => answer(pull());
  await pass(61000);
  assert.match(words(), /^#128 /);
}));

test("a slow answer goes to its own folder, also after a switch", onTime(async (pass) => {
  const slow = Promise.withResolvers();
  const { view, words, get } = await open(pass, { gh: () => slow.promise });
  app.gh = async () => answer(pull({ number: 7, title: "Another" }));
  visit("/other");
  view.render(cx);
  await pass(3000);
  assert.match(words(), /^#7 Another/);
  slow.resolve(answer(pull()));
  await pass(1000);
  assert.match(words(), /^#7 Another/);
  visit("/w");
  assert.equal(get("changes-pull"), undefined, "not the one of the last folder");
  await pass(1000);
  assert.match(words(), /^#128 /);
  assert.equal(app.asked.length, 2);
}));

test("two panels share one read a minute, and a hidden one reads nothing", onTime(async (pass) => {
  const { words } = await open(pass), second = panelOn();
  await pass(50000);
  assert.equal(app.asked.length, 1);
  assert.match(second.words(), /^#128 /);
  await pass(130000);
  assert.equal(app.asked.length, 4);
  assert.ok(app.asked.slice(1).every(([at], i) => at - app.asked[i][0] >= 60000));
  for (const hide of [{ visible: false }, { layout: panel(true, "changes") }, { layout: panel(false, "files") }]) {
    const before = app.asked.length;
    Object.assign(app, hide);
    await pass(150000);
    assert.equal(app.asked.length, before, JSON.stringify(hide));
    // The answer from before is too old to show.
    const wait = Promise.withResolvers(), { gh } = app;
    Object.assign(app, { visible: true, layout: null, gh: () => wait.promise });
    assert.equal(words(), "");
    await pass(3000);
    assert.equal(app.asked.length, before + 1);
    wait.resolve(answer(pull()));
    app.gh = gh;
    await pass(1000);
    assert.match(words(), /^#128 /);
  }
}));

test("a read that ended with its panel does not hold the next panel", onTime(async (pass) => {
  const { spawn } = cx;
  let closed = false;
  // Cancelling a task of Herdr leaves its promise pending for ever.
  cx.spawn = (fn) => { const task = spawn(fn); return { is_done: () => closed || task.is_done() }; };
  try {
    const { words } = await open(pass, { gh: () => new Promise(() => {}) });
    app.gh = async () => answer(pull());
    closed = true;
    await pass(1000);
    assert.match(words(), /^#128 /);
  } finally { cx.spawn = spawn; }
}));

test("a push from the panel reads GitHub again soon, and once", onTime(async (pass) => {
  const { get, words, view } = await open(pass);
  Object.assign(app.git, { commit: OTHER, track: "ahead 1" });
  app.change(["/w/.git/HEAD"]);
  await pass(11000);
  assert.match(words(), /does not have your last commit yet/);
  get("changes-push").$on_click({}, cx);
  await pass(5000);
  assert.equal(app.asked.length, 1, "the push is not done");
  Object.assign(app.git, { track: "" });
  app.gh = async () => answer(pull({ headRefOid: OTHER }));
  view.command("refresh", cx);
  await pass(7000);
  assert.equal(app.asked.length, 2);
  assert.doesNotMatch(words(), /commit/);
  await pass(30000);
  assert.equal(app.asked.length, 2);
}));

test("Git runs on the machine of the checkout, and `gh` on this one", onTime(async (pass) => {
  app.spaces[0].machine = "box";
  app.panes[0].terminal = "box/a1";
  try {
    const { words } = await open(pass);
    assert.match(words(), /^#128 /);
    const machines = (name) => new Set(app.calls.filter(([command]) => (command === "gh") === (name === "gh")).map(([, { on }]) => on));
    assert.deepEqual([machines("git"), machines("gh")], [new Set(["box"]), new Set([undefined])]);
  } finally {
    app.spaces[0].machine = null;
    app.panes[0].terminal = "a1";
  }
}));

test("a button that goes away gives the keyboard to the list", onTime(async (pass) => {
  const { view, get } = await open(pass, { gh: async () => answer(pull({ statusCheckRollup: failures(2) })) });
  view.pull.handles[2].focus();
  await pass(61000);
  assert.notEqual(app.keyboard, "list", "the same answer changes nothing");
  app.gh = async () => answer(pull());
  await pass(61000);
  assert.equal(app.keyboard, "list");
  view.pull.handles[0].focus();
  app.gh = async () => answer();
  await pass(61000);
  assert.deepEqual([app.keyboard, get("changes-pull")], ["list", undefined]);
}));

test("the panel has the name Git", onTime(async (pass) => {
  const { view } = await open(pass);
  assert.equal(text(view.render(cx).kids[0].kids[0]), "Git");
}));
