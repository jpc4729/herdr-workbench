#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { all, find, text } from "../../../support/herdr.mjs";
import { NONE, OPEN, noUsage, ready, sample, setup, tick } from "../support/host.mjs";

const { openInsights } = await import("../../../../../herdr-app/shared/window/insights.js");
const { SessionLinks } = await import("../../../../../herdr-app/mods/prompt-insights/data/usage.js");

// Overview, Usage and Work show the numbers of workbench-insights.py. These are literal
// replies in the form of its docstring.
const numbers = (values) => ({ ...NONE, ...values });
const row = (name, values, previous = {}) => ({ name, ...numbers(values), previous: numbers(previous) });
const day = (i) => new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10);
const look = (tool, profile, id, title, reasons) => ({ tool, profile, id, title, project: "me/aspen", last: "2026-12-20T12:00:00.000Z", reasons });
const REPORT = {
  version: 1, refreshed: Math.floor(Date.now() / 1000) - 7200, unread: 0, first_day: "2026-09-01",
  period: { from: "2026-11-26", to: "2026-12-25", days: 30 }, previous: { from: "2026-10-27", to: "2026-11-25", days: 30 },
  filter: { project: null, tool: null }, projects: ["me/aspen", ".dotfiles"],
  folders: { "me/aspen": ["/src/me/aspen/main", "/src/me/aspen/fix"], ".dotfiles": ["/home/.dotfiles"] },
  total: numbers({ requests: 900, input: 100e6, cache_read: 910e6, cache_write: 90e6, output: 140e6, calls: 1000, failed: 40, sessions: 100, turns: 500,
    interruptions: 20, compactions: 50, corrections: 42, features: 31, fixed: 7 }),
  previous_total: numbers({ cache_read: 1000e6, output: 50e6 }),
  days: Array.from({ length: 30 }, (_, i) => ({ day: day(i), ...numbers({ output: i === 29 ? 0 : i * 1e6, sessions: 90 }) })),
  by: {
    tool: [row("claude", { output: 900e6, turns: 300, corrections: 42, calls: 600, failed: 30, features: 31, fixed: 7 }, { output: 700e6, turns: 100, corrections: 18 }),
      row("codex", { output: 340e6, turns: 200, calls: 400, failed: 10 }, { output: 350e6 })],
    project: [row("me/aspen", { output: 800e6, calls: 400, failed: 36, turns: 100, interruptions: 14, sessions: 20, compactions: 32, features: 12, fixed: 4 }, { output: 400e6 }),
      row(".dotfiles", { output: 440e6, calls: 600, failed: 4, turns: 400, interruptions: 6, sessions: 80, compactions: 18, features: 19, fixed: 3 }, { output: 650e6 })],
    model: [row("claude-opus-5-6", { output: 900e6, calls: 600, failed: 30, turns: 300, sessions: 60 }, { output: 850e6 }),
      row("gpt-6.3-astra", { output: 340e6, calls: 400, failed: 10, turns: 200, sessions: 40 }, { output: 200e6 })],
    effort: [row("xhigh", { output: 930e6 }), row("high", { output: 310e6 })],
    role: [row("subagent", { output: 793.6e6 }, { output: 525e6 }), row("you", { output: 446.4e6 }, { output: 525e6 })],
  },
  sessions: [
    look("claude", "claude-regular", "11111111-1111-4111-8111-111111111111", "Backtest keeps timing out", [{ kind: "failed", count: 22 }, { kind: "interruptions", count: 1 }]),
    look("codex", "codex", "22222222-2222-4222-8222-222222222222", null, [{ kind: "compactions", count: 5 }]),
    ...Array.from({ length: 5 }, (_, i) => look("codex", "codex", "33333333-3333-4333-8333-33333333333" + i, null, [{ kind: "corrections", count: 3 }])),
  ],
};
const usage = (patch = {}) => ([op]) => op === "refresh" ? { through: "2026-12-25", unread: 0 } : { ...REPORT, ...patch };
/** @param {object} [options] */
const reports = (options = {}, opening = null, read = sample) => setup(read, opening, options.machines, { helper: usage(), start: "overview", ...options });
const labels = (root) => all(root).map((el) => el.$accessibility_label).filter(Boolean);
const flag = (args, name) => args[args.indexOf(name) + 1];

