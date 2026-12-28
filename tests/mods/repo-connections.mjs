#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { actions, addsInTerminal, authOf, checkAbout, formError, owner, question, reasons, scopes, stateText, wantsUser } from "../../herdr-app/mods/repo-connections/model.js";

// ---- The words ---------------------------------------------------------------

const server = (name, more = {}) => ({ name, remote: true, target: `${name}.test/mcp`, source: `/home/me/.x/${name}`, shown: "~/.x/config", where: "All repositories", managed: "", on: true, note: "", scope: "user", auth: "unknown", why: {}, ...more });
const acts = (...args) => actions(...args).map(({ act }) => act);

assert.equal(stateText(server("a")), "On, sign-in not checked");
assert.equal(stateText(server("a"), "connected"), "Connected");
assert.equal(stateText(server("a", { auth: "saved" }), "unknown"), "On, signed in", "a check that knows nothing hides nothing");
assert.equal(stateText(server("a", { auth: "saved" }), "needed"), "Needs sign-in");
assert.equal(stateText(server("a", { on: false }), "connected"), "Off", "an old check does not hide the switch");
assert.equal(stateText(server("a", { on: false, note: "Rejected" })), "Rejected");
assert.equal(authOf(server("a", { auth: "key" }), "failed"), "key");
assert.ok(wantsUser(server("a", { auth: "needed" })) && wantsUser(server("a"), "failed") && !wantsUser(server("a", { auth: "needed", on: false })) && !wantsUser(server("a", { auth: "needed" }), "connected"));

assert.deepEqual(acts(server("a"), "codex-1"), ["login", "logout", "off", "remove"]);
assert.deepEqual(acts(server("a", { auth: "saved" }), "codex-1"), ["logout", "off", "remove"]);
assert.deepEqual(acts(server("a", { auth: "needed", on: false }), "codex-1"), ["login", "on", "remove"]);
assert.deepEqual(acts(server("a", { auth: "key" }), "codex-1"), ["off", "remove"]);
assert.deepEqual(acts(server("a", { remote: false, auth: "none", why: { switch: "No." } }), "claude-1"), ["remove"]);
assert.deepEqual(acts(server("a", { why: { switch: "chezmoi", remove: "chezmoi" }, auth: "needed" }), "codex-1"), ["login"], "chezmoi owns the settings, not the sign-in");
assert.deepEqual(reasons(server("a"), [{ switch: "No.", login: "Not here.", logout: "Not here." }]), ["No.", "Not here."]);
assert.deepEqual(reasons(server("a", { remote: false }), [{ remove: "No.", login: "Not here." }, { remove: "No." }]), ["No."]);
assert.match(question("remove", server("a", { scope: "project", shown: "~/r/.mcp.json" }), "claude-1"), /~\/r\/\.mcp\.json.*each account and person/);
assert.ok(question("logout", server("a"), "x") && !question("off", server("a"), "x") && !question("login", server("a"), "x"));
assert.match(question("logout", server("a", { shared: true }), "codex-1"), /all Codex accounts/, "the accounts share a Keychain entry");
assert.equal(owner("Grok", [{ id: "claude-1", name: "Claude Code" }, { id: "grok-1", name: "Grok" }]), "grok-1");
assert.equal(owner("Cursor", []), "");
assert.deepEqual(["claude", "grok", "codex", "agy"].map((tool) => scopes(tool).map(({ scope }) => scope)), [["user", "local", "project"], ["user", "project"], ["user"], ["user"]]);
assert.ok(!checkAbout("agy") && checkAbout("claude").includes("can start them"));
for (const [name, target, wrong] of [["a", "https://a.test/mcp", ""], ["a", "http://localhost:3/mcp", ""], ["a", "npx -y pkg", ""], ["1a", "npx", "name"], ["a b", "npx", "name"], ["a", "", "address"], ["a", "http://a.test", "https"],
  ["a", "HTTP://LOCALHOST/", ""], ["a", "http://127.0.0.1:3", ""], ["a", "http://localhost.evil.test/", "https"], ["a", "http://127.evil.test/", "https"], ["a", "wss://a.test", "https"], ["a", "https://a.test/a b", "https"],
  ["a", "npx -y @modelcontextprotocol/server-everything-2 --port 8080", ""], ["a", "npx mcp-remote https://a.test/mcp?project=one", ""], ["a", "uvx --from pkg@1.2.3 run", ""], ["a", "docker run -e GITHUB_TOKEN image --author me", ""],
  ...["https://a.test/?api_key=1", "https://a.test/?exaApiKey=1", "https://a.test/?a=1&key=2", "https://a.test/#token=1", "HTTPS://me:pw@a.test", "https://a.test/s/0123456789abcdef0123", "npx x --token=1", "npx x --token abc", "npx x --api-key 'a b'",
    "x --header 'Authorization: Bearer 1'", "x -H a", "KEY=1 npx x", "npx -e A=1", "npx --env=A=1", "npx x --pass 1", "https://a.test/?code=1", "https://a.test/s/123e4567-e89b-12d3-a456-426614174000/mcp", "npx x sk-live-1", "npx x postgres://me:pw@host/db"].map((target) => ["a", target, "key"])]) {
  const said = formError(name, target);
  assert.ok(wrong ? said.includes(wrong) : !said, `${name} ${target}: ${said}`);
}
assert.ok(addsInTerminal("codex", "https://a.test") && !addsInTerminal("codex", "npx x") && !addsInTerminal("claude", "https://a.test"));

