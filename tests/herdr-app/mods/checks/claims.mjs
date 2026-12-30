#!/usr/bin/env node
// The claims in Checks: the saved sets, the words of each claim, and the rows and the dialog of the panel.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { beforeEach, describe, test } from "node:test";
import { PROOF_PROMPT, claimPrompt } from "../../../../herdr-app/mods/checks/prompts.js";
import { all, drawsAsHerdr, fakeHerdr, focusHandle, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const repo = new URL("../../../../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. The last edit is at 10:10. */
const at = (n) => T + n * 60_000;

const app = {};
fakeHerdr(app, {
  theme: () => ({ foreground: "ink", muted: "muted", selected: "selected", accent: "accent", ansi9: "red", ansi3: "yellow" }), home: () => "/home/me", appHome: () => app.home,
  layout: () => ({ id: "checks" }), props: () => app.props, readTextFile: async (path) => readFileSync(path, "utf8"),
  spaces: () => [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
  panes: () => [{ pane: "p", terminal: app.terminal, tab: "t", focused: true, cwd: "/repo", title: "Invoices", name: null, status: app.status, program: { key: "claude", name: "Claude Code", shell: false } }],
  terminals: () => [{ address: app.terminal, foreground: { pid: 72 } }], agents: () => [{ address: app.terminal, since: 1, status: app.status }],
  machines: () => [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }],
  hc: async (args) => { app.sent.push(args); return { code: 0 }; },
  exec: async (command, [request]) => {
    if (!command.endsWith("workbench-search") || JSON.parse(request).op !== "work") return { code: 1, stdout: "", stderr: "" };
    return { code: 0, stdout: JSON.stringify(app.reply) };
  },
});
const { default: Panel } = await import(new URL("checks/main.js", mods));
drawsAsHerdr(Panel);
const { claimsOf } = await import(new URL("checks/claims.js", mods));
const { readSet, saidOf } = await import(new URL("checks/sets.js", mods));
const { alarm } = await import(new URL("checks/parts.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")], sends = globalThis[Symbol.for("workbench-checks.sends.v1")];

/** Each case of the panel has its own IDs, because the panel keeps the sets that it read. */
let series = 0;
/** A set as claims.py saves it. A higher `n` is newer. */
const idOf = (n) => `${1700000000000 + series + n}-${"ab".repeat(8)}`;
const NAMES = ["set.json", ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`${n}.png`, `${n}-thumb.png`])];
const picture = (n, more = {}) => ({ kind: "picture", when: "after", label: `${n}`, caption: `Caption ${n}`, at: at(20), files: [], source: "/tmp/x.png", image: `${n}.png`, thumb: `${n}-thumb.png`, width: 1024, height: 640, ...more });
/** What the older helper also saved. */
const FLOW = { kind: "flow", when: "after", label: "flow", caption: "A flow", at: at(20), files: [], boxes: [{ name: "A", state: "new", column: 1, row: 1, file: null }], arrows: [] };
const PAGE = { kind: "page", when: "after", label: "summary", caption: "A page", at: at(20), files: [], page: "2.html", text: "Words", lead: null, language: "en", blocks: [], views: [{ image: "2-250-light.png", width: 500, height: 900, look: "light" }] };
const run = (start, exit = 0, more = {}) => ({ step: `step-${start}`, agent: "", folder: "/repo", here: true, at: at(start), end: at(start + 1), exit, masked: false, ...more });
const claim = (text, more = {}) => ({ text, visual: null, command: null, run: null, ...more });
const ran = (start, exit, more) => claim("The tests pass", { command: "npm test", run: run(start, exit, more) });
const shows = (visual = 1) => claim("The table fits", { visual });
const OTHER = { session: { tool: "claude", profile: "claude", id: "other" } };
const set = (more = {}) => ({ schema: 1, at: at(30), session: { tool: "claude", profile: "claude", id: "s" }, by: null, repo: "/repo/.git", checkout: "/repo", branch: "feat/x", commit: "a".repeat(40), visuals: [], claims: [], ...more });
const read = (n, more, names = NAMES) => readSet(idOf(n), typeof more === "string" ? more : JSON.stringify(set(more)), names);