const saved = {
  machine: "", sourceKey: "codex:fixture", key: JSON.stringify(["", "codex:fixture"]),
  id: "fixture", name: "Saved session", tool: "codex", profile: "codex", cwd: "/repo", sessionRevision: "rev",
  role: "user", at: 0, count: 1, anchor: "a", turn: "u", byte: 500, time: Date.now() - 60000,
};

test("a new hit opens in the tab that is already there, and Back returns to its search", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  await s.command("work");
  s.app.panes = [{ mod: "workbench-prompt-insights", tab: 7, pane: 9 }];
  openInsights({ hit: saved, caller: "popup", restore: { query: "bold" } });
  assert.deepEqual(s.app.actions.splice(0), [["tab.select", { id: 7 }], ["pane.focus", { pane: 9 }]]);
  s.draw();
  await tick();
  assert.equal(s.app.shared[OPEN], null);
  assert.ok(find(s.draw(), "reader"));
  s.press("escape");
  assert.equal(s.app.actions.length, 1);
  assert.deepEqual([s.app.actions[0].mod, s.app.actions[0].props], ["workbench-start", { step: "search", restore: { query: "bold" } }]);
  assert.ok(find(s.draw(), "refresh"), "the tab stays open");
  for (let i = 0; i < 3; i++) s.press("escape");
  assert.equal(s.app.actions.length, 1, "the hit is not opened again");
});

test("the saved numbers show at once, and only an opening or Refresh starts a refresh", async () => {
  const slow = Promise.withResolvers();
  let refreshes = 0;
  const s = reports({ helper: (args) => args[0] === "refresh" ? (refreshes++, slow.promise) : REPORT });
  await tick();
  assert.match(text(s.resize(1040)), /1\.24B.*tokens in 30 days/);
  assert.match(text(find(s.draw(), "footer-status")), /Updating…/);
  assert.equal(refreshes, 1);
  slow.resolve({ through: "2026-12-25", unread: 0 });
  await tick();
  assert.match(text(find(s.draw(), "footer-status")), /^Updated 2 h ago/);
  for (const place of ["usage", "work", "prompts", "overview"]) await s.command(place);
  await s.pick("days", "Last 7 days");
  assert.equal(refreshes, 1);
  await s.activate("refresh");
  assert.equal(refreshes, 2);
  s.app.panes = [{ mod: "workbench-prompt-insights", tab: 7, pane: 9 }];
  openInsights();
  s.draw();
  await tick();
  assert.equal(refreshes, 3);
  assert.deepEqual([...new Set(s.app.helper.map(([op]) => op))], ["report", "refresh"]);
});

test("a failed refresh keeps the numbers and shows its reason", async () => {
  const s = reports({ helper: ([op]) => op === "refresh" ? { stderr: "The Workbench usage report is unavailable.\n" } : REPORT });
  await tick();
  const root = s.resize(1040);
  assert.match(text(root), /Cannot update the usage The Workbench usage report is unavailable\. .*last update, 2 h ago\. Try again.*1\.24B/);
  const refreshes = () => s.app.helper.filter(([op]) => op === "refresh").length, before = refreshes();
  await s.activate("report-retry");
  assert.equal(refreshes(), before + 1);
});