// ---- The panel, with a fake helper ---------------------------------------------

globalThis.window = { viewport_size: () => ({ width: 1400, height: 900 }) };
const app = globalThis.connectionsApp = { shared: {}, calls: [], ticks: [], runs: [], notices: [], visible: true, panel: true, checking: false };
const host = `
  const app = globalThis.connectionsApp;
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, { get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
      if (key === "child") node.kids.push(arg); else if (key === "children") node.kids.push(...arg);
      else if (key === "when") { if (arg) fn(self); } else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
      return self;
    } });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, Button = { new: (id) => element(id) }, Input = { new: () => element("input") };
  export const InputState = { new: ({ placeholder }) => { const on = {}; let text = ""; return { placeholder, on: (name, fn) => { on[name] = fn; }, emit: (name, cx) => on[name]?.({}, cx), value: () => text, set_value: (value) => { text = value; }, focus() { on.focus({}, {}); }, blur() { on.blur({}, {}); } }; } };
  export const ScrollHandle = { new: () => ({ scroll_to_item() {}, viewport_size: () => ({ height: 500 }), offset: () => ({ y: 0 }), release() {} }) };
  export const theme = () => ({}), settings = () => ({}), checking = () => app.checking, home = () => "/home/me", appHome = () => "/root dir/herdr-app";
  export const window = () => ({ visible: app.visible }), layout = () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "connections", children: [{ id: "connections" }] }] }] });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; }, notify = (notice) => app.notices.push(notice), run = (...args) => app.runs.push(args);
  export const nextCommand = () => new Promise(() => {}), exec = (...args) => app.exec(...args);
  export const spaces = () => [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }], focused = () => ({ pane: "p" }), panes = () => app.panes, terminals = () => [];
`;
registerHooks({ resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx) });
const { default: ConnectionsPanel } = await import("../../herdr-app/mods/repo-connections/main.js");

const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
let focused = true;
const cx = { notify() {}, focus_handle: () => ({ focus() { focused = true; }, release() {}, is_focused: () => focused }), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => app.ticks.push(fn), after: (_ms, fn) => fn(cx) }, stop_propagation() {} };
const at = (cwd, machine = "") => { app.panes = [{ pane: "p", tab: "t", focused: true, terminal: `${machine}t1`, cwd, title: "Fix" }]; };

const use = (account, more = {}) => ({ account, on: true, note: "", auth: "unknown", why: {}, ...more });
const account = (id, name, servers, more = {}) => ({ id, tool: id.split("-")[0], name, folder: `/home/me/.${id}`, shown: `~/.${id}`, servers, error: "", add: "", ...more });
const reply = {
  repo: { root: "/home/me/repo", shown: "~/repo", git: true,
    files: [{ file: ".mcp.json", path: "/home/me/repo/.mcp.json", tool: "Claude Code", error: "", servers: [server("shared", { scope: "project", source: "/home/me/repo/.mcp.json", shown: "~/repo/.mcp.json", uses: [use("claude-default", { why: { switch: "Only in /mcp." } }), use("claude-work", { on: false, note: "Waits for your approval in a session", why: { switch: "Only in /mcp.", login: "Approve first." } })] })] },
      { file: ".agents/mcp_config.json", path: "/x", tool: "Antigravity", error: "Workbench cannot read this file.", servers: [] }],
    services: [{ id: "vercel", name: "Vercel", project: "web", source: "/home/me/repo/.vercel/project.json", shown: ".vercel/project.json", note: "" }, { id: "sentry", name: "Sentry", project: "acme/api", source: "/home/me/repo/.sentryclirc", shown: ".sentryclirc", note: "" }] },
  accounts: [
    account("claude-default", "Claude Code", [server("sentry", { why: { switch: "Only in /mcp." } })]),
    account("codex-default", "Codex", [server("tv", { managed: "/home/me/dot/codex.toml", auth: "saved", why: { remove: "chezmoi manages this server.", switch: "chezmoi manages this server." } }), server("cx", { remote: false, auth: "none", target: "npx pkg" })]),
    account("agy-default", "Antigravity", [], { add: "chezmoi manages this file. Add the server in ~/dot/agy.json." }),
    account("grok-default", "Grok", [], { error: "Workbench cannot read ~/.grok/config.toml." }),
  ],
};
const ok = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
app.exec = async (command, args) => {
  assert.deepEqual([command, ...args.slice(0, 2)], ["python3", "-I", "/root dir/bin/workbench-mcp.py"]);
  app.calls.push(args.slice(2));
  return app.reply?.(args.slice(2)) ?? ok({ list: reply, services: { vercel: { account: "me@example.com", note: "" }, sentry: { account: "", note: "Not signed in" } }, check: { sentry: "needed", shared: "connected" }, change: {} }[args[2]]);
};