const TARGET = { name: "Invoices", title: "", terminal: "t1", machine: "", status: "idle", live: { tool: "claude", pid: 72, cwd: "/repo" } };
const EDITED = { path: "/repo/a.js", checkout: "/repo", added: 3, removed: 1, last: at(10) }, CHECKOUT = { path: "/repo", files: 1, added: 3, removed: 1, last: at(10) };
const work = (more = {}) => ({ status: "ok", session: { id: "s", tool: "claude", profile: "claude", start: at(0), end: at(40) }, steps: [], agents: [], tests: [], cut: { steps: 0, files: 0, agents: 0, tests: 0 }, files: [EDITED], checkouts: [CHECKOUT], ...more });
const changed = (path, n) => ({ path, added: 3, removed: 1, changed: at(n) });
const tree = (more = {}) => ({ root: "/repo", repo: "/repo/.git", head: "a".repeat(40), ref: "refs/heads/feat/x", files: [changed("a.js", 10)], nested: [], ...more });
const said = (sets, more = {}) => saidOf({ sets, failed: false }, { target: TARGET, work: work(), tree: tree(), ...more });
const proven = (sets, more) => claimsOf(said(sets, more), at(59));
const step = (start, end, id = `step-${start}`, more = {}) => ({ id, agent: "", kind: "command", at: at(start), end: at(end), state: "done", text: "ls", cwd: "/repo", folder: "/repo", exit: 0, test: false, masked: false, ...more });

// ---- The check of a set ----------------------------------------------------

test("a set of the skill is taken as it is", () => {
  const { repo, checkout, branch, commit, session } = set(), one = run(1);
  const saved = read(1, { visuals: [picture(1)], claims: [shows(), claim("x", { command: "npm test\n\tx", run: one })] });
  assert.deepEqual([saved.problem, saved.lost, saved.panel, saved.owner], ["", 0, false, { session, repo, checkout, branch, commit }]);
  assert.deepEqual(saved.pictures, [{ when: "after", at: at(20), image: "1.png", thumb: "1-thumb.png", width: 1024, height: 640, source: "/tmp/x.png" }]);
  assert.deepEqual([saved.claims[0].visual, saved.claims[1].run, saved.claims[1].place], [1, one, 2]);
  assert.equal(read(1, { repo: null, checkout: null, branch: null, commit: null }).problem, "");
});

test("a damaged picture or claim is left out, and the others stay with their places", () => {
  const bad = [
    null, 7, [], picture(1, { kind: "video" }), picture(1, { when: "later" }), picture(1, { at: -1 }), picture(1, { at: "now" }), picture(1, { width: 0 }), picture(1, { height: 1601 }), picture(1, { width: 1.5 }), picture(1, { source: "x.png" }),
    ...["../1.png", "/etc/1.png", "a/1.png", "..", ".hidden", "a\\1.png", "", "1.png\n", 5, null, "x".repeat(200)].flatMap((name) => [picture(1, { image: name }), picture(1, { thumb: name })]),
  ];
  for (const visual of bad) assert.deepEqual(read(1, { visuals: [visual, picture(2)], claims: [shows(), shows(2)] }).pictures.map(Boolean), [false, true], JSON.stringify(visual));
  for (const one of [null, claim(""), claim("a\nb"), shows(2), claim("x", { visual: 1, command: "x" }), claim("x", { command: "a\0" }), claim("x", { command: "x", run: { step: "x", agent: "", at: 1, end: 2, exit: 0 } }), ran(20, 0, { folder: "cli" }), ran(20, 0, { here: "yes" })]) {
    const saved = read(1, { visuals: [picture(1)], claims: [one, claim("B")] });
    assert.deepEqual([saved.problem, saved.lost, saved.claims.map(({ place }) => place)], ["", 1, [2]], JSON.stringify(one));
  }
  assert.deepEqual(proven([read(1, { claims: [null, claim("B"), claim("")] })]).problems, ["2 claims cannot be shown, because the list is damaged."]);
  // The file of a picture is gone.
  const [missing] = read(1, { visuals: [picture(1)] }, ["set.json", "1-thumb.png"]).pictures;
  assert.deepEqual([missing.image, missing.thumb], [null, "1-thumb.png"]);
});