test("the first run, no use, an empty period, a failed read and a wrong version have their own text", async () => {
  const slow = Promise.withResolvers();
  const first = reports({ helper: (args) => args[0] === "refresh" ? slow.promise : noUsage(args) });
  assert.match(text(first.draw()), /Loading usage…/);
  await tick();
  assert.match(text(first.draw()), /for the first time….*half a minute/);
  assert.ok(all(first.draw()).some((el) => el.$spin), "a long wait has a spinner");
  slow.resolve({ through: "2026-12-25", unread: 0 });
  await tick();
  assert.match(text(first.draw()), /No usage is saved yet.*Read sessions/);
  const count = first.app.helper.length;
  await first.activate("read-sessions");
  assert.deepEqual(first.app.helper[count], ["refresh"]);
  const broken = reports({ helper: (args) => args[0] === "refresh" ? { stderr: "No transcripts.\n" } : noUsage(args) });
  await tick();
  assert.match(text(broken.draw()), /Cannot read the sessions No transcripts\. Try again/);
  for (const [helper, expected] of [
    [usage({ refreshed: 1, first_day: null, total: NONE }), /No usage yet/],
    [usage({ total: NONE }), /Nothing in this period/],
    [() => ({ stderr: "The saved totals are damaged." }), /Cannot read the usage The saved totals are damaged\. Try again/],
    [usage({ version: 2 }), /different versions\. Update both with the Workbench installer\./],
  ]) {
    const s = reports({ helper });
    await tick();
    for (const place of ["overview", "usage", "work"]) {
      await s.command(place);
      assert.match(text(s.draw()), expected);
      assert.doesNotMatch(text(s.draw()), /NaN|undefined|null|Infinity/);
    }
  }
});

test("period, project and tool stay the same in the four sections", async () => {
  const s = reports({}, null);
  await tick();
  s.resize(1040);
  assert.match(text(await s.activate("project")), /All projects.*me\/aspen.*\.dotfiles/);
  await s.activate("project");
  await s.pick("project", "me/aspen");
  await s.pick("days", "Last 7 days");
  await s.pick("tool", "Claude Code");
  assert.deepEqual(s.app.helper.at(-1), ["report", "--days", "7", "--tool", "claude", "--project=me/aspen"]);
  for (const place of ["overview", "usage", "work", "prompts"]) {
    const root = await s.command(place);
    assert.deepEqual(["days", "project", "tool"].map((id) => text(find(root, id)).trim()), ["Last 7 days", "me/aspen", "Claude Code"], place);
  }
  // The prompt index gets all folders of the project, and one for an older helper.
  const query = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([query.projects, query.project, query.tool, query.to - query.from],
    [["/src/me/aspen/main", "/src/me/aspen/fix"], "/src/me/aspen/main", "claude", 7 * 86400000]);
  assert.equal(query.on, null);
  await s.pick("project", "All projects");
  const all = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([all.projects, all.project], [undefined, ""]);
  assert.equal(s.view.model.scope.machine, "*", "the machine filter comes back");
  assert.ok(!s.app.helper.at(-1).some((arg) => arg.startsWith("--project")));
});

test("a project without a known folder shows a reason and no prompts of other projects", async () => {
  // The index gives nothing for a folder that it does not have.
  const s = reports({ helper: usage({ folders: undefined }) }, null, (input, on) => {
    const reply = sample(input, on);
    return input.project ? { ...reply, rows: [], next: null, counts: { prompts: 0, sessions: 0, projects: 0 }, tools: {} } : reply;
  });
  await tick();
  s.resize(1040);
  await s.pick("project", ".dotfiles");
  const root = await s.command("prompts");
  assert.match(text(root), /No prompts to show.*The folder of \.dotfiles is not known/);
  const query = s.app.calls.filter((c) => c.op === "insights").at(-1);
  assert.deepEqual([query.project, query.projects], [".dotfiles", undefined]);
  await s.activate("all-projects");
  assert.equal(s.view.model.scope.project, "");
});

test("a folder chosen in Prompts gives the usage of its project, or says why there is none", async () => {
  const s = reports({ machines: [ready(null), ready("studio")] });
  await tick();
  s.resize(1040);
  const choose = async (path, label) => {
    await s.command("prompts");
    await s.activate("project");
    s.view.picker.input.type(path, s.cx);
    const row = all(s.draw()).find((el) => /^item-/.test(el.$id) && el.$accessibility_label?.startsWith(label));
    await s.click(row.$id);
    return s.command("usage");
  };
  assert.match(text(await choose("/src/me/aspen/fix", "fix · This Mac")), /on this Mac, all folders of me\/aspen/);
  assert.equal(s.app.helper.at(-1).at(-1), "--project=me/aspen");
  assert.match(text(await choose("/elsewhere", "elsewhere · This Mac")), /No usage is saved for this folder/);
  await s.command("prompts");
  await s.pick("machine", "All machines");
  assert.match(text(await choose("/src/me/aspen/fix", "fix · studio")), /This project is on studio\. Usage is saved for this Mac only/);
});