at("/home/me/repo/deep");
const panel = new ConnectionsPanel();
panel.init(undefined, cx);
const tick = async () => { app.ticks[0](cx); await settle(); await settle(); }, draw = () => panel.render(cx), find = (id) => all(draw()).find((node) => node.$id === id);
const press = async (id) => { assert.ok(find(id)?.$on_click, id); find(id).$on_click({}, cx); await settle(); await settle(); };
const shows = (words) => text(draw()).includes(words);
const key = (name) => { draw(); panel.keyPressed({ key: name }, cx); };
assert.ok(shows("Reading…"));
await tick();
assert.deepEqual(app.calls, [["list", "/home/me/repo/deep"], ["services", "/home/me/repo"]], "an open panel asks for no check");
for (const words of ["This repository", "~/repo", "Claude Code · default", "sentry.test/mcp", "npx pkg", "me@example.com", "Not signed in", "acme/api", ".agents/mcp_config.json: Workbench cannot read", "1 of 2 accounts", "cannot read ~/.grok"]) assert.ok(shows(words), words);
assert.ok(shows("Add the server in ~/dot/agy.json") && !find("add-agy-default") && !find("check-agy-default") && shows("no command that checks a connection"));

// The same answer is good for some seconds. A hidden panel or window reads nothing.
await tick();
at("/home/me/other");
app.panel = false;
await tick();
Object.assign(app, { panel: true, visible: false });
await tick();
assert.equal(app.calls.length, 2);
app.visible = true;
assert.ok(shows("Reading…") && !shows("sentry"), "the list of another folder never shows");
at("/home/me/repo/deep");

// A check runs only on a press, and its result shows also in the repository.
await press("check-claude-default");
assert.deepEqual(app.calls.at(-1), ["check", "claude-default", "/home/me/repo/deep"]);
assert.ok(shows("Needs sign-in"));

// The details of an account server: no button opens its file, which can have a key.
const sentry = "server-claude-default-0-sentry";
await press(sentry);
assert.ok(shows("Defined in ~/.x/config") && !find(`open-${sentry}`).$on_click && shows("Only in /mcp.") && !find(`off-${sentry}`) && !find(`logout-${sentry}`));
await press(`login-${sentry}`);
assert.deepEqual(app.runs.pop(), ["space.new", { name: "Sign in · sentry", folder: "/home/me/repo/deep", machine: "", argv: ["python3", "-I", "/root dir/bin/workbench-mcp.py", "terminal", "claude-default", "/home/me/repo/deep", "login", "sentry", "user", "/home/me/.x/sentry"] }]);
assert.ok(shows("On, sign-in not checked"), "a sign-in clears the old check");
let calls = app.calls.length;
await press(`remove-${sentry}`);
assert.ok(shows("Remove sentry from claude-default?") && app.calls.length === calls, "a removal asks first");
await press(`no-${sentry}`);
assert.ok(!shows("Remove sentry from") && app.calls.length === calls);
await press(`remove-${sentry}`);
app.reply = (args) => args[0] === "change" ? { code: 1, stdout: "", stderr: "Traceback\nIt did not change.\n" } : undefined;
await press(`yes-${sentry}`);
assert.deepEqual(app.calls.findLast(([mode]) => mode === "change"), ["change", "claude-default", "/home/me/repo/deep", "remove", "sentry", "user", "/home/me/.x/sentry"]);
assert.ok(shows("It did not change.") && find(sentry), "an error leaves the list");
app.reply = undefined;

// chezmoi owns a server: only its source opens. The other one has a switch that runs once.
await press("server-codex-default-0-tv");
assert.ok(shows("from ~/dot/codex.toml") && shows("chezmoi manages this server") && !find("off-server-codex-default-0-tv") && find("logout-server-codex-default-0-tv"));
app.reply = (args) => args[0] === "-n" ? ok({}) : undefined;
const cxRow = "server-codex-default-1-cx";
await press(cxRow);
calls = app.calls.length;
const off = find(`off-${cxRow}`);
off.$on_click({}, cx);
off.$on_click({}, cx);
assert.ok(shows("Changing…"));
await settle();
assert.deepEqual(app.calls.slice(calls).filter(([mode]) => mode === "change"), [["change", "codex-default", "/home/me/repo/deep", "off", "cx", "user", "/home/me/.x/cx"]]);
app.reply = undefined;

