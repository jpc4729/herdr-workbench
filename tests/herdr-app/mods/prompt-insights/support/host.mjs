// The Insights tab over a fake history index, workbench-insights.py and `workbench --list accounts`, for its tests.
import assert from "node:assert/strict";
import { all, fakeHerdr, find, focusHandle } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app, {
  theme: () => ({ accent: "#d2fcff", ...app.colors }), appHome: () => "/fixture/herdr-app", nextCommand: () => new Promise((resolve) => { app.command = resolve; }),
  openOverlay: (spec) => { app.actions.push(spec); }, run: (name, args) => { app.actions.push(args ? [name, args] : name); },
});
export const { default: PromptInsights } = await import("../../../../../herdr-app/mods/prompt-insights/main.js");
export const tick = () => new Promise((resolve) => setImmediate(resolve));

export const OPEN = "workbench-prompt-insights.open";
export const NONE = { requests: 0, input: 0, cache_read: 0, cache_write: 0, output: 0, calls: 0, failed: 0, sessions: 0, turns: 0,
  interruptions: 0, compactions: 0, corrections: 0, features: 0, fixed: 0 };
export const noUsage = ([op]) => op === "refresh" ? { through: "2026-12-25", unread: 0 } : { version: 1, refreshed: null, unread: 0, first_day: null,
  period: { from: "2026-11-26", to: "2026-12-25", days: 30 }, previous: { from: "2026-10-27", to: "2026-11-25", days: 30 },
  filter: { project: null, tool: null }, projects: [], folders: {}, total: NONE, previous_total: NONE, days: [],
  by: { tool: [], project: [], model: [], effort: [], role: [] }, sessions: [] };
export const ready = (name) => ({ name, layout: "ready" });
export function sample(input, machine) {
  const { op, view, limit, cursor, at = 0 } = input;
  if (op === "refresh") return { changed: false };
  if (op === "read") {
    const text = "x".repeat(500) + "bold-00";
    return { key: input.key, sessionRevision: "rev", promptCount: 1, messageCount: 1, offset: at,
      messages: [{ role: "user", at, text, turn: "u", anchor: "a", start: 0, end: text.length, total: text.length }],
      ordered: true, stale: false };
  }
  const size = machine ? 1 : 30, start = cursor?.offset ?? 0;
  const rows = Array.from({ length: Math.min(size - start, limit) }, (_, i) => ({
    key: "k" + i, tool: "codex", id: "id-" + i, cwd: "/repo", profile: "codex", name: "Session " + i,
    sessionRevision: "rev", prompts: 1, messages: 1, matched: 1, ordered: true, stale: false, time: machine ? 1 : 100 - i,
    ...(view === "prompts" ? { role: "user", at: 0, turn: "u", anchor: "a", byte: 500, excerptAt: 81,
      excerpt: "…" + "x".repeat(80) + "bold-" + String(i).padStart(2, "0") + "y".repeat(131) + "…" } : {}),
  }));
  const offset = start + rows.length, counts = { prompts: size, sessions: size };
  return { revision: "r", rows, counts: { ...counts, projects: 1 }, tools: { codex: counts },
    next: offset < size ? { revision: "r", scope: "s", offset } : null, warnings: [],
    coverage: { titleOnly: 0, stale: 0, unordered: 0, withoutReplies: size } };
}

// `opening` is what openInsights shares. Without a search hit, each test starts in Prompts.
// `helper` answers workbench-insights.py and `limits` workbench --list accounts.
export function setup(read = sample, opening = null, machines = [ready(null)], { helper = noUsage, limits = "", start = "prompts" } = {}) {
  Object.assign(app, {
    keyboard: null, panes: [], colors: {},
    machines, spaces: [], calls: [], zoom: 1, shared: opening ? { [OPEN]: { ...opening, at: 1 } } : {}, actions: [],
    helper: [], shells: [],
    async exec(cmd, args, { on } = {}) {
      if (cmd === "python3") {
        app.helper.push(args.slice(2));
        assert.deepEqual(args.slice(0, 2), ["-I", "/fixture/bin/workbench-insights.py"]);
        const reply = await helper(args.slice(2));
        return reply.stderr === undefined ? { code: 0, stdout: JSON.stringify(reply), stderr: "" } : { code: 1, stdout: "", ...reply };
      }
      if (cmd === "/fixture/bin/workbench") {
        app.shells.push(args);
        return { code: limits === null ? 1 : 0, stdout: limits ?? "", stderr: limits === null ? "workbench: the account list is locked\n" : "" };
      }
      const input = JSON.parse(args[0]);
      app.calls.push({ ...input, on });
      return { code: 0, stdout: JSON.stringify(await read(input, on)) };
    },
  });
  const cx = {
    notify() {}, stop_propagation() {}, spawn(fn) { void fn(cx); },
    focus_handle: () => focusHandle(app),
    timer: { after(_delay, fn) { app.timer = () => fn(cx); } },
  };
  const view = new PromptInsights();
  view.init(undefined, cx);
  let root;
  function draw() {
    root = view.render(cx);
    return root;
  }
  function resize(width, height = 640, zoom = 1) {
    app.zoom = zoom;
    draw().$on_size_change({ width: width * zoom, height: height * zoom }, cx);
    return draw();
  }
  async function command(value) {
    app.command(value);
    await tick();
    return draw();
  }
  function press(key, shift = false) {
    root.$on_key_down({ key, modifiers: { shift } }, cx);
    return draw();
  }
  function tabTo(id) {
    const visited = new Set();
    while (view.ui.focused !== id) {
      assert.ok(!visited.has(view.ui.focused), "could not reach " + id + " with Tab");
      visited.add(view.ui.focused);
      press("tab");
    }
    const { tabs } = view.ui.controls.get(id);
    if (tabs) assert.ok(tabs.is_focused(), "the list " + id + " has the keyboard");
    else assert.equal(find(root, id).$border_color, "#d2fcff", "visible focus on " + id);
  }
  async function activate(id) {
    tabTo(id);
    press("enter");
    await tick();
    return draw();
  }
  async function click(id) {
    const el = find(root, id);
    assert.ok(el, "no " + id);
    el.$on_click({}, cx);
    await tick();
    return draw();
  }
  // Open the menu of a filter and choose the item whose name starts with `label`.
  async function pick(id, label) {
    await activate(id);
    const item = all(root).find((el) => /^item-\d+$/.test(el.$id) && el.$accessibility_label?.startsWith(label));
    assert.ok(item, "no " + label + " in the menu " + id);
    return click(item.$id);
  }
  if (!opening && start !== "overview") app.command(start);
  return { app, view, cx, draw, resize, command, press, tabTo, activate, click, pick };
}