test("Grok and all dates give plain usage states and valid helper arguments", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  await s.pick("days", "All dates");
  const args = s.app.helper.at(-1);
  assert.equal(flag(args, "--from"), "2026-09-01");
  assert.equal(flag(args, "--to"), REPORT.period.to, "the last day of the helper, not of this Mac");
  assert.doesNotMatch(text(s.draw()), /days before/);
  const count = s.app.helper.length;
  assert.match(text(await s.pick("tool", "Grok")), /saved for Claude Code and Codex only/);
  assert.equal(s.app.helper.length, count);
});

test("Overview shows the total, its change, each day and the largest changes, with links", async () => {
  const s = reports();
  await tick();
  const root = s.resize(1040), chart = find(root, "daily");
  assert.match(text(root), /1\.24B.*tokens in 30 days.*18% more than the 30 days before/);
  assert.equal(chart.kids.length, 30);
  assert.match(chart.$accessibility_label, /26 Nov, 0\. 27 Nov, 1M\..*24 Dec, 28M\. 25 Dec, 0/);
  assert.match(chart.kids[28].$tooltip, /24 Dec\n28M tokens/);
  assert.match(text(root), /What changed.*\+100%.*me\/aspen used 400M more tokens.*−32%.*\.dotfiles used 210M fewer tokens.*\+70%.*gpt-6\.3-astra used 140M more/);
  assert.match(text(root), /64%.*of tokens come from subagents, before 50%/);
  assert.match(text(root), /9% of tool calls fail in me\/aspen\. Your average is 4%/);
  assert.match(text(await s.activate("finding-4")), /Where agents get stuck/);
  const first = reports({ helper: usage({ previous_total: NONE }) });
  await tick();
  assert.match(text(first.resize(1040)), /No usage is saved for the 30 days before.*What stands out/);
  const late = reports({ helper: usage({ first_day: "2026-11-09" }) });
  await tick();
  assert.match(text(late.resize(1040)), /18% more than the 30 days before, which have data from 9 Nov only/);
});

test("limits are the saved ones, without a refresh, and only for windows that exist", async () => {
  const now = Date.now() / 1000;
  const line = (tool, id, pool, five, fiveReset, week, weekReset, saved, shares = "") =>
    [tool, id, pool, "/home/x", "ok", "private@example.com", "Max", five, fiveReset, week, weekReset, saved, "", shares].join("\t");
  const limits = [
    line("claude", "claude-default", "", 42, now + 2.25 * 3600, 71, now + 4 * 86400, now - 120, "claude-copy"),
    line("claude", "claude-copy", "", 42, now + 2.25 * 3600, 71, now + 4 * 86400, now - 120, "claude-default"),
    line("codex", "codex-regular", "", "", "", 8, now + 5 * 86400, now - 7200),
    line("agy", "agy-default", "Gemini", "", "", "", "", ""),
  ].join("\n");
  const s = reports({ limits });
  await tick();
  const root = s.resize(1040), shown = labels(root).filter((label) => label.includes("% used"));
  assert.deepEqual(s.app.shells, [["--list", "accounts"]]);
  assert.equal(shown.length, 3);
  assert.match(shown[0], /^Claude Code, 5 hours, 42% used, Room left\. Resets in 2h 1\dm$/);
  assert.match(shown[1], /^Claude Code, week, 71% used, Runs out in about \d+h\. Resets \w{3} \d\d:\d\d$/);
  assert.match(shown[2], /^Codex · regular, week, 8% used, Room left\. Resets .*\. Checked 2 h ago$/);
  assert.match(text(root), /Limits.*Checked 2 min ago.*Where even use would be now.*42% used/);
  assert.doesNotMatch(text(root), /Antigravity|Grok|private@/);
  const none = reports({ limits: "" });
  await tick();
  assert.match(text(none.resize(1040)), /No limits are saved/);
  await none.activate("open-accounts");
  assert.deepEqual(none.app.actions, ["workbench-spaces.accounts"]);
  const failed = reports({ limits: null });
  await tick();
  assert.match(text(failed.resize(1040)), /Cannot read the saved limits The account list is locked\. Try again/);
  await failed.activate("limits-retry");
  assert.equal(failed.app.shells.length, 2);
});