test("the limits are those of claims.py", () => {
  const limits = {};
  for (const [, names, values] of readFileSync(new URL("skills/ship-check/scripts/claims.py", repo), "utf8").matchAll(/^([A-Z][A-Z, _]+) = ([\d, _]+?)(?: *#.*)?$/gm)) names.split(", ").forEach((name, i) => { limits[name] = Number(values.split(", ")[i].replaceAll("_", "")); });
  const { CLAIMS, CLAIM, COMMAND, VIEW } = limits;
  for (const [name, limit, lost] of [
    ["claim", CLAIM, (n) => read(1, { claims: [claim("\u{1F600}".repeat(n))] }).lost], ["command", COMMAND, (n) => read(1, { claims: [claim("x", { command: "x".repeat(n) })] }).lost],
    ["pixels", VIEW, (n) => read(1, { visuals: [picture(1, { width: n })] }).pictures.filter((one) => !one).length],
    ["claims", CLAIMS, (n) => Number(read(1, { claims: Array(n).fill(claim("x")) }).problem === "damaged")], ["a picture for each", CLAIMS, (n) => Number(read(1, { visuals: Array(n).fill(picture(1)) }).problem === "damaged")],
  ]) assert.deepEqual([lost(limit), lost(limit + 1)], [0, 1], name);
  assert.deepEqual([1, 2, "1"].map((schema) => read(1, { schema }).problem), ["", "format", "damaged"]);
});

test("a set of an older version still reads, and its pages and diagrams give no warning", () => {
  const saved = read(1, { visuals: [picture(1), PAGE, FLOW], claims: [shows(), claim("B")] }), { claims, problems } = proven([saved]);
  assert.deepEqual([saved.problem, saved.lost, problems, claims.map(({ text, state }) => [text, state])], ["", 0, [], [["B", "none"], ["The table fits", "attached"]]]);
  // The panel of an older version made pages for the user. They stand in no claim's way.
  const page = read(2, { by: "panel", visuals: [PAGE] });
  assert.deepEqual([proven([page, saved]).claims.length, proven([page]).claims, proven([page]).problems], [2, [], []]);
});

test("a damaged set and one of another format give a note, and hide no other set", () => {
  const good = read(1, { claims: [claim("Mine")] });
  for (const [bad, reason] of [
    [read(2, "{"), /^1 saved set of an unknown session cannot be read/], [read(2, "null"), /unknown session/], [read(2, { session: null }), /unknown session/], [read(2, { repo: "relative" }), /unknown session/],
    [read(2, { claims: "x" }), /of this session cannot be read, because the list is damaged/], [read(2, { schema: "1" }), /list is damaged/], [read(2, { schema: 2, claims: 7 }), /format that this panel does not know/],
  ]) {
    const both = proven([bad, good]);
    assert.deepEqual([both.claims.map(({ text }) => text), both.problems.length], [["Mine"], 1]);
    for (const { problems: [note] } of [both, proven([bad])]) assert.match(note, reason);
  }
  assert.deepEqual(proven([good, read(0, "{")]).problems, [], "an older one replaces nothing");
  assert.deepEqual(proven([read(2, { ...OTHER, schema: 2 }), good]).problems, [], "nor one of another session");
  assert.match(saidOf({ sets: [], failed: true }, { target: TARGET, work: work(), tree: tree() }).problems[0], /cannot read the folder/);
});

// ---- The rules -------------------------------------------------------------

/** Name, the claim, state, the words, the details, more of the set, more of the session. */
const STATES = [
  ["a picture from after the last edit", shows(), "attached", "Screenshot at 10:20, after the last edit", []],
  ["a picture from before it", shows(), "old", "Screenshot at 10:05, older than the last edit", ["The last edit was at 10:10."], { visuals: [picture(1, { at: at(5) })] }],
  ["a picture as late as the edit", shows(), "old", "Screenshot at 10:10, older than the last edit", ["The last edit was at 10:10."], { visuals: [picture(1, { at: at(10) })] }],
  ["a picture of the state before the change", shows(), "old", "Screenshot at 10:20, from before the change", [], { visuals: [picture(1, { when: "before" })] }],
  ["a damaged picture", shows(), "none", "No evidence. The panel cannot show its picture.", [], { visuals: [null, picture(2)] }],
  ["a picture with no file", shows(), "none", "No evidence. The file of the picture is missing.", [], { visuals: [picture(1, { image: "gone.png" })] }],
  ["a diagram of an older version", shows(), "none", "No evidence. The panel cannot show its picture.", [], { visuals: [FLOW] }],
  ["a command that passed", ran(20), "attached", "Exit code 0 at 10:21, after the last edit", []],
  ["a command that passed before the last edit", ran(5), "old", "Exit code 0 at 10:06, older than the last edit", ["The run started at 10:05. The last edit was at 10:10."]],
  ["an edit during the run", ran(9, 0, { end: at(20) }), "old", "Exit code 0 at 10:20, older than the last edit", ["The run started at 10:09. The last edit was at 10:10."]],
  ["a command that failed", ran(20, 1), "failed", "Failed with exit code 1 at 10:21", []],
  ["a command that failed before the last edit", ran(5, 127), "failed", "Failed with exit code 127 at 10:06", ["The run started at 10:05. The last edit was at 10:10."]],
  ["a hidden result", ran(20, null, { masked: true }), "hidden", "Result hidden at 10:21", []],
  ["a stopped run", ran(20, null), "stopped", "Stopped at 10:21, with no result", []],
  ["a command with no run", claim("x", { command: "npm test" }), "none", "No evidence. The session record has no finished run of this command.", []],
  ["nothing", claim("x"), "none", "No evidence", []],
  ["another command changed a file later", ran(20), "old", "Exit code 0 at 10:21, older than the last change", ["The run started at 10:20. A command may have changed b.js at 10:30."], {}, { work: work({ steps: [step(20, 21), step(29, 31)] }), tree: tree({ files: [changed("b.js", 30)] }) }],
  ["the command itself wrote a file", ran(20), "attached", "Exit code 0 at 10:21, after the last edit", [], {}, { work: work({ steps: [step(20, 21)] }), tree: tree({ files: [changed("report.xml", 20.5)] }) }],
  ["a change that the cut steps could explain", shows(), "old", "Screenshot at 10:20, older than the last change", ["A command may have changed b.js at 10:30."], {}, { work: work({ steps: [step(40, 41)], cut: { steps: 9, files: 0 } }), tree: tree({ files: [changed("b.js", 30)] }) }],
  // The record has one time for a command, so the change can be newer than the check.
  ["a command with more parts wrote a file", claim("x", { command: "npm test && npm run format", run: run(20) }), "undated", "Exit code 0 at 10:21, but a file changed during the command", ["The command can do more than the check, so nobody can tell if a2.js changed before or after it."], {}, { work: work({ steps: [step(20, 21)] }), tree: tree({ files: [changed("a2.js", 20.5)] }) }],
  // A run counts only in the checkout of the claim.
  ["a folder of the checkout", ran(20, 0, { folder: "/repo/cli" }), "attached", "Exit code 0 at 10:21, after the last edit", []],
  ["another checkout, which passed", ran(20, null, { folder: "/repo-two", here: false }), "none", "No evidence. The command ran outside of this checkout.", []],
  ["another checkout, which failed", ran(20, 1, { folder: "/tmp", here: false }), "none", "No evidence. The command ran outside of this checkout.", []],
  // The helper hides the exit code then, so this is no stopped run.
  ["a checkout inside this one", ran(20, null, { folder: "/repo/.wt/x", here: false }), "none", "No evidence. The command ran outside of this checkout.", []],
  ["a masked run in another checkout", ran(20, null, { folder: "/tmp", here: false, masked: true }), "none", "No evidence. The command ran outside of this checkout.", []],
  ["an unknown folder", ran(20, 0, { folder: null, here: false }), "strange", "Exit code 0 at 10:21, in an unknown folder", ["Nobody can tell which folder the command ran in."]],
  ["a set of an older helper, with no folder", ran(20, 0, { folder: undefined, here: undefined }), "strange", "Exit code 0 at 10:21, in an unknown folder", ["Nobody can tell which folder the command ran in."]],
  ["an unknown folder before the last edit", ran(5, 0, { folder: null, here: false }), "old", "Exit code 0 at 10:06, older than the last edit", ["The run started at 10:05. The last edit was at 10:10.", "Nobody can tell which folder the command ran in."]],
  ["a failure in an unknown folder", ran(20, 1, { folder: null, here: false }), "failed", "Failed with exit code 1 at 10:21", ["Nobody can tell which folder the command ran in."]],
  ["a run outside Git", ran(20), "undated", "Exit code 0 at 10:21. The last edit is unknown.", [], { checkout: null, repo: null, branch: null, commit: null }],
  ["no edits", ran(20), "attached", "Exit code 0 at 10:21, with no edits in this session", [], {}, { work: work({ files: [], checkouts: [] }), tree: tree({ files: [] }) }],
  // The last edit is unknown, so nothing says that the evidence is current.
  ["Git cannot be read", ran(20), "undated", "Exit code 0 at 10:21. The last edit is unknown.", [], {}, { tree: null }],
  ["Git cannot be read, but the record has a later edit", ran(5), "old", "Exit code 0 at 10:06, older than the last edit", ["The run started at 10:05. The last edit was at 10:10."], {}, { tree: null }],
  ["another checkout", shows(), "undated", "Screenshot at 10:20. The last edit is unknown.", [], { checkout: "/two" }],
  ["outside Git", shows(), "undated", "Screenshot at 10:20. The last edit is unknown.", [], { checkout: null, repo: null, branch: null, commit: null }],
  ["the reply had no space for the edits", ran(20), "undated", "Exit code 0 at 10:21. The last edit is unknown.", [], {}, { work: work({ checkouts: [], cut: { steps: 0, files: 9 } }), tree: tree({ files: [changed("b.js", 30)] }) }],
];
for (const [name, one, state, status, details, more, session] of STATES) test(`a claim with ${name}`, () => {
  const [proof] = proven([read(1, { visuals: [picture(1)], claims: [one], ...more })], session).claims;
  assert.deepEqual([proof.state, proof.status, proof.details], [state, status, details], name);
  // Only evidence that is known to be current needs no check.
  assert.equal(proof.ask, state !== "attached", name);
});

test("the summary counts each state", () => {
  assert.equal(proven([read(1, { claims: [ran(20, 0, { folder: null, here: false }), ran(20)] })]).summary, "2 claims: 1 with evidence, 1 from an unknown folder");
  assert.equal(proven([read(1, { claims: [claim("A")] })]).summary, "1 claim: 1 without evidence");
});

test("the claims of other sessions are those of the same branch, and nobody asks this session about them", () => {
  const by = (id, tool = "claude", profile = tool) => ({ session: { tool, profile, id } });
  const sets = [
    read(9, { ...OTHER, visuals: [picture(1)], claims: [shows(), ran(20, 1), ran(5)] }), read(8, { ...by("s"), branch: "main", claims: [claim("Mine, of another branch")] }), read(7, { claims: [claim("Mine, before")] }),
    read(6, { ...OTHER, branch: "main", claims: [claim("Elsewhere")] }), read(5, { ...OTHER, repo: "/other/.git", claims: [claim("Of another repository")] }),
    // An ID is the ID of one tool and one account.
    read(4, { ...by("s", "codex"), claims: [claim("Of Codex")] }), read(3, { ...by("s", "claude", "claude-work"), claims: [claim("Of an account")] }),
  ];
  const { claims, others } = proven(sets);
  assert.deepEqual(claims.map(({ text }) => text), ["Mine, of another branch"], "the last save of this session, wherever it was");
  assert.deepEqual(others.map(({ text, state }) => [text, state]), [["The tests pass", "failed"], ["Of Codex", "none"], ["Of an account", "none"], ["The tests pass", "old"], ["The table fits", "undated"]]);
  assert.ok(others.every(({ ask, step }) => !ask && !step));
  assert.equal(others[4].status, "Screenshot at 10:20. The last edit is unknown.", "only its own record can tell that nothing changed");
  for (const now of [null, tree({ ref: null }), tree({ repo: null })]) assert.deepEqual(proven(sets, { tree: now }).others, []);
  assert.equal(proven(sets, { tree: null }).claims.length, 1, "a session needs no checkout");
});

test("what the panel cannot have has a reason", () => {
  assert.deepEqual([said([]).why, proven([]).claims], ["", []]);
  assert.match(said([read(1, { claims: [claim("x")] })], { target: { ...TARGET, machine: "box" } }).why, /Only for sessions on this Mac/);
  assert.match(said(null).why, /Reading/);
});

// ---- The panel, with real saved sets and a session that was read -----------

Date.now = () => at(59);
const cx = {
  notify() {}, stop_propagation() { app.stopped++; }, sleep: (ms) => ms < 100 ? new Promise(setImmediate) : new Promise(() => {}), timer: { every() {}, after: () => ({ cancel() {} }) },
  focus_handle: () => focusHandle(app),
  spawn(fn) { void fn(cx); return { is_done: () => false, cancel() {} }; },
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const draw = (view) => all(view.render(cx));
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "checks-list") => text(find(view, id));
const click = (view, id) => { const node = find(view, id); assert.ok(node, id); if (!node.$disabled) node.$on_click({}, cx); };
const press = (view, ...keys) => { for (const key of keys) view.render(cx).$on_key_down({ key }, cx); };
const order = (view) => draw(view).filter((node) => /^claim-\d/.test(node.$id)).map((node) => node.$id.replace(/^claim-/, ""));

const folder = () => join(app.home, "data/session-visuals");
function save(n, more, names = NAMES) {
  mkdirSync(join(folder(), idOf(n)), { recursive: true });
  for (const name of names) writeFileSync(join(folder(), idOf(n), name), name === "set.json" ? JSON.stringify(set(more)) : "");
}
/** The panel or the dialog, with the session already read. */
async function open({ props = null, ...more } = {}) {
  app.props = props;
  Object.assign(store, { key: JSON.stringify([app.terminal, TARGET.live]), work: work(), tree: tree(), task: null, nextAt: Infinity, ...more });
  store.version++;
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await settle();
  return view;
}
/** What `claims.py list` gives to the shown session. */
const listed = () => JSON.parse(execFileSync("python3", ["-I", "-c", `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("claims", sys.argv[1])
claims = importlib.util.module_from_spec(spec)
spec.loader.exec_module(claims)
claims.sets.terminal, claims.sets.session = lambda: None, lambda live: {"id": "s", "tool": "claude", "profile": "claude"}
claims.main(["list"])
`, join(app.home, "../skills/ship-check/scripts/claims.py")], { encoding: "utf8" }));
/** The claim that a sent prompt names, found as the session finds it. */
const named = (prompt) => {
  const [, place, id] = /claim (\d+) of the saved set (\S+)\./.exec(prompt);
  return listed().find(({ folder }) => basename(folder) === id)?.claims[place - 1].text;
};

const EACH = [shows(), ran(20), ran(5), ran(20, 3), ran(20, null), ran(20, null, { masked: true }), claim("Nobody looked")];
let homes = 0;
describe("the panel", () => {
  beforeEach(() => {
    const root = join(temp, `home ${++homes}`);
    Object.assign(app, { home: join(root, "herdr-app"), terminal: "t1", status: "idle", reply: work(), overlays: [], sent: [], runs: [], closed: [], stopped: 0, keyboard: null, view: { width: 400, height: 9000 }, props: null });
    mkdirSync(app.home, { recursive: true });
    for (const [from, to] of [["skills/ship-check/scripts/claims.py", "skills/ship-check/scripts/claims.py"], ["workbench-cli/helpers/workbench-sets.py", "bin/workbench-sets.py"]]) {
      mkdirSync(dirname(join(root, to)), { recursive: true });
      copyFileSync(new URL(from, repo), join(root, to));
    }
    series += 100;
    sends.clear();
  });

  test("the sections have one order: results, claims, files, activity, and what a click can start", async () => {
    save(1, { visuals: [picture(1)], claims: [shows()] });
    save(2, { ...OTHER, claims: [claim("Theirs")] });
    const view = await open({ work: work({ steps: [step(20, 21)] }) }), ids = draw(view).map(({ $id }) => $id);
    const places = ["check-tests", "check-pr", "claims", `claim-${idOf(1)}/1`, "claims-others", "files", "files-session", "activity", "step-step-20", "check-everything", "check-recipe"].map((id) => ids.indexOf(id));
    assert.ok(places.every((place, i) => place > (places[i - 1] ?? 0)), String(places));
    for (const id of ["claims", "files", "activity"]) assert.equal(find(view, id).$role, "heading");
    assert.equal(find(view, "claims").$accessibility_label, "Claims. 1 claim: 1 with evidence");
  });

  test("each claim has its state in words and in a color", async () => {
    save(1, { visuals: [picture(1)], claims: EACH });
    save(2, { ...OTHER, visuals: [picture(1), picture(2, { when: "before" })], claims: [shows(), shows(2), ran(20)] });
    const view = await open();
    click(view, "claims-others");
    for (const node of draw(view).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
    const mine = (place) => find(view, `claim-${idOf(1)}/${place}`);
    assert.equal(mine(4).$accessibility_label, "The tests pass. Failed with exit code 3 at 10:21. Command: npm test.");
    // The color repeats the words.
    const color = (place, words) => all(mine(place)).find((node) => node.$text_color && text(node).startsWith(words)).$text_color;
    assert.deepEqual([color(4, "Failed"), color(2, "Exit code 0"), color(3, "Exit code 0")], ["red", "muted", alarm({})]);
  });

  test("the claims of other sessions are folded and only to read", async () => {
    save(1, { claims: [ran(20)] });
    save(2, { ...OTHER, visuals: [picture(1)], claims: [shows(), ran(20, 1), claim("Theirs")] });
    const view = await open();
    assert.deepEqual(order(view), [`${idOf(1)}/1`]);
    assert.match(says(view, "claims-others"), /^Other sessions on this branch 3 · Show$/);
    click(view, "claims-others");
    assert.deepEqual(order(view).slice(1), [2, 3, 1].map((n) => `${idOf(2)}/${n}`));
    assert.deepEqual(draw(view).filter(({ $id }) => /^(ask|claim-step)-/.test($id)).map(({ $id }) => $id), [`claim-step-${idOf(1)}/1`], "no button of theirs asks this session or looks in its steps");
    click(view, `claim-picture-${idOf(2)}/1`);
    assert.deepEqual(app.overlays.map(({ props }) => props), [{ show: "picture", at: `${idOf(2)}/1` }]);
    click(view, "claims-others");
    assert.equal(order(view).length, 1);
  });

  test("a picture opens in the dialog, which says when it is replaced", async () => {
    save(1, { visuals: [picture(1)], claims: [shows()] });
    const view = await open();
    assert.ok(draw(view).some(({ $image }) => $image === `data/session-visuals/${idOf(1)}/1-thumb.png`));
    click(view, `claim-picture-${idOf(1)}/1`);
    const [{ mod, kind, props }] = app.overlays;
    assert.deepEqual([mod, kind, props], ["workbench-checks", "dialog", { show: "picture", at: `${idOf(1)}/1` }]);
    const large = await open({ props: { ...props, overlay: "o" } });
    assert.ok(draw(large).some(({ $image }) => $image === `data/session-visuals/${idOf(1)}/1.png`));
    assert.match(text(large.render(cx)), /^The table fits Screenshot at 10:20, after the last edit$/);
    assert.match(find(large, "viewer-picture").$accessibility_label, /Picture of “The table fits”/);
    press(large, "escape");
    large.close();
    assert.deepEqual([app.closed, app.runs], [["o"], [["workbench-checks.back"]]], "the panel gets the keyboard back");
    const gone = await open({ props: { show: "picture", at: `${idOf(9)}/1`, overlay: "o" } });
    assert.equal(says(gone, "viewer-note"), "A newer save replaced this picture.");
  });

  test("Show step opens the step with the evidence in Activity, below a filter too", async () => {
    const quiet = { id: "look", agent: "", kind: "image", at: at(20), end: at(20.5), state: "done", path: "/tmp/x.png" };
    const now = work({ steps: [step(18, 19), step(19, 19.5), quiet, step(30, 31, "step-30", { test: true, exit: 1, text: "npm test" })] });
    save(1, { visuals: [picture(1), picture(2, { source: "/tmp/nobody-looked.png" })], claims: [shows(), ran(30, 1), shows(2)] });
    const view = await open({ work: now });
    assert.equal(find(view, `claim-step-${idOf(1)}/3`), undefined, "no step has the file of the second picture");
    app.reply = { ...now, step: "step-30", output: { text: "1 failed\n" } };
    click(view, `claim-step-${idOf(1)}/2`);
    draw(view);
    await settle();
    assert.ok(find(view, "step-step-30").$selected && app.keyboard === view.handle);
    assert.match(says(view, "activity-step"), /\$ npm test 1 failed/);
    assert.equal(view.lines.chosen, "step-30");
    view.filter.show(cx, "table fits");
    draw(view);
    assert.deepEqual(order(view), [1, 3].map((n) => `${idOf(1)}/${n}`));
    click(view, `claim-step-${idOf(1)}/1`);
    assert.ok(find(view, "step-look").$selected && find(view, "step-group/step-18").$selected && !view.filter.open, "it opens the group, and ends the filter");
  });

  test("a click sends one prompt, with the number that the session sees", async () => {
    save(1, { visuals: [picture(1)], claims: EACH });
    const view = await open();
    assert.deepEqual(order(view).map((key) => key.split("/")[1]), ["4", "7", "3", "5", "6", "1", "2"]);
    click(view, `ask-${idOf(1)}/7`);
    click(view, `ask-${idOf(1)}/7`);
    click(view, `ask-${idOf(1)}/3`);
    await settle();
    assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", claimPrompt(idOf(1), 7)]]);
    assert.doesNotMatch(app.sent[0].at(-1), /[\r\n]/);
    assert.match(app.sent[0].at(-1), /ship-check skill.*`claims\.py list`/);
    assert.ok(!EACH.some(({ text }) => app.sent[0].at(-1).includes(text)) && !app.sent[0].at(-1).includes("npm test"));
    assert.equal(named(app.sent[0].at(-1)), "Nobody looked");
    assert.match(says(view, `claim-${idOf(1)}/3`), /Sent to the session/);
    // A newer save of the session has another ID, so the number names no other claim.
    rmSync(join(folder(), idOf(1)), { recursive: true });
    save(3, { claims: EACH.toReversed() });
    assert.equal(named(app.sent[0].at(-1)), undefined);
  });

  test("Ask to check refuses another profile with the same session ID", async () => {
    save(1, { claims: [claim("Mine")] });
    const view = await open(), ask = find(view, `ask-${idOf(1)}/1`);
    app.reply = work({ session: { ...work().session, profile: "claude-work" } });
    ask.$on_click({}, cx);
    await settle();
    assert.deepEqual(app.sent, []);
    assert.match(says(view), /Not sent/);
  });

  test("with no claims, one quiet row asks the session to save them", async () => {
    save(1, { ...OTHER, visuals: [picture(1)] });
    const view = await open();
    assert.match(says(view, "check-claims"), /^Claims None yet Asks the session to save what it claims, each with its evidence\. Save proof$/);
    assert.ok(!find(view, "claims") && !find(view, "claims-others"));
    app.status = "working";
    assert.ok(find(view, "claims-action").$disabled);
    assert.match(says(view, "check-claims"), /at work/);
    app.status = "idle";
    assert.match(find(view, "claims-action").$accessibility_label, /Clear your unsent text in the terminal first/);
    click(view, "claims-action");
    click(view, "claims-action");
    await settle();
    assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", PROOF_PROMPT]]);
    assert.match(PROOF_PROMPT, /ship-check skill/);
    assert.doesNotMatch(PROOF_PROMPT, /[\r\n]/);
  });

  test("a session on another machine has no claims here, and nobody asks for them", async () => {
    save(1, { claims: [claim("Mine")] });
    app.terminal = "box/t1";
    const view = await open({ key: JSON.stringify(["box/t1", TARGET.live]) });
    assert.match(says(view, "check-claims"), /^Claims Only for sessions on this Mac$/);
    assert.deepEqual([find(view, "claims-action"), order(view)], [undefined, []]);
  });

  test("the button is off, with the reason, by the rules of Checks", async () => {
    save(1, { claims: [claim("Mine")] });
    const view = await open(), ask = `ask-${idOf(1)}/1`;
    app.keyboard = view.handle;
    for (const [status, reason] of [["working", /at work/], ["blocked", /waits for your answer/], [undefined, /has ended/]]) {
      app.status = status;
      assert.ok(find(view, ask).$disabled, status);
      assert.match(find(view, ask).$accessibility_label, reason);
      assert.match(says(view, `claim-${idOf(1)}/1`), reason);
      view.lines.choose(ask);
      press(view, "enter");
    }
    await settle();
    assert.deepEqual(app.sent, []);
    app.status = "idle";
    assert.ok(!find(view, ask).$disabled);
  });

  test("the keyboard goes through the claims and their buttons", async () => {
    save(1, { visuals: [picture(1, { at: at(5) })], claims: [shows(), claim("B"), ran(20)] });
    const view = await open();
    app.keyboard = view.handle;
    const chosen = () => { draw(view); return view.lines.chosen.replace(idOf(1), ""); };
    const drawn = () => draw(view).filter((node) => node.$bg === "selected" && /^claim/.test(node.$id) || node.$border === 2).map((node) => node.$id.replace(idOf(1), ""));
    view.lines.choose(`${idOf(1)}/2`);
    assert.deepEqual(drawn(), ["claim-/2"]);
    press(view, "enter", "down");
    assert.deepEqual([chosen(), drawn()], ["ask-/2", ["ask-/2"]]);
    press(view, "down", "enter");
    assert.deepEqual([chosen(), app.overlays.length], ["/1", 1]);
    press(view, "down", "down", "down");
    assert.equal(chosen(), "claim-step-/3", "its run has a step");
    press(view, "up", "up", "space");
    await settle();
    assert.deepEqual([chosen(), app.sent.map((args) => args.at(-1))], ["ask-/1", [claimPrompt(idOf(1), 1)]]);
    // The choice stays on its claim when the order changes.
    store.work = work({ files: [{ ...EDITED, last: at(50) }], checkouts: [{ ...CHECKOUT, last: at(50) }] });
    store.version++;
    assert.equal(chosen(), "ask-/1");
    app.keyboard = null; // a button in the panel has it, and presses itself
    const { stopped } = app;
    press(view, "enter", "x");
    assert.deepEqual([app.stopped, drawn(), app.sent.length], [stopped, [], 1]);
  });

  test("many claims of a branch draw in parts", async () => {
    for (let n = 1; n <= 5; n++) save(n, { session: { tool: "claude", profile: "claude", id: `${n}` }, claims: Array.from({ length: 12 }, (_, i) => claim(`${n}.${i}`)) });
    const view = await open();
    click(view, "claims-others");
    assert.equal(order(view).length, 24);
    assert.equal(says(view, "claims-more-button"), "Show 24 more");
    app.keyboard = view.handle;
    view.lines.choose("claims-more");
    press(view, "enter");
    click(view, "claims-more-button");
    assert.deepEqual([order(view).length, find(view, "claims-more-button")], [60, undefined]);
  });

  test("the search looks at the claims, also at those in the fold", async () => {
    save(1, { claims: [claim("The table fits"), ran(20)] });
    save(2, { ...OTHER, claims: [claim("The table is fast"), claim("The export works")] });
    const view = await open();
    view.filter.show(cx, "table");
    assert.deepEqual([order(view), says(view, "claims"), says(view, "claims-others")], [[`${idOf(1)}/1`, `${idOf(2)}/1`], "Claims 1 found", "Other sessions on this branch 1 found"]);
    view.filter.show(cx, "npm");
    assert.deepEqual(order(view), [`${idOf(1)}/2`], "the command counts too");
    assert.equal(find(view, "check-claims"), undefined);
  });
});
