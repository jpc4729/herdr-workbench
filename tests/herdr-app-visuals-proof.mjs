#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { claimPrompt } from "../herdr-app/mods/repo-checks/prompts.js";
import { proofs } from "../herdr-app/mods/repo-visuals/claims.js";
import { look, readSet } from "../herdr-app/mods/repo-visuals/sets.js";
import { drawsAsHerdr, takeKeyboard } from "./fake-keyboard.mjs";

const repo = new URL("../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. The last edit is at 10:10. */
const at = (n) => T + n * 60_000;
let cases = 0;

/** Each case of the panel has its own IDs, because the panel keeps the sets that it read. */
let series = 0;
/** A set as visuals.py saves it. A higher `n` is newer. */
const idOf = (n) => `${1700000000000 + series + n}-${"ab".repeat(8)}`;
const NAMES = ["set.json", ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`${n}.png`, `${n}-thumb.png`])];
const picture = (n, more = {}) => ({ kind: "picture", when: "after", label: `${n}`, caption: `Caption ${n}`, at: at(20), files: [], source: "/tmp/x.png", image: `${n}.png`, thumb: `${n}-thumb.png`, width: 1024, height: 640, ...more });
const flow = { kind: "flow", when: "after", label: "flow", caption: "A flow", at: at(20), files: [], boxes: [{ name: "A", state: "new", column: 1, row: 1, file: null }], arrows: [] };
const run = (start, exit = 0, more = {}) => ({ step: `step-${start}`, agent: "", folder: "/repo", here: true, at: at(start), end: at(start + 1), exit, masked: false, ...more });
const claim = (text, more = {}) => ({ text, visual: null, command: null, run: null, ...more });
const ran = (start, exit, more) => claim("The tests pass", { command: "npm test", run: run(start, exit, more) });
const shows = (visual = 1) => claim("The table fits", { visual });
const OTHER = { session: { tool: "claude", profile: "claude", id: "other" } };
const set = (more = {}) => ({ schema: 1, at: at(30), session: { tool: "claude", profile: "claude", id: "s" }, repo: "/repo/.git", checkout: "/repo", branch: "feat/x", commit: "a".repeat(40), visuals: [], claims: [], ...more });
const read = (n, more, names = NAMES) => readSet(idOf(n), JSON.stringify(set(more)), names);

const TARGET = { name: "Invoices", title: "", terminal: "t1", machine: "", status: "idle", live: { tool: "claude", pid: 72, cwd: "/repo" } };
const EDITED = { path: "/repo/a.js", checkout: "/repo", added: 3, removed: 1, last: at(10) }, CHECKOUT = { path: "/repo", files: 1, added: 3, removed: 1, last: at(10) };
const work = (more = {}) => ({ status: "ok", session: { id: "s", tool: "claude", profile: "claude", start: at(0), end: at(40) }, steps: [], agents: [], tests: [], cut: { steps: 0, files: 0 }, files: [EDITED], checkouts: [CHECKOUT], ...more });
const changed = (path, n) => ({ path, added: 3, removed: 1, changed: at(n) });
const tree = (more = {}) => ({ root: "/repo", repo: "/repo/.git", head: "a".repeat(40), ref: "refs/heads/feat/x", files: [changed("a.js", 10)], ...more });
const proven = (sets, more = {}, scope = "session") => proofs(look({ sets, failed: false }, { target: TARGET, work: work(), tree: tree(), ...more }, scope), scope, at(59));
const step = (start, end, id = `step-${start}`) => ({ id, agent: "", kind: "command", at: at(start), end: at(end), state: "done" });

// ---- The rules -------------------------------------------------------------

