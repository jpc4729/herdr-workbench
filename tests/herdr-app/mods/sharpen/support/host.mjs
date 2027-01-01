// The Sharpen panel over a fake helper and a fake terminal, for its tests. They drive it through its fields and buttons.
import assert from "node:assert/strict";
import { all, drawsNow, element, fakeHerdr, find, focusHandle, text, until as waitFor } from "../../../support/herdr.mjs";

export const app = {};
/** What the Markdown of `exactly` shows. */
export const seen = (markdown) => markdown.replace(/\\\n/g, "\n").replace(/\\([!-/:-@[-`{-~])|&#(\d+);/g, (_all, mark, code) => mark ?? String.fromCodePoint(code));
fakeHerdr(app, {
  TextView: { markdown: (id, markdown) => element(id).child(seen(markdown)) },
  layout: () => app.layout, appHome: () => "/private root/herdr-app", focused: () => app.focused,
  run: (...args) => { app.commands.push(args); if (args[0] === "pane.focus" && !app.stuck) app.focused = app.panes.find((p) => p.pane === args[1].pane); },
});
const { default: Sharpen } = await import("../../../../../herdr-app/mods/sharpen/main.js");
const { panelShown } = await import("../../../../../herdr-app/shared/window/layout/panels.js");

export const OPUS = { tool: "claude", model: "opus", name: "Opus 5.6", effort: "low" };
export const SOL = { tool: "codex", model: "gpt-6.2-sol", name: "GPT-6.2-Sol", effort: "low" };
export const GROUPS = [
  { tool: "claude", models: [{ id: "opus", name: "Opus 5.6", efforts: ["low", "medium", "xhigh"] }, { id: "haiku", name: "Haiku 5.5", efforts: ["low", "high"] }] },
  { tool: "codex", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "high"] }] },
  { tool: "agy", models: [{ id: "neon-low", name: "Neon (Low)", efforts: [] }] },
];
/** Herdr draws a panel that asks for it, and never a hidden one. */
const frame = () => { if (drawsNow(app.drawn) && app.visible && panelShown("sharpen")) app.drawn.render(cx); };
/** What the panel does at once has happened. */
export const tick = async () => { for (let i = 0; i < 5; i++) { await new Promise((resolve) => setImmediate(resolve)); frame(); } };
export const cx = {
  notify() { app.redraws++; }, bind_keys(keys) { app.keys = keys; }, propagate() { app.propagated++; }, stop_propagation() { app.stopped = true; }, focus_handle: () => focusHandle(app),
  async sleep(ms) { app.sleeps.push(ms); await tick(); await app.pause; },
  timer: { after(_ms, fn) { setImmediate(() => fn(cx)); }, every(ms, fn) { assert.equal(ms, 1000); app.second = () => fn(cx); } },
  write_to_clipboard(value) { app.clipboard = value; }, read_from_clipboard: () => app.clipboard ?? undefined,
  spawn(fn) { const { tasks } = app; tasks.add(fn); Promise.resolve(fn(cx)).finally(() => tasks.delete(fn)); },
};

const FOLDER = "/private root/state/workbench/sharpen";
/** The panel before its first read, with the history and the runs of a fake helper. */
export function opened(entries = [], more = {}) {
  Object.assign(app, {
    checking: false, shared: {}, commands: [], notices: [], calls: [], files: {}, sleeps: [], redraws: 0, tasks: new Set(), clipboard: null, keyboard: null, stuck: false, pause: null, view: { width: 400, height: 5000 },
    entries, visible: true, layout: { id: "panel", children: [{ id: "panel-body", active: "sharpen", children: [{ id: "files" }, { id: "sharpen" }] }] }, groups: GROUPS, broken: null, focused: null, stopped: false,
    spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true, name: "Sidebar speed", named: true }] }],
    panes: [{ pane: "p", terminal: "x", tab: "t", cwd: "/repo", focused: true, title: "claude", name: null }],
    terminals: [], agents: [], live: {}, unread: {}, looks: [], repos: {},
    exec: async (command, args, options) => {
      if (command === "/usr/bin/python3" && !args[1].endsWith("/sharpen.py")) {
        const { op, live } = JSON.parse(args.at(-1));
        app.looks.push(op);
        return { code: 0, stdout: JSON.stringify({ live: live.map((l) => ({ ...l, profile: "", id: "", ...app.live[l.terminal] })) }), stderr: "" };
      }
      if (command === "git") {
        const [root, path] = app.repos[args[1]] ?? [];
        return root ? { code: 0, stdout: `${root}\n${path}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "not a git repository" };
      }
      app.calls.push([command, ...args, options]);
      const [action, id] = args.slice(2), entry = () => app.entries.find((e) => e.id === id);
      if (app.broken === action) return { code: 1, stdout: "", stderr: "Trace\nIt broke" };
      if (action === "wait") await until(() => entry()?.state !== "running", "the run ends"); // one that still has to start has no lock
      if (action === "run") app.entries.push({ ...JSON.parse(app.files[`${FOLDER}/${id}.json`]), id, at: Number(id.split("-")[0]), state: "running" });
      if (action === "clear") app.entries = app.entries.filter((e) => e.state === "running" || !args.slice(3).includes(e.id));
      const reply = {
        list: { entries: app.entries }, models: { groups: app.groups }, wait: { state: entry()?.state ?? "" },
        session: { readable: !app.unread[id], new: false, reason: "", last: app.unread[id] ? "" : `prompt of ${args[4]?.[0]}`, ...app.unread[id] },
      }[action];
      return { code: 0, stdout: reply ? JSON.stringify(reply) : "", stderr: "" };
    },
    write: async (path, value, expected) => {
      assert.equal(expected, null, "the request file is created, never replaced");
      app.files[path] = value;
      const entry = JSON.parse(value);
      if (entry.state !== "queued") app.entries = [...app.entries, entry].sort((a, b) => a.at - b.at); // Undo
    },
    ...more,
  });
  const view = app.drawn = new Sharpen();
  view.init({}, cx);
  return view;
}
/** The panel after its first read. */
export async function panel(...args) {
  const view = opened(...args);
  view.composer.repo.now(cx);
  await idle();
  return view;
}
/** Wait until `done` gives something true. Meanwhile the panel draws when it asks for it. */
export const until = (done, what) => waitFor(() => { frame(); return done(); }, what);
/** Only the wait for a command can still run. */
export const idle = () => until(() => app.tasks.size <= 1, "the panel is idle");
export const ID = (n) => `${n}`.repeat(8) + "-0000-4000-8000-000000000001";
export const ORDERS = { profile: "claude-team", id: ID("a"), name: "Sidebar speed" };
export const SHOP = { path: "/src/shop/.git", root: "/src/shop/main", name: "shop" };
/** A terminal with a program in the shown tab, and the session that the search helper finds in it. */
export const agent = (key = "claude", more = {}, live = { profile: ORDERS.profile, id: ORDERS.id }) => ({
  panes: [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", focused: true, title: "✳ Orders", name: null, status: "idle", program: { key, name: { claude: "Claude Code", codex: "Codex", grok: "Grok" }[key] ?? key, shell: false, agent: key !== "nvim" }, ...more }],
  terminals: [{ address: "t1", foreground: { pid: 7 } }], agents: [{ address: "t1", since: 1 }], live: { t1: live },
});
/** The panel after it found the session of the shown terminal. */
export async function withSession(...args) {
  const view = await panel([], agent(...args));
  view.render(cx);
  await idle();
  view.render(cx);
  return view;
}
export const entry = (n, more = {}) => ({ id: `${1_700_000_000_000 + n}-0000000a`, at: 1_700_000_000_000 + n, state: "done", prompt: `rough ${n}`, result: `Sharp ${n}.\n`, note: "", ...OPUS, ...more });

/** The field of the new prompt, and the one of an open thread. */
export const draft = (view) => view.composer.field.input;
export const field = (view, id) => view.threads.open.get(id).input;
/** Enter after this text. The native text area can put a line break at the cursor before it reports the key. */
const send = (input, value) => { input.type(value, cx); input.type(`${value}\n`, cx); input.emit("submit", cx, {}); };
export const enter = (view, value) => send(draft(view), value);
export const goOn = (view, id, value) => send(field(view, id), value);
export const starting = (tree, start) => all(tree).filter((node) => String(node.$id).startsWith(start));
export const drawn = (view, id) => find(view.render(cx), id);
export const says = (view, id) => text(drawn(view, id));
/** What the new prompt reads, why it does not read the session, and in full what Enter sends. */
export const reads = (view) => says(view, "sharpen-reads");
export const why = (view) => { const reason = drawn(view, "sharpen-reason"); return reason ? text(reason) : ""; };
export const sends = (view) => drawn(view, "sharpen-reads").$accessibility_label;
export const rows = (view) => starting(view.render(cx), "row-").map((row) => row.$id.slice(4));
export const requests = () => Object.values(app.files).map((file) => JSON.parse(file));
export const actions = () => app.calls.map((call) => call[3]);
/** A key of the panel. Returns whether the panel used it. */
export const press = (view, key, more) => {
  app.stopped = false;
  view.render(cx).$on_key_down({ key, ...more }, cx);
  return app.stopped;
};
/** A click, and the frame after it. */
export const click = (view, id) => {
  const node = drawn(view, id);
  assert(node?.$on_click, `${id} is a button`);
  node.$on_click({}, cx);
  view.render(cx);
};
/** The run of the newest entry ends. */
export async function ends(more = { state: "failed", error: "No." }) {
  Object.assign(app.entries.at(-1), more);
  await idle();
}