test("Usage groups by project, model, tool and day, and shows roles, efforts and the cache", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  let root = await s.command("usage");
  assert.match(text(root), /1\.24B tokens.*Claude Code and Codex on this Mac/);
  assert.ok(labels(root).includes("me/aspen, 800M tokens, 65%, change +100%"));
  assert.match(text(root), /You and subagents.*Subagents 64%.*You 36%.*Effort.*Extra high 75%.*High 25%/);
  assert.match(text(root), /83% of all input came from the cache/);
  assert.ok(labels(root).includes("Effort. Extra high 75%, High 25%"));
  root = await s.click("by-1");
  assert.ok(labels(root).includes("gpt-6.3-astra, 340M tokens, 27%, change +70%"));
  root = await s.click("by-2");
  assert.ok(labels(root).includes("Codex, 340M tokens, 27%, change −3%"));
  root = await s.click("by-3");
  assert.match(text(root), /24 Dec.*28M/);
  assert.ok(!labels(root).some((label) => label.startsWith("26 Nov,")));
  root = await s.activate("more-by-day");
  assert.ok(labels(root).includes("26 Nov, 0 tokens, 0%"), "every day has a text row");
});

test("Work gives rates by project and model, and names the tools that each part covers", async () => {
  const s = reports();
  await tick();
  s.resize(1040);
  let root = await s.command("work");
  assert.ok(labels(root).includes("me/aspen, 9% of tool calls failed, high, 14% of turns interrupted, high, 1.6 compactions a session, high"));
  assert.ok(labels(root).includes(".dotfiles, 0.7% of tool calls failed, 1.5% of turns interrupted, 0.2 compactions a session"));
  assert.match(text(root), /Claude Code and Codex only\..*Work that did not hold.*Claude Code only/);
  assert.match(text(root), /Claude Code only\s+14%\s+of prompts correct the last answer\. It was 18% in the 30 days before/, "only turns to Claude count");
  assert.match(text(root), /7 of 31.*features needed a fix within 48 hours.*me\/aspen.*4 of 12.*\.dotfiles.*3 of 19/);
  root = await s.click("work-1");
  assert.ok(labels(root).includes("claude-opus-5-6, 5% of tool calls failed, 0% of turns interrupted, 0 compactions a session"));
  const codex = reports({ helper: usage({ by: { ...REPORT.by, tool: REPORT.by.tool.slice(1) } }) });
  await tick();
  await codex.command("work");
  assert.match(text(codex.draw()), /No Claude Code work with these filters/);
});

function indexed(wanted, pages = []) {
  return (input, on) => {
    if (input.op !== "query") return input.op === "read" ? { ...sample({ ...input, at: input.offset ?? 0 }, on), key: input.key } : sample(input, on);
    pages.push(input);
    // The match is on the second page, between sessions with the same ID in another profile.
    const base = { cwd: "/repo", name: "From the index", time: 5, sessionRevision: "rev", role: "name", excerpt: "" };
    const { tool, profile, id } = wanted;
    const other = { ...base, key: tool + "-other:" + id, tool, profile: tool + "-other", id };
    return input.offset ? { rows: [{ ...base, key: profile + ":" + id, tool, profile, id }, other], more: false, revision: "q", counts: {} }
      : { rows: [other], more: true, revision: "q", counts: {} };
  };
}