/** Name, the claim, state, the words, the details, more of the set, more of the session. */
const STATES = [
  ["a picture from after the last edit", shows(), "attached", "Screenshot at 10:20, after the last edit", []],
  ["a picture from before it", shows(), "old", "Screenshot at 10:05, older than the last edit", ["The last edit was at 10:10."], { visuals: [picture(1, { at: at(5) })] }],
  ["a picture as late as the edit", shows(), "old", "Screenshot at 10:10, older than the last edit", ["The last edit was at 10:10."], { visuals: [picture(1, { at: at(10) })] }],
  ["a picture of the state before the change", shows(), "old", "Screenshot at 10:20, from before the change", [], { visuals: [picture(1, { when: "before" })] }],
  ["a damaged picture", shows(), "none", "No evidence. The list of the pictures is damaged.", [], { visuals: [null, picture(2)] }],
  ["a picture with no file", shows(), "none", "No evidence. The file of the picture is missing.", [], { visuals: [picture(1, { image: "gone.png" })] }],
  ["a diagram", shows(), "none", "No evidence. A diagram shows only what the agent says.", [], { visuals: [flow] }],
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
  // D21: a run counts only in the checkout of the claim.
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
for (const [name, one, state, status, details, more, session] of STATES) {
  const [proof] = proven([read(1, { visuals: [picture(1)], claims: [one], ...more })], session).claims;
  assert.deepEqual([proof.state, proof.status, proof.details], [state, status, details], name);
  // Only evidence that is known to be current needs no check.
  assert.deepEqual([proof.ask, proof.block], [state !== "attached", ""], name);
  cases++;
}

const RULES = {
  "the summary counts each state, and a damaged run loses its claim": () => {
    assert.equal(proven([read(1, { claims: [ran(20, 0, { folder: null, here: false }), ran(20)] })]).summary, "2 claims: 1 with evidence, 1 from an unknown folder");
    assert.equal(read(1, { claims: [ran(20, 0, { folder: "cli" })] }).lost.claims, 1, "a folder is a whole path");
    assert.equal(read(1, { claims: [ran(20, 0, { here: "yes" })] }).lost.claims, 1);
    assert.equal(proven([read(1, { claims: [claim("A")] })]).summary, "1 claim: 1 without evidence");
  },
  "a damaged claim is counted, and the others keep their numbers": () => {
    const { claims, notes } = proven([read(1, { claims: [null, claim("B"), claim("")] })]);
    assert.deepEqual([claims.map(({ place }) => place), notes], [[2], ["2 claims cannot be shown, because the list is damaged."]]);
  },
  "PR shows the claims of all sessions, and only the shown session can be asked": () => {
    const sets = [read(3, { ...OTHER, visuals: [picture(1)], claims: [shows(), ran(20, 1), ran(5)] }), read(2, { claims: [claim("Mine")] }), read(1, { branch: "main", claims: [claim("Elsewhere")] })];
    const { claims } = proven(sets, {}, "pr");
    assert.deepEqual(claims.map(({ text, state, block }) => [text, state, Boolean(block)]), [["The tests pass", "failed", true], ["Mine", "none", false], ["The tests pass", "old", true], ["The table fits", "undated", true]]);
    assert.deepEqual([claims[0].block, claims[3].status], ["Another session made this claim, so ask there.", "Screenshot at 10:20. The last edit is unknown."]);
    assert.deepEqual(proven(sets).claims.map(({ text }) => text), ["Mine"]);
    // An ID is the ID of one tool.
    assert.ok(proven([read(1, { session: { tool: "codex", profile: "codex", id: "s" }, claims: [claim("x")] })], {}, "pr").claims[0].block);
    assert.ok(proven([read(1, { session: { tool: "claude", profile: "claude-work", id: "s" }, claims: [claim("x")] })], {}, "pr").claims[0].block);
  },
  "with no claims there is a short reason": () => {
    const why = (sets, more, scope) => { const { claims, why } = proven(sets, more, scope); assert.deepEqual(claims, []); return why; };
    assert.equal(why([]), "This session has no claims yet.");
    assert.equal(why([read(1, { visuals: [picture(1)] })]), "This session has no claims yet.");
    assert.equal(why([], {}, "pr"), "No session has saved claims of this branch.");
    assert.equal(why([read(1, { claims: [null] })]), "The saved claims cannot be shown.");
    assert.equal(why([read(1, { schema: 2 })]), "The saved claims cannot be shown.");
    assert.match(why([], { target: null }), /no agent/);
    assert.match(why([], { work: null }), /Reading the session/);
    assert.match(why([], { tree: null }, "pr"), /Git checkout/);
  },
};
for (const [name, fn] of Object.entries(RULES)) {
  try { fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}

// ---- The panel, with real saved sets and a session that was read -----------

const app = globalThis.proofApp = {};
const host = `
  const app = globalThis.proofApp;
  import { existsSync, readFileSync, readdirSync } from "node:fs";
  // Read synchronously so a slow disk cannot outlast the timer in settle().
  export const readdir = async (path, options) => readdirSync(path, options);
  export const exists = async (path) => existsSync(path);
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, Button = { new: (id) => element(id) }, svg = () => element(), image = (path) => element().image(path), PathBuilder = {};
  export const ScrollHandle = { new: () => ({ scroll_to_item: (at) => { app.scrolled = at; }, release() {} }) };
  export const theme = () => ({ foreground: "ink", muted: "muted", selected: "selected", ansi1: "red", ansi3: "yellow" }), checking = () => false, settings = () => ({ zoom: 1, dark: true }), home = () => "/home/me", appHome = () => app.home;
  export const shared = () => null, setShared = () => {}, layout = () => ({ id: "visuals" }), nextCommand = () => new Promise((resolve) => { app.send = resolve; }), props = () => null, run = () => {};
  export const openOverlay = ({ props }) => { app.overlays.push(props); }, closeOverlay = () => {};
  export const readTextFile = async (path) => readFileSync(path, "utf8"), watchFolder = () => Object.assign(Promise.resolve(), { cancel() {} });
  export const spaces = () => [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }];
  export const panes = () => [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: "/repo", title: "Invoices", name: null, status: app.status, program: { key: "claude", name: "Claude Code", shell: false } }];
  export const terminals = () => [{ address: "t1", foreground: { pid: 72 } }], agents = () => [{ address: "t1", since: 1, status: app.status }], machines = () => [{ name: null, layout: "ready" }];
  export const hc = async (args) => { app.sent.push(args); return { code: 0 }; }, focused = () => null, window = () => ({ visible: true });
  export const exec = async (command, [request]) => {
    if (!command.endsWith("/workbench-search") || JSON.parse(request).op !== "work") throw Error("unexpected read");
    return { code: 0, stdout: JSON.stringify(app.reply) };
  };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) || name === "fs/promises" && ctx.parentURL?.startsWith(mods.href)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
globalThis.window = { viewport_size: () => ({ width: 1440, height: 900 }) };
const { default: Panel } = await import(new URL("repo-visuals/main.js", mods));
drawsAsHerdr(Panel);
const { alarm } = await import(new URL("repo-checks/parts.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")], sends = globalThis[Symbol.for("workbench-checks.sends.v1")];

const temp = realpathSync(mkdtempSync(join(tmpdir(), "proof-")));
process.on("exit", () => rmSync(temp, { recursive: true }));
Date.now = () => at(59);
const cx = {
  notify() {}, stop_propagation() { app.stopped++; }, sleep: () => new Promise(() => {}), timer: { every() {}, after: () => ({ cancel() {} }) },
  focus_handle: () => ({ focus() { takeKeyboard(); app.keyboard = this; }, is_focused() { return app.keyboard === this; }, release() {} }),
  spawn(fn) { void fn(cx); return { is_done: () => false, cancel() {} }; },
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const draw = (view) => all(view.render(cx));
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "visuals-proof") => text(find(view, id));
const click = (view, id) => { const node = find(view, id); assert.ok(node, id); if (!node.$disabled) node.$on_click({}, cx); };
const press = (view, ...keys) => { for (const key of keys) view.render(cx).$on_key_down({ key }, cx); };
const order = (view) => draw(view).filter((node) => /^claim-\d/.test(node.$id)).map((node) => node.$id.replace(/^claim-/, ""));

const folder = () => join(app.home, "data/session-visuals");
function save(n, more) {
  mkdirSync(join(folder(), idOf(n)), { recursive: true });
  for (const name of NAMES) writeFileSync(join(folder(), idOf(n), name), name === "set.json" ? JSON.stringify(set(more)) : "");
}
/** The panel on the Proof tab, with the session already read. */
async function open(more = {}) {
  Object.assign(store, { key: JSON.stringify(["t1", TARGET.live]), work: work(), tree: tree(), task: null, nextAt: Infinity, ...more });
  store.version++;
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await settle();
  click(view, "visuals-tab-proof");
  return view;
}
/** What `visuals.py list` gives to the shown session. */
const listed = () => JSON.parse(execFileSync("python3", ["-I", "-c", `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("visuals", sys.argv[1])
visuals = importlib.util.module_from_spec(spec)
spec.loader.exec_module(visuals)
visuals.terminal, visuals.session = lambda: None, lambda live: {"id": "s", "tool": "claude", "profile": "claude"}
visuals.main(["list"])
`, join(app.home, "../skills/demo/scripts/visuals.py")], { encoding: "utf8" }));
/** The claim that a sent prompt names, found as the session finds it. */
const named = (prompt) => {
  const [, place, id] = /claim (\d+) of the saved set (\S+)\./.exec(prompt);
  return listed().find(({ folder }) => basename(folder) === id)?.claims[place - 1].text;
};

const EACH = [shows(), ran(20), ran(5), ran(20, 3), ran(20, null), ran(20, null, { masked: true }), claim("Nobody looked")];
let homes = 0;
const PANEL = {
  "C47: each claim has its state in words and in a color": async () => {
    save(1, { visuals: [picture(1)], claims: EACH });
    save(2, { ...OTHER, visuals: [picture(1), picture(2, { when: "before" })], claims: [shows(), shows(2), ran(20)] });
    const view = await open();
    for (const scope of ["session", "pr"]) {
      click(view, `visuals-scope-${scope}`);
      for (const node of draw(view).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
    }
    const mine = (place) => find(view, `claim-${idOf(1)}/${place}`);
    assert.equal(mine(4).$accessibility_label, "The tests pass. Failed with exit code 3 at 10:21. Command: npm test.");
    // The color repeats the words.
    const color = (place, words) => all(mine(place)).find((node) => node.$text_color && text(node).startsWith(words)).$text_color;
    assert.deepEqual([color(4, "Failed"), color(2, "Exit code 0"), color(3, "Exit code 0")], ["red", "muted", alarm({})]);
  },
  "a picture opens large, in the scope of the panel": async () => {
    save(1, { visuals: [picture(1)], claims: [shows()] });
    const view = await open();
    assert.ok(draw(view).some(({ $image }) => $image === `data/session-visuals/${idOf(1)}/1-thumb.png`));
    click(view, `claim-picture-${idOf(1)}/1`);
    click(view, "visuals-scope-pr");
    click(view, `claim-open-${idOf(1)}/1`);
    assert.deepEqual(app.overlays, ["session", "pr"].map((scope) => ({ tab: "pictures", scope, at: `${idOf(1)}/1` })));
  },
  "a diagram has a small drawing, and opens large": async () => {
    save(1, { visuals: [flow], claims: [shows()] });
    const view = await open(), preview = find(view, `claim-picture-${idOf(1)}/1`);
    assert.ok(all(preview).some(({ $absolute, $border_color }) => $absolute && $border_color), "it has the box");
    click(view, `claim-picture-${idOf(1)}/1`);
    assert.deepEqual(app.overlays.map(({ at }) => at), [`${idOf(1)}/1`]);
  },
  "Show step is there only for a step of the shown session": async () => {
    save(1, { claims: [ran(20)] });
    save(2, { ...OTHER, claims: [ran(20)] });
    const view = await open();
    click(view, "visuals-scope-pr");
    assert.deepEqual([1, 2].map((n) => Boolean(find(view, `claim-step-${idOf(n)}/1`))), [true, false]);
  },
  "C48: a click sends one prompt, with the number that the session sees": async () => {
    save(1, { visuals: [picture(1)], claims: EACH });
    save(2, { branch: "main", claims: [claim("Of another branch")] });
    const view = await open();
    click(view, "visuals-scope-pr");
    assert.deepEqual(order(view).map((key) => key.split("/")[1]), ["4", "7", "3", "5", "6", "1", "2"]);
    click(view, `ask-${idOf(1)}/7`);
    click(view, `ask-${idOf(1)}/7`);
    click(view, `ask-${idOf(1)}/3`);
    await settle();
    assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", claimPrompt(idOf(1), 7)]]);
    assert.doesNotMatch(app.sent[0].at(-1), /[\r\n]/);
    assert.ok(!EACH.some(({ text }) => app.sent[0].at(-1).includes(text)) && !app.sent[0].at(-1).includes("npm test"));
    assert.equal(named(app.sent[0].at(-1)), "Nobody looked");
    assert.match(says(view, `claim-${idOf(1)}/3`), /Sent to the session/);
    // A newer save of the session has another ID, so the number names no other claim.
    rmSync(join(folder(), idOf(1)), { recursive: true });
    save(3, { claims: EACH.toReversed() });
    assert.equal(named(app.sent[0].at(-1)), undefined);
  },
  "C48: Ask to check refuses another profile with the same session ID": async () => {
    save(1, { claims: [claim("Mine")] });
    const view = await open(), ask = find(view, "ask-" + idOf(1) + "/1");
    app.reply.session.profile = "claude-work";
    ask.$on_click({}, cx);
    await settle();
    assert.deepEqual(app.sent, []);
    assert.match(says(view), /Not sent/);
  },
  "C48: the button is off, with the reason, by the rules of Checks": async () => {
    save(1, { claims: [claim("Mine")] });
    save(2, { ...OTHER, claims: [claim("Of the other one")] });
    const view = await open(), ask = `ask-${idOf(1)}/1`, other = `ask-${idOf(2)}/1`;
    click(view, "visuals-scope-pr");
    for (const [status, reason] of [["working", /at work/], ["blocked", /waits for your answer/], [undefined, /has ended/]]) {
      app.status = status;
      assert.ok(find(view, ask).$disabled, status);
      assert.match(find(view, ask).$accessibility_label, reason);
      assert.match(says(view, `claim-${idOf(1)}/1`), reason);
      press(view, "home", "down", "enter", "down", "down", "enter");
    }
    app.status = "idle";
    assert.ok(!find(view, ask).$disabled && find(view, other).$disabled);
    assert.match(says(view, `claim-${idOf(2)}/1`), /Another session made this claim, so ask there\./);
    press(view, "home", "down", "enter");
    await settle();
    assert.deepEqual(app.sent, [], "nothing asks this session about a claim that it does not have");
  },
  "the keyboard goes through the claims and their buttons": async () => {
    save(1, { visuals: [picture(1, { at: at(5) })], claims: [shows(), claim("B"), ran(20)] });
    const view = await open();
    assert.equal(app.keyboard, view.handle, "after a click on the tab, the panel has it");
    const chosen = () => draw(view).filter((node) => node.$bg === "selected" && /^claim/.test(node.$id) || node.$border === 2).map((node) => node.$id.replace(idOf(1), ""));
    assert.deepEqual(chosen(), ["claim-/2"]);
    press(view, "enter", "down");
    assert.deepEqual([chosen(), app.scrolled], [["ask-/2"], 1]);
    press(view, "down", "enter");
    assert.deepEqual([chosen(), app.overlays.length, app.scrolled], [["claim-/1"], 1, 2]);
    press(view, "end");
    assert.deepEqual([chosen(), app.scrolled], [["claim-step-/3"], 3], "its run has a step");
    press(view, "down", "up", "up", "space");
    await settle();
    assert.deepEqual([chosen(), app.sent], [["ask-/1"], [["send", "--if", "idle", "--", "t1", claimPrompt(idOf(1), 1)]]]);
    // The choice stays on its claim when the order changes.
    store.work = work({ files: [], checkouts: [] });
    store.tree = tree({ files: [] });
    store.version++;
    press(view, "home", "down");
    store.work = work({ files: [{ ...EDITED, last: at(50) }], checkouts: [{ ...CHECKOUT, last: at(50) }] });
    store.version++;
    assert.deepEqual(chosen(), ["ask-/2"]);
    app.keyboard = null; // a button in the panel has it, and presses itself
    const { stopped } = app;
    press(view, "enter", "x");
    assert.deepEqual([app.stopped, chosen(), app.sent.length], [stopped, [], 1]);
  },
  "many claims of a branch draw in parts": async () => {
    for (let n = 1; n <= 5; n++) save(n, { session: { tool: "claude", profile: "claude", id: `${n}` }, claims: Array.from({ length: 12 }, (_, i) => claim(`${n}.${i}`)) });
    const view = await open();
    click(view, "visuals-scope-pr");
    assert.equal(order(view).length, 24);
    assert.match(says(view, "proof-summary"), /^60 claims: 60 without evidence/);
    click(view, "proof-more");
    press(view, "end", "enter");
    assert.deepEqual([order(view).length, find(view, "proof-more")], [60, undefined]);
  },
  "with no claims there is one short message": async () => {
    save(1, { visuals: [picture(1)] });
    const view = await open();
    assert.equal(says(view), "This session has no claims yet.");
    press(view, "down", "enter");
    assert.deepEqual(app.sent, []);
  },
  "a very long command has one short line": async () => {
    save(1, { claims: [claim("x".repeat(160), { command: `npm test\n${"y".repeat(19_000)}`, run: run(20) })] });
    const view = await open(), shown = says(view, `claim-${idOf(1)}/1`);
    assert.ok(shown.includes("x".repeat(160)) && shown.length < 400);
  },
};
for (const [name, fn] of Object.entries(PANEL)) {
  const root = join(temp, `home ${++homes}`);
  Object.assign(app, { home: join(root, "herdr-app"), status: "idle", reply: work(), overlays: [], sent: [], stopped: 0, keyboard: null, scrolled: null });
  mkdirSync(app.home, { recursive: true });
  mkdirSync(join(root, "skills/demo/scripts"), { recursive: true });
  copyFileSync(new URL("skills/my-skills/demo/scripts/visuals.py", repo), join(root, "skills/demo/scripts/visuals.py"));
  series += 100;
  sends.clear();
  try { await fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}
console.log(`herdr-app Proof: ${cases} cases passed`);
process.exit(0);