// A server of the repository has a line for each account, and one removal by the tool of the file.
const shared = "repo-0-0-shared";
await press(shared);
assert.ok(shows("claude-default: On") && shows("claude-work: Waits for your approval") && find(`login-${shared}-claude-default`) && !find(`login-${shared}-claude-work`) && find(`open-${shared}`).$on_click);
await press(`remove-${shared}`);
assert.ok(shows("This changes the file for each account and person"));
await press(`yes-${shared}`);
assert.deepEqual(app.calls.findLast(([mode]) => mode === "change"), ["change", "claude-default", "/home/me/repo/deep", "remove", "shared", "project", "/home/me/repo/.mcp.json"]);

// The form: a wrong value runs nothing, and Codex adds an address in a terminal.
await press("add-claude-default");
calls = app.calls.length;
panel.name.set_value("web");
panel.address.set_value("https://web.test/?token=1");
await press("form-add");
assert.ok(shows("This seems to have a key in it.") && app.calls.length === calls);
panel.typing = true;
key("home");
key("space");
panel.address.set_value("https://web.test/mcp");
await press("scope-project");
panel.name.emit("submit", cx);
await settle();
await settle();
assert.deepEqual(app.calls.findLast(([mode]) => mode === "change"), ["change", "claude-default", "/home/me/repo/deep", "add", "web", "project", "https://web.test/mcp"]);
assert.ok(!find("form-claude-default"));
await press("add-codex-default");
panel.name.set_value("web");
panel.address.set_value("https://web.test/mcp");
assert.ok(shows("Codex adds it in a terminal"));
await press("form-add");
assert.deepEqual(app.runs.pop()[1].argv.slice(3), ["terminal", "codex-default", "/home/me/repo/deep", "add", "web", "user", "https://web.test/mcp"]);
await press("add-codex-default");
key("escape");
assert.ok(!find("form-codex-default"));

// The keys reach each button. A group folds.
panel.typing = false;
panel.lines.choose("group-codex-default");
key("enter");
assert.ok(!find(cxRow));
key("enter");
assert.ok(find(cxRow));
key("down");
assert.equal(panel.lines.chosen, "check-codex-default");

// A check counts until the files change or for ten minutes. The next read after it can already have its result.
app.reply = undefined;
const reread = async () => { panel.result.at = 0; await tick(); }, checkedNow = () => panel.checked("claude-default", "sentry");
await press("check-claude-default");
await reread();
await reread();
assert.equal(checkedNow(), "needed");
reply.accounts[0].servers[0].auth = "saved";
await reread();
assert.equal(checkedNow(), undefined, "a sign-in elsewhere makes the check old");
await press("check-claude-default");
await reread();
panel.checks.get(panel.checkKey("claude-default")).at -= 600_001;
await reread();
assert.equal(checkedNow(), undefined);

// Another repository shows no error of this one, and each repository keeps its answer about the services.
panel.failed = { id: sentry, text: "It did not change." };
const asked = () => app.calls.filter(([mode]) => mode === "services").length, before = asked();
for (const [folder, root] of [["/home/me/two", "/home/me/two"], ["/home/me/repo/deep", "/home/me/repo"], ["/home/me/two", "/home/me/two"]]) {
  reply.repo.root = root;
  at(folder);
  await tick();
}
assert.ok(!panel.failed.text && asked() === before + 1);
// A change that ends in another folder says so in a notice.
let end = () => {};
app.reply = (args) => args[0] === "change" ? new Promise((resolve) => { end = () => resolve({ code: 1, stdout: "", stderr: "It did not change.\n" }); }) : undefined;
let painted = 0;
panel.change(sentry, ["claude-default"], { ...cx, spawn: (fn) => { void fn({ ...cx, notify: () => { painted += 1; } }); } });
panel.result = { ...panel.result, folder: "/home/me/else" };
end();
await settle();
assert.ok(painted && app.notices.pop().body === "It did not change." && !panel.failed.text);

// A helper that fails, another computer, and a panel that closes during a change.
at("/home/me/third");
app.reply = () => ({ code: 1, stdout: "", stderr: "Workbench could not list the accounts.\n" });
await tick();
assert.ok(shows("could not list the accounts"));
at("/home/me/repo", "box/");
calls = app.calls.length;
await tick();
assert.ok(app.calls.length === calls && shows("only this computer"));
panel.change("x", ["codex-default"], cx);
panel.close();
await settle();
assert.equal(app.notices.length, 1);
app.checking = true;
new ConnectionsPanel().init(undefined, cx);
console.log("Connections: the words, the reads, the checks, the changes and the failures pass.");