test("a session worth a look opens by its exact ID, and Back returns to it", async () => {
  const pages = [];
  const s = reports({}, null, indexed(REPORT.sessions[0], pages));
  await tick();
  s.resize(1040);
  assert.equal(pages.length, 0, "only Work looks in the index");
  const root = await s.command("work"), id = "look-claude-regular:" + REPORT.sessions[0].id;
  assert.deepEqual(pages.map(({ q, offset }) => [q, offset]), [["after:32d", 0], ["after:32d", 1]]);
  assert.match(text(find(root, id)), /Backtest keeps timing out.*22 failed calls, 1 interruption.*me\/aspen · Claude Code · 20 Dec/);
  assert.deepEqual([...s.view.ui.controls.keys()].filter((key) => key.startsWith("look-")), [id]);
  assert.match(text(root), /Codex session 2222222.*5 compactions.*Not in the search index/);
  assert.equal(text(root).match(/Codex session/g).length, 4, "a short list");
  assert.equal(text(await s.activate("more-sessions")).match(/Codex session/g).length, 6);
  const open = await s.activate(id);
  assert.ok(find(open, "reader"));
  const read = s.app.calls.filter((c) => c.op === "read").at(-1);
  assert.deepEqual([read.key, read.sessionRevision, read.on], ["claude-regular:" + REPORT.sessions[0].id, "rev", null]);
  s.press("escape");
  await tick();
  assert.ok(find(s.draw(), "more-sessions"));
  assert.equal(s.view.ui.focused, id);
  assert.deepEqual(s.app.actions, []);
  let gone = true;
  const failed = reports({}, null, (input, on) => input.op === "query" && gone ? { error: "gone" } : indexed(REPORT.sessions[0])(input, on));
  await tick();
  await failed.command("work");
  assert.match(text(failed.draw()), /Cannot read the search index/);
  gone = false;
  assert.ok(find(await failed.activate("links-retry"), id));
});

test("every section fits its tab at any width and zoom, and the keyboard reaches each control", async () => {
  const s = reports({}, null, indexed(REPORT.sessions[0]));
  await tick();
  for (const [width, zoom] of [[200, 2], [320, 1], [400, 1], [400, 2], [592, 2], [900, 1], [960, 1], [1186, 1]]) {
    for (const place of ["overview", "usage", "work", "prompts"]) {
      await s.command(place);
      const root = s.resize(width, 640, zoom);
      s.press("tab"); // the focus ring shows from the first key
      assert.equal(root.$size_full, true);
      assert.ok(!all(root).some((el) => el.$overflow_x_scroll && el.$id !== "views-scroll" || Number(el.$w) > width), place + " at " + width);
      assert.ok(!all(root).some((el) => Number(el.$line_height) > 3), "a number is a factor of the text size");
      if (place !== "prompts") {
        const area = find(root, "report");
        assert.equal(area.$overflow_y_scrollbar, true);
        assert.equal(!!find(root, "report-side"), width >= 900);
        // One Tab stop for each control. Each one in a scroll area reveals its block.
        for (const [id, control] of [...s.view.ui.controls]) if (!control.disabled) s.tabTo(id);
        for (const [id, control] of [...s.view.ui.controls]) {
          if (find(area, id)) assert.ok(control.reveal, id);
        }
      }
    }
  }
});

test("with all dates, a session that the index lacks does not page through all of it", async () => {
  const pages = [];
  const s = reports({}, null, indexed(REPORT.sessions[0], pages));
  await tick();
  const last = new Date(Date.now() - 9.5 * 86400_000).toISOString();
  await new SessionLinks().find([{ ...REPORT.sessions[0], last }], 0, () => true);
  assert.equal(pages[0].q, "after:12d");
  s.view.close?.();
});

const DAY = 86400;
/** A line of `workbench --list accounts` for a limit of a week that started half a week ago. */
const week = (id, used) => {
  const now = Date.now() / 1000;
  return ["claude", id, "", "/home/x", "ok", "", "Max", "", "", used, now + 3.5 * DAY, now, "", ""].join("\t");
};

test("a limit is amber when it runs out before its reset and red from 90%, and only its warning has the color", async () => {
  const name = "claude-" + "long-name-".repeat(8);
  const s = reports({ limits: [week("claude-default", 20), week("claude-soon", 71), week("claude-near", 91), week(name, 100)].join("\n") });
  Object.assign(s.app, { colors: { blocked: "#blocked", accent: "#accent", foreground: "#text" } });
  await tick();
  const root = s.resize(1040), rows = all(root).filter((el) => el.$accessibility_label?.includes("% used"));
  const colorOf = (row, words) => all(row).find((el) => el.kids[0] === words)?.$text_color;
  assert.deepEqual(["20% used", "71% used", "91% used", "100% used"].map((words, i) => colorOf(rows[i], words)), [undefined, "#E5BA7D", "#blocked", "#blocked"]);
  assert.equal(all(rows[1]).find((el) => /^Resets/.test(text(el)) && !all(el).slice(1).length).$text_color, undefined);
  assert.equal(all(rows[1]).find((el) => /^Runs out in about \d+(h| days)\.$/.test(text(el)) && !all(el).slice(1).length).$text_color, "#E5BA7D");
  const long = find(rows[3], "limit-3");
  assert.ok(long.$truncate && long.$tooltip.startsWith("Claude Code · long-name-"));
  assert.ok(all(rows[3]).some((el) => el.$tooltip === "Where even use would be now"));
});

test("the last 7 days stand out in the chart at each width, also when a bar is a week", async () => {
  const days = Array.from({ length: 90 }, (_, i) => ({ day: new Date(Date.UTC(2026, 8, 27 + i)).toISOString().slice(0, 10), ...numbers({ output: 1e6 }) }));
  const s = reports({ helper: usage({ days }) }), strong = (root) => find(root, "daily").kids.filter((bar) => bar.$opacity === 1).length;
  await tick();
  assert.deepEqual([strong(s.resize(1186)), find(s.draw(), "daily").kids.length], [7, 90]);
  assert.match(text(s.draw()), /Last 7 days/);
  assert.deepEqual([strong(s.resize(400)), find(s.draw(), "daily").kids.length], [1, 13]);
  assert.match(text(s.draw()), /Last 7 days.*Each bar is up to 7 days/);
  assert.match(find(s.draw(), "daily").kids.at(-1).$tooltip, /^19 Dec to 25 Dec\n7M tokens$/);
  const day = reports({ helper: usage({ days: days.slice(-1), period: { from: "2026-12-25", to: "2026-12-25", days: 1 } }) });
  await tick();
  assert.equal(strong(day.resize(1040)), 1);
  assert.doesNotMatch(text(day.draw()), /Last 7 days/);
});

test("the smallest parts of a share are one part that names them", async () => {
  const effort = [row("xhigh", { output: 500 }), row("high", { output: 300 }), row("medium", { output: 150 }), row("low", { output: 50 })];
  const s = reports({ helper: usage({ by: { ...REPORT.by, effort } }) });
  await tick();
  s.resize(1040);
  const root = await s.command("usage");
  assert.match(text(root), /Effort.*Extra high 50%.*High 30%.*Other 20%/);
  assert.ok(labels(root).includes("Effort. Extra high 50%, High 30%, Medium 15%, Low 5%"));
  assert.equal(find(root, "part-Effort-2").$tooltip, "Medium 15%\nLow 5%");
});

test("Work finds its sessions again after the search index changed", async () => {
  const [{ tool, profile, id }] = REPORT.sessions, slow = Promise.withResolvers();
  let fresh = false;
  const s = reports({}, null, async (input, on) => {
    if (input.op === "refresh") {
      await slow.promise;
      fresh = true;
      return { changed: true };
    }
    if (input.op !== "query") return sample(input, on);
    const found = { cwd: "/repo", name: "Backtest", time: 5, sessionRevision: "rev", role: "name", excerpt: "", key: `${profile}:${id}`, tool, profile, id };
    return { rows: fresh ? [found] : [], more: false, revision: "q", counts: {} };
  });
  await tick();
  s.resize(1040);
  assert.ok(!find(await s.command("work"), `look-${profile}:${id}`));
  slow.resolve();
  for (let i = 0; i < 10; i++) await tick();
  assert.ok(find(s.draw(), `look-${profile}:${id}`));
});
