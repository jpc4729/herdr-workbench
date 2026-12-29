#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { actions, addsInTerminal, advice, authOf, checkAbout, commandOf, draft, formError, groups, labels, lastText, markOf, owner, ownName, question, reasons, safeText, scopes, split, stateText, wantsUser } from "../../herdr-app/mods/repo-connections/model.js";

// ---- The words ---------------------------------------------------------------

const server = (name, more = {}) => ({ name, remote: true, target: `${name}.test/mcp`, source: `/home/me/.x/${name}`, shown: "~/.x/config", where: "All repositories", managed: "", link: 1, on: true, note: "", scope: "user", auth: "unknown", why: {}, ...more });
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
// The helper checks the same cases, because both must refuse a key.
const { fits, name: badNames, address: badAddresses, key: keys } = JSON.parse(readFileSync(new URL("support/connections-form.json", import.meta.url), "utf8"));
for (const target of fits) assert.deepEqual(formError("a", target), { field: "", text: "" }, target);
for (const name of badNames) assert.equal(formError(name, "npx").field, "name", name);
for (const [targets, said] of [[badAddresses, /https|Give an address/], [keys, /key/]]) for (const target of targets) {
  const { field, text } = formError("a", target);
  assert.ok(field === "address" && said.test(text), `${target}: ${text}`);
}
assert.ok(addsInTerminal("codex", "https://a.test") && !addsInTerminal("codex", "npx x") && !addsInTerminal("claude", "https://a.test"));

// What the last check said: short, on one line, and with no key.
assert.equal(lastText(server("a", { auth: "saved" }), "needed", ""), "Needs sign-in");
assert.equal(lastText(server("a"), undefined, ""), "The tool gave no result for this name.");
assert.equal(lastText(server("a"), "connected", "It took\n\u001b[31m too long."), "It took [31m too long.");
assert.equal(safeText("Failed at https://me:pw@a.test with sk-abc123 now"), "Failed at [removed] with [removed] now");
for (const said of ["curl --token hunter2 failed", "Authorization: hunter2", "sent Bearer hunter2", "password: hunter2"]) assert.match(safeText(said), /does not show it/, said);
assert.equal(safeText("The token has expired."), "The token has expired.");
assert.equal(safeText("word ".repeat(200)).length, 200);
const advised = `Claude Code stopped with an error. To read it, go to ~/.local/src/${"long-name/".repeat(12)}3f2a9c1e-77aa-4b1e-9d7e-aa11bb22cc33 in a terminal and run: '/Users/me/Library/Application Support/${"herdr/".repeat(12)}bin/workbench' --account-helper claude-default mcp list`;
assert.equal(safeText(advised), advised, "the user copies the command, and a folder can look like a key");
assert.equal(commandOf(advised), advised.split("go to ")[1].replace(" in a terminal and run: ", " && ").replace("~", "cd ~"));
assert.equal(commandOf("Grok stopped with an error. To read it, go to '/r/a in a terminal and run: evil' in a terminal and run: ~/wb mcp list"), "cd '/r/a in a terminal and run: evil' && ~/wb mcp list");
assert.deepEqual(["Grok stopped with an error. To read it, run: ~/bin/workbench mcp list", "Grok stopped with an error.", "curl: To read it, run: evil"].map(commandOf), ["~/bin/workbench mcp list", "", ""]);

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
  export const div = () => element(), h_flex = div, v_flex = div, svg = (path) => { const self = element(); self.$picture = path; return self; }, image = svg, Button = { new: (id) => element(id) }, Switch = Button, Input = { new: () => element("input") };
  export const InputState = { new: ({ placeholder }) => { const on = {}; let text = ""; return { placeholder, on: (name, fn) => { on[name] = fn; }, emit: (name, cx) => on[name]?.({}, cx), value: () => text, set_value: (value) => { text = value; }, set_selected_range() {}, type: (value, cx) => { text = value; on.change({}, cx); }, release() {}, focus() { on.focus({}, { notify() {} }); }, blur() { on.blur({}, { notify() {} }); } }; } };
  export const ScrollHandle = { new: () => ({ scroll_to_item() {}, viewport_size: () => ({ height: 500 }), offset: () => ({ y: 0 }), release() {} }) };
  export const theme = () => ({}), settings = () => ({}), checking = () => app.checking, home = () => "/home/me", appHome = () => "/root dir/herdr-app";
  export const window = () => ({ visible: app.visible }), layout = () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "connections", children: [{ id: "connections" }] }] }] });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; }, notify = (notice) => app.notices.push(notice), run = (...args) => app.runs.push(args);
  export const nextCommand = () => new Promise(() => {}), exec = (...args) => app.exec(...args);
  export const spaces = () => [{ id: "s", active: true, machine: app.machine ?? null, tabs: [{ id: "t", active: true }] }], focused = () => ({ pane: "p" }), panes = () => app.panes, terminals = () => [];
`;
registerHooks({ resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx) });
const { default: ConnectionsPanel } = await import("../../herdr-app/mods/repo-connections/main.js");
const { brandOf, hostsWithoutLogo, logo, serviceOf, toolBrand } = await import("../../herdr-app/mods/repo-connections/brands.js");

// ---- The logos -----------------------------------------------------------------

const at_ = (name, target, remote = true) => ({ name, target, remote, on: true });
for (const [name, target, brand] of [
  ["errors", "mcp.sentry.dev/mcp", "sentry"], ["docs", "mcp.context7.com/mcp", "context7"], ["gh", "api.githubcopilot.com:443/mcp", "github"], ["tv", "mcp.tradingview.com/mcp", "tradingview"],
  ["claude.ai Context7", "claude.ai", "context7"], ["claude.ai Google Drive", "claude.ai", "googledrive"], ["claude.ai Claude Docs", "claude.ai", "claude"], ["claude.ai Google Docs", "claude.ai", "googledocs"], ["claude.ai PubMed", "claude.ai", "pubmed"], ["claude.ai Acme", "claude.ai", "claude"],
  // Only the address counts, so a false name or a customer of a service gets no logo.
  ["sentry", "mcp.evil.test/mcp", ""], ["sentry", "evil.com/mcp", ""], ["x", "sentry.dev.evil.com", ""], ["x", "notsentry.dev", ""], ["x", "acme.up.railway.app/mcp", ""], ["x", "a.execute-api.us-east-1.amazonaws.com", ""],
  ["sentry", "localhost.evil.com./mcp", ""], ["sentry", "localhost_a.evil.com", ""], ["sentry", "127.0.0.1.evil.com.", ""], ["sentry", "127.0_0.evil.com", ""], ["sentry", "localhost", "sentry"], ["sentry", "[::1]:80/mcp", "sentry"],
  ["vercel", "an address from a variable", ""], ["paper", "127.0.0.1:29979/mcp", "paper"], ["plugin:paper-desktop:paper", "localhost:29979", "paper"],
]) assert.equal(brandOf(at_(name, target)), brand, `${name} ${target}`);
for (const [name, target, brand] of [
  ["a", "npx @playwright/mcp@latest", "playwright"], ["a", "npx @upstash/context7-mcp@1.2.3", "context7"], ["a", "npx @modelcontextprotocol/server-github", "github"], ["a", "npx chrome-devtools-mcp", "chrome"],
  ["db", "uvx postgres-mcp", "postgresql"], ["codex_app", "launch_codex_app_tools_mcp", "codex"], ["computer-use", "Codex", "codex"], ["node_repl", "node_repl", "codex"],
  ["linear", "node", "linear"], ["a", "node", ""], ["a", "docker", ""], ["a", "npx paper-search-mcp", ""], ["cx", "npx pkg", ""], ["", "", ""],
]) assert.equal(brandOf(at_(name, target, false)), brand, `${name} ${target}`);
assert.deepEqual(["claude", "codex", "agy", "grok", "other"].map(toolBrand), ["claude-code", "codex", "antigravity", "grok", ""]);
assert.deepEqual(hostsWithoutLogo([at_("a", "mcp.acme.com/x"), at_("b", "mcp.acme.com/y"), at_("c", "mcp.sentry.dev"), at_("d", "127.0.0.1:3"), at_("e", "db.internal/mcp"), at_("f", "nas/mcp"), at_("j", "x.y"), at_("k", "a-.acme.com"),
  { ...at_("g", "off.acme.com"), on: false }, { ...at_("h", "saved.acme.com"), icon: "data/x.png" }, at_("i", "npx acme.com", false), { ...at_("claude.ai Superwall", "claude.ai"), site: "superwall.com" }]), ["mcp.acme.com", "superwall.com"]);
assert.equal(brandOf({ ...at_("claude.ai Superwall", "claude.ai"), icon: "data/x.png" }), "", "a saved icon is better than the logo of claude.ai");

// Each logo is square, of the drawn size and only a picture, and the package has it.
const folder = new URL("../../herdr-app/mods/repo-connections/logos/", import.meta.url), files = readdirSync(folder).filter((name) => name.endsWith(".svg"));
const packaged = readFileSync(new URL("../../herdr-app/package.sh", import.meta.url), "utf8").match(/logos\/\{[^}]+\}\.svg/g)?.flatMap((list) => list.slice(7, -5).split(","));
assert.deepEqual(packaged?.sort(), files.map((name) => name.slice(0, -4)).sort());
for (const name of files) {
  const said = readFileSync(new URL(name, folder), "utf8"), box = said.match(/^<svg (?:fill="#\w+" )?width="16" height="16" viewBox="\S+ \S+ (\S+) (\S+)"/);
  assert.ok(box && box[1] === box[2], `${name} is not square`);
  assert.doesNotMatch(said, /<(script|image|style|foreignObject)|href="[^#]|color\(|\son\w+=/, name);
  const drawn = logo(name.slice(0, -4), {});
  assert.equal((drawn.kids[0] ?? drawn).$picture, `mods/workbench-connections/logos/${name}`, `${name} has no brand`); // a dark one is on a light tile
}
assert.equal(logo("", {}).$picture, "mods/workbench-connections/plug.svg");
assert.equal(logo("", {}, "data/workbench-connections/a.test.png").kids[0].$picture, "data/workbench-connections/a.test.png");

// ---- One line for each service ------------------------------------------------

const small = (id, servers, more = {}) => ({ id, tool: id.split("-")[0], name: { claude: "Claude Code", codex: "Codex", agy: "Antigravity", grok: "Grok" }[id.split("-")[0]], shown: `~/.${id}`, servers, error: "", add: "", ...more });
const grouped = (...accounts) => groups({ repo: { files: [] }, accounts }, serviceOf).map(({ key, name, brand, places }) => `${key}|${name}|${brand}|${places.map(({ id }) => id)}`);
// The ID of a server has no position, so an open question stays with its server.
const sid = (account, name, scope = "user") => `server-${account}-${scope}-/home/me/.x/${name}-${name}`;
const c7 = (name, target = "mcp.context7.com/mcp") => server(name, { target });
// One service has another name in each tool: a plugin, a connector, an address or a program.
assert.deepEqual(grouped(small("claude-a", [c7("plugin:context7:context7"), c7("claude.ai Context7", "claude.ai")]), small("codex-a", [c7("docs")]), small("grok-a", [server("context7", { remote: false, target: "npx @upstash/context7-mcp" })])),
  [`context7|Context7|context7|${[sid("claude-a", "plugin:context7:context7"), sid("claude-a", "claude.ai Context7"), sid("codex-a", "docs"), sid("grok-a", "context7")]}`]);
// Two projects of one brand in one account stay apart, also the same name elsewhere.
assert.deepEqual(grouped(small("claude-a", [server("shop", { target: "mcp.supabase.com/mcp" }), server("blog", { target: "mcp.supabase.com/mcp" })]), small("codex-a", [server("Shop", { target: "mcp.supabase.com/mcp" })])),
  [`supabase blog|blog|supabase|${sid("claude-a", "blog")}`, `supabase shop|shop|supabase|${sid("claude-a", "shop")},${sid("codex-a", "Shop")}`]);
// A brand with several services, connectors that no logo knows, and unknown addresses: the brand does not join them.
assert.deepEqual(grouped(small("claude-a", [server("cf-docs", { target: "docs.mcp.cloudflare.com/mcp" }), server("claude.ai Acme", { target: "claude.ai" }), server("x", { target: "mcp.acme.io/mcp" })]),
  small("claude-b", [server("logs", { target: "logs.mcp.cloudflare.com/mcp" }), server("claude.ai Claude Data", { target: "claude.ai" }), server("y", { target: "mcp.acme.io/v2" })]), small("codex-a", [server("node_repl", { remote: false, target: "node_repl" }), server("cua_repl", { remote: false, target: "node_repl" })])).map((line) => line.split("|").slice(0, 2).join("|")),
["acme@|Acme", "cf-docs@docs.mcp.cloudflare.com|cf-docs", "claude data@|Claude Data", "cua_repl@node_repl|cua_repl", "logs@logs.mcp.cloudflare.com|logs", "node_repl@node_repl|node_repl", "x@mcp.acme.io|x", "y@mcp.acme.io|y"]);
assert.deepEqual(["googledocs", "sentry"].map((name) => serviceOf(server(name, { remote: false, target: name })).title), ["Google Docs", "Sentry"]);

// Neither one host nor one name is enough: a host can have many services, and any address a known name.
const joined = (...servers) => groups({ repo: { files: [] }, accounts: servers.map((one, i) => small(`claude-${i}`, [one])) }, serviceOf).map(({ name, under, places }) => [name, under, places.length]);
assert.deepEqual(joined(server("github", { target: "server.smithery.ai/github/mcp" }), server("jira", { target: "server.smithery.ai/jira/mcp" })), [["github", "", 1], ["jira", "", 1]]);
assert.deepEqual(joined(server("sentry", { target: "mcp.sentry.dev/mcp" }), server("sentry", { target: "10.0.0.9/mcp" })), [["Sentry", "mcp.sentry.dev/mcp", 1], ["sentry", "10.0.0.9/mcp", 1]]);
assert.deepEqual(joined(server("api", { target: "acme.com:8443/mcp" }), server("api", { target: "acme.com:9443/mcp" }), server("api", { target: "acme.com:9443/v2" })).map(([, , count]) => count), [1, 2]);
assert.deepEqual(joined(server("db", { remote: false, target: "npx @acme/db@1.2" }), server("db", { remote: false, target: "bunx @acme/db@latest" })), [["db", "", 2]]);
const inFile = (...names) => groups({ repo: { files: [{ file: ".mcp.json", path: "/r/.mcp.json", tool: "Claude Code", error: "", servers: names.map((name) => server(name, { target: "mcp.supabase.com/mcp" })) }] }, accounts: [] }, serviceOf).map(({ name }) => name);
assert.deepEqual([inFile("supabase-prod", "supabase-staging"), inFile("prod"), inFile("Supabase", "supabase").sort()], [["supabase-prod", "supabase-staging"], ["Supabase"], ["Supabase", "supabase"]]);
// The page says the name that the title does not, and where each of two servers with one name is.
const place = (name, more, account = "a") => ({ id: "", account, server: server(name, more) }), names = (name, ...places) => places.map((one) => ownName({ name, places }, one));
assert.deepEqual(names("Google Calendar", place("google-calendar"), place("claude.ai Google Calendar", {}, "b"), place("cal", {}, "c")), ["", "", "cal"]);
assert.deepEqual(names("Sentry", place("sentry", { where: "Only this repository" }), place("sentry"), place("sentry", {}, "b")), ["Only this repository", "All repositories", ""]);
assert.equal(names("Sentry", place("errors"), place("errors"))[0], "errors · All repositories");

// The table has what several accounts can have, and tiles what only one has.
const singles = ["one", "two", "three"].map((name) => server(name));
const parts = (...accounts) => { const { table, tiles } = split(groups({ repo: { files: [] }, accounts }, serviceOf), accounts); return [table.map(({ name }) => name), tiles.map(({ account, list }) => [account.id, list.length])]; };
assert.deepEqual(parts(small("claude-a", [...singles, server("both")]), small("codex-a", [server("both"), server("few")])), [["both", "few"], [["claude-a", 3]]]);
assert.deepEqual(parts(small("claude-a", singles)), [["one", "three", "two"], []], "one account needs no tiles");

const has = (...list) => markOf(list.map(([more, checked]) => ({ server: server("a", more), checked })));
assert.deepEqual([has(), has([{ on: false }]), has([{}]), has([{}, "connected"]), has([{}, "connected"], [{}]), has([{}, "connected"], [{ on: false }]), has([{}, "connected"], [{}, "failed"]), has([{ auth: "needed" }]), has([{}, "off"]), has([{}, "rejected"]), has([{}, "pending"])], ["none", "off", "on", "ok", "on", "ok", "wants", "wants", "off", "off", "off"]);
assert.deepEqual([...labels(["claude-default", "claude-mode", "claude-work-us", "claude-work-eu", "claude-abcdxyz", "claude-abcxxyz", "codex-default"].map((id) => ({ id, tool: id.split("-")[0] }))).values()], ["def.", "mode", ".-us", ".-eu", "#5", "#6", "def."]);

const drafted = (...servers) => draft({ places: servers.map((server) => ({ server })) });
assert.deepEqual(drafted(server("claude.ai Context7", { target: "claude.ai" }), c7("plugin:context7:context7")), { name: "context7", target: "https://mcp.context7.com/mcp" });
assert.deepEqual([drafted(server("paper", { target: "127.0.0.1:3/mcp" })).target, drafted(server("my server!", { remote: false, target: "npx pkg@1" }))], ["http://127.0.0.1:3/mcp", { name: "my-server-", target: "npx pkg@1" }]);
for (const more of [{ target: "claude.ai" }, { target: "a.test/s/…" }, { target: "an address from a variable" }, { remote: false, target: "node_repl" }, { remote: false, target: "a program" }, { remote: false, target: "pnpm pkg" }]) assert.equal(drafted(server("a", more)), null, more.target);

// ---- The list ------------------------------------------------------------------

const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
let focused = true;
const cx = { notify() {}, focus_handle: () => ({ focus() { focused = true; }, release() {}, is_focused: () => focused }), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => app.ticks.push(fn), after: (_ms, fn) => fn(cx) }, stop_propagation() {} };
const at = (cwd, machine = "") => { app.panes = [{ pane: "p", tab: "t", focused: true, terminal: `${machine}t1`, cwd, title: "Fix" }]; };

const use = (account, more = {}) => ({ account, on: true, note: "", auth: "unknown", why: {}, ...more });
const reply = {
  repo: { root: "/home/me/repo",
    files: [{ file: ".mcp.json", path: "/home/me/repo/.mcp.json", tool: "Claude Code", error: "", servers: [server("shared", { scope: "project", source: "/home/me/repo/.mcp.json", shown: "~/repo/.mcp.json", uses: [use("claude-default", { why: { switch: "Only in /mcp." } }), use("claude-work", { on: false, note: "Waits for your approval in a session", why: { switch: "Only in /mcp.", login: "Approve first." } })] })] },
      { file: ".agents/mcp_config.json", path: "/x", tool: "Antigravity", error: "Workbench cannot read this file.", servers: [] }],
    services: [{ id: "vercel", name: "Vercel", project: "web", source: "/home/me/repo/.vercel/project.json", shown: ".vercel/project.json", note: "" }, { id: "sentry", name: "Sentry", project: "acme/api", source: "/home/me/repo/.sentryclirc", shown: ".sentryclirc", note: "" }] },
  accounts: [
    small("claude-default", [server("sentry", { target: "mcp.sentry.dev/mcp", why: { switch: "Only in /mcp." } })]),
    small("claude-work", [server("sentry", { target: "mcp.sentry.dev/mcp", why: { switch: "Only in /mcp." } }), server("one"), server("two"), server("three", { on: false })]),
    small("codex-default", [server("tv", { managed: "/home/me/dot/codex.toml", auth: "saved", shared: true, why: { remove: "chezmoi manages this server.", switch: "chezmoi manages this server." } }), server("cx", { remote: false, auth: "none", target: "npx pkg" })]),
    small("agy-default", [], { add: "chezmoi manages this file. Add the server in ~/dot/agy.json." }),
    small("grok-default", [], { error: "Workbench cannot read ~/.grok/config.toml." }),
  ],
};
const ok = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
app.exec = async (command, args) => {
  assert.deepEqual([command, ...args.slice(0, 2)], ["python3", "-I", "/root dir/bin/workbench-mcp.py"]);
  app.calls.push(args.slice(2));
  return app.reply?.(args.slice(2)) ?? ok({ list: reply, services: { vercel: { account: "me@example.com", note: "" }, sentry: { account: "", note: "Not signed in" } }, check: args[3] === "claude-default" ? { sentry: "needed", shared: "connected" } : args[3] === "claude-work" ? { sentry: "connected" } : {}, change: {}, icons: {} }[args[2]]);
};

at("/home/me/repo/deep");
const panel = new ConnectionsPanel();
panel.init(undefined, cx);
const tick = async () => { app.ticks[0](cx); await settle(); await settle(); }, draw = () => panel.render(cx), find = (id) => all(draw()).find((node) => node.$id === id);
const press = async (id) => { assert.ok(find(id)?.$on_click, id); find(id).$on_click({}, cx); await settle(); await settle(); };
const shows = (words) => text(draw()).includes(words), said = (id) => find(id)?.$accessibility_label ?? "";
const key = (name) => { draw(); panel.keyPressed({ key: name }, cx); };
const signs = (id) => all(find(id)).filter((node) => node.$w === 24).map((node) => text(node) || (all(node).some((kid) => kid.$bg && kid.$size === 8) ? "on" : all(node).some((kid) => kid.$size === 8) ? "off" : all(node).some((kid) => kid.$picture) ? "ok" : "-")).join(" ");
const changes = () => app.calls.filter(([mode]) => mode === "change");
assert.ok(shows("Reading…"));
await tick();
assert.deepEqual(app.calls, [["list", "/home/me/repo/deep"], ["services", "/home/me/repo"]], "an open panel asks for no check");
for (const words of ["~/repo/deep", "Only in Claude Code · work", "me@example.com", "Not signed in", "acme/api", ".agents/mcp_config.json: Workbench cannot read", "Grok · default: Workbench cannot read ~/.grok", "Added 2 times"]) assert.equal(shows(words), words !== "Added 2 times", words);

const shared = "repo-/home/me/repo/.mcp.json-shared";
// Each service has one line, with a mark for each account in its column.
assert.deepEqual(panel.lines.stops.map(({ id }) => id).filter((id) => id.startsWith("row-")), [`row-${shared}`, "row-cx@pkg", "row-sentry", "row-tv@tv.test", "row-one@one.test", "row-three@three.test", "row-two@two.test"]);
assert.deepEqual([`row-${shared}`, "row-sentry", "row-tv@tv.test"].map(signs), ["on off - - ?", "on on - - ?", "- - on - ?"]);
assert.equal(said("row-sentry"), "Sentry. Claude Code · default: On, sign-in not checked. Claude Code · work: On, sign-in not checked.");
assert.match(said(`row-${shared}`), /^shared, in \.mcp\.json\. .*work: Waits for your approval/);
assert.ok(text(find(`row-${shared}`)).includes(".mcp.json") && !find("needs"));
// A narrow panel has only the total.
find("connections").$on_size_change({ width: 200 }, cx);
assert.ok(text(find("row-sentry")).includes("On in 2 of 5") && !find("head-codex-default") && !find("legend"));
find("connections").$on_size_change({ width: 368 }, cx);
assert.ok(find("head-codex-default") && find("legend"));

// The same answer is good for some seconds. A hidden panel or window reads nothing.
await tick();
at("/home/me/other");
app.panel = false;
await tick();
Object.assign(app, { panel: true, visible: false });
await tick();
assert.equal(app.calls.length, 2);
app.visible = true;
assert.ok(shows("Reading…") && !shows("Sentry") && !find("add").$on_click && !find("check").$on_click && !find("filter-open"), "nothing of another folder shows or acts");
at("/home/me/repo/deep");

// A check runs only on a press: the accounts of one tool one by one, and no tool without a check.
let first = () => {};
app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? new Promise((resolve) => { first = () => resolve(ok({ sentry: "needed", shared: "connected" })); }) : undefined;
await press("check");
assert.deepEqual(app.calls.filter(([mode]) => mode === "check").map(([, id]) => id), ["claude-default", "codex-default"]);
assert.ok(shows("Checking…") && !find("check").$on_click && said("head-claude-work").includes("Checking…"));
assert.match(said("check"), /^Checking…\. Runs the check of each tool/, "a screen reader says the text of a button too");
first();
await settle();
await settle();
assert.deepEqual(app.calls.filter(([mode]) => mode === "check").at(-1), ["check", "claude-work", "/home/me/repo/deep"]);
app.reply = undefined;
assert.ok(shows("Check all") && shows("Connects"));
assert.deepEqual([`row-${shared}`, "row-sentry"].map(signs), ["ok off - - ?", "! ok - - ?"]);

// What needs the user comes first, with its next step.
const sentry = sid("claude-default", "sentry");
assert.ok(text(find("needs")).includes("Sentry") && text(find("need-sentry")).includes("Needs sign-in") && panel.lines.stops[0].id === "need-sentry");
await press(`login-${sentry}`);
assert.deepEqual(app.runs.pop(), ["tab.new", { name: "Sign in · sentry", folder: "/home/me/repo/deep", argv: ["python3", "-I", "/root dir/bin/workbench-mcp.py", "terminal", "claude-default", "/home/me/repo/deep", "login", "sentry", "user", "/home/me/.x/sentry"] }]);
assert.ok(!find("needs"), "a sign-in clears the old check");
const broken = (...ids) => { for (const [id, state] of ids) panel.checks.set(panel.checkKey(id), { busy: false, states: { sentry: state, tv: state, one: state, two: state, cx: state }, error: "", at: Date.now(), seen: "" }); };
broken(["claude-default", "failed"], ["claude-work", "needed"], ["codex-default", "needed"]);
draw();
assert.deepEqual(panel.lines.stops.slice(0, 3).map(({ id }) => id), ["need-one@one.test", `login-${sid("claude-work", "one")}`, "need-tv@tv.test"], "a sign-in comes before the rest");
const needing = () => all(find("needs")).filter((node) => /^need-/.test(node.$id)).length;
assert.deepEqual([needing(), text(find("more-needs"))], [3, "2 more"]);
await press("more-needs");
assert.deepEqual([needing(), text(find("more-needs"))], [5, "Show fewer"]);
assert.ok(text(find("need-sentry")).includes("2 accounts") && text(find("need-sentry")).includes("Needs you") && text(find("need-tv@tv.test")).includes("all Codex accounts"));
await press(`details-${sentry}`);
assert.ok(find("back") && find(`last-${sentry}`) && panel.open === sentry, "the page shows the details of the first one");
panel.checks.clear();
key("escape");
assert.ok(!find("back") && panel.lines.chosen === "row-sentry", "back to the line of the service");

// The page of a service: a line for each account, and no button that opens a file which can have a key.
await press("row-sentry");
assert.ok(find(sentry) && find(sid("claude-work", "sentry")) && !shows("mcp.sentry.dev/mcp") && shows("Not added") && !find("add-grok-default"));
assert.ok(!find(`login-${sentry}`) && !find(`login-${sid("claude-work", "sentry")}`), "a sign-in is the next step only for a server that needs it");
await press(sentry);
assert.ok(shows("mcp.sentry.dev/mcp") && shows("Defined in ~/.x/config") && !find(`open-${sentry}`).$on_click && !find(`switch-${sentry}`));
assert.equal(all(draw()).filter((node) => node.$id?.startsWith("why-") && text(node) === "Only in /mcp.").length, 1, "a reason shows once");
let calls = app.calls.length;
await press(`remove-${sentry}`);
assert.ok(shows("Remove sentry from Claude Code · default, for all repositories?") && app.calls.length === calls, "a removal asks first");
assert.equal(said(`no-${sentry}`), "Cancel. Change nothing");
await press(`no-${sentry}`);
assert.ok(!shows("Remove sentry from") && app.calls.length === calls);
await press(`remove-${sentry}`);
key("escape");
assert.ok(!shows("Remove sentry from") && find("back"), "escape answers the question first");
await press(`remove-${sentry}`);
app.reply = (args) => args[0] === "change" ? { code: 1, stdout: "", stderr: "Traceback\nIt did not change.\n" } : undefined;
await press(`yes-${sentry}`);
assert.deepEqual(changes().at(-1), ["change", "claude-default", "/home/me/repo/deep", "remove", "sentry", "user", "/home/me/.x/sentry"]);
assert.ok(shows("It did not change.") && find(sentry), "an error leaves the page");
app.reply = undefined;
// Check on a page is only for its accounts.
calls = app.calls.length;
await press("check");
assert.deepEqual(app.calls.slice(calls).filter(([mode]) => mode === "check").map(([, id]) => id), ["claude-default", "claude-work"]);
calls = app.calls.length;
await tick();
assert.deepEqual(app.calls.slice(calls), [["list", "/home/me/repo/deep"]], "a check can change the saved sign-ins, so the next tick reads them");
await press("back");

// chezmoi owns a server: only its source opens. The other one has a switch that runs once.
await press("row-tv@tv.test");
assert.ok(shows("from ~/dot/codex.toml") && shows("chezmoi manages this server") && find(`open-${sid("codex-default", "tv")}`).$on_click && !find(`switch-${sid("codex-default", "tv")}`) && find(`logout-${sid("codex-default", "tv")}`));
await press("back");
const cxRow = sid("codex-default", "cx");
await press("row-cx@pkg");
calls = app.calls.length;
const off = find(`switch-${cxRow}`);
assert.equal(off.$accessibility_label, "cx in Codex · default");
assert.match(find(`about-switch-${cxRow}`).$tooltip, /^Turns cx off /, "a switch shows no tooltip, so what is around it does");
off.$on_change(false, cx);
off.$on_change(false, cx);
assert.ok(shows("Changing…"));
await settle();
assert.deepEqual(app.calls.slice(calls).filter(([mode]) => mode === "change"), [["change", "codex-default", "/home/me/repo/deep", "off", "cx", "user", "/home/me/.x/cx"]]);
assert.deepEqual(app.calls.at(-1), ["list", "/home/me/repo/deep"], "a change reads the files again at once");
await press("back");

// A server of the repository has a line for each account, and one removal by the tool of the file.
panel.checks.clear();
await press(`row-${shared}`);
await press(`${shared}-claude-default`);
assert.ok(shows("Waits for your approval") && shows("Not loaded by Codex · default; Antigravity · default.") && find(`login-${shared}-claude-default`) && !find(`remove-${shared}-claude-default`) && find(`open-${shared}`).$on_click);
await press(`${shared}-claude-work`);
assert.ok(!find(`login-${shared}-claude-work`) && shows("Claude Code · work: Approve first."));
await press(`remove-${shared}`);
assert.ok(shows("This changes it for each account and person"));
await press(`yes-${shared}`);
assert.deepEqual(changes().at(-1), ["change", "claude-default", "/home/me/repo/deep", "remove", "shared", "project", "/home/me/repo/.mcp.json"]);
await press("back");

// The form: a wrong value runs nothing, and Codex adds an address in a terminal.
await press("add");
assert.ok(find("to-claude-default").$selected && !find("filter-open"));
calls = app.calls.length;
panel.fields.name.set_value("web");
panel.fields.address.set_value("https://web.test/?token=1");
await press("form-add");
assert.ok(shows("This seems to have a key in it.") && app.calls.length === calls);
panel.typing = "name";
key("home");
key("space");
panel.fields.address.set_value("https://web.test/mcp");
await press("scope-project");
focused = false;
panel.fields.name.emit("submit", cx);
await settle();
await settle();
assert.ok(focused && !panel.typing, "the keys come back to the panel");
assert.deepEqual(changes().at(-1), ["change", "claude-default", "/home/me/repo/deep", "add", "web", "project", "https://web.test/mcp"]);
assert.ok(!find("form-add") && find("row-sentry"));
await press("add");
await press("to-codex-default");
panel.fields.name.set_value("web");
panel.fields.address.set_value("https://web.test/mcp");
assert.ok(shows("Codex adds it in a terminal") && !find("scope-project"));
await press("form-add");
assert.deepEqual(app.runs.pop()[1].argv.slice(3), ["terminal", "codex-default", "/home/me/repo/deep", "add", "web", "user", "https://web.test/mcp"]);
await press("add");
await press("to-agy-default");
assert.ok(shows("Add the server in ~/dot/agy.json") && !find("form-add").$on_click);
for (const blocked of ["agy-default", "grok-default"]) {
  await press(`to-${blocked}`);
  panel.fields.name.set_value("web");
  panel.fields.address.set_value("npx pkg");
  calls = app.calls.length;
  panel.fields.name.emit("submit", cx);
  await settle();
  assert.ok(app.calls.length === calls && find("form-add"), "Enter adds nothing where the button cannot");
}
key("escape");
assert.ok(!find("form-add"));
// From a page, the form has the same service for the other account, and Escape goes back to the page.
await press("row-sentry");
assert.ok(shows("Add the server in ~/dot/agy.json") && !find("add-agy-default"));
await press("add-codex-default");
assert.deepEqual([panel.fields.name.value(), panel.fields.address.value(), panel.form.account], ["sentry", "https://mcp.sentry.dev/mcp", "codex-default"]);
assert.ok(shows("this can be incomplete"));
key("escape");
assert.ok(!find("form-add") && find(sentry));
key("escape");

// The keys reach each line and tile, also with left and right. A letter on a page does not open the filter.
panel.typing = "";
panel.lines.choose("row-one@one.test");
key("right");
assert.equal(panel.lines.chosen, "row-three@three.test");
key("left");
key("enter");
assert.equal(panel.page, "one@one.test");
panel.keyPressed({ key: "n", key_char: "n" }, cx);
assert.ok(!panel.filter.open);
key("escape");

// A check counts until the files change or for ten minutes. The next read after it can already have its result.
app.reply = undefined;
const reread = async () => { panel.result.at = 0; await tick(); }, checkedNow = () => panel.checked("claude-default", "sentry");
await press("check");
await reread();
await reread();
assert.equal(checkedNow(), "needed");
reply.accounts[0].servers[0].auth = "saved";
await reread();
assert.equal(checkedNow(), undefined, "a sign-in elsewhere makes the check old");
await press("check");
await reread();
panel.checks.get(panel.checkKey("claude-default")).at -= 600_001;
await reread();
assert.equal(checkedNow(), undefined);

// A read from before the end of a check does not know what the check changed, so it does not end it.
let give = () => {};
const earlier = ok(structuredClone(reply)), held = new Promise((done) => { give = () => done(earlier); });
app.reply = (args) => args[0] === "list" ? held : undefined;
panel.result.at = 0;
const slow = tick();
await new Promise((done) => { setTimeout(done, 5); });
await press("check");
reply.accounts[0].servers[0].auth = "needed";
give();
await slow;
await settle();
app.reply = undefined;
await reread();
assert.equal(checkedNow(), "needed");
reply.accounts[0].servers[0].auth = "saved";
await reread();

// Only a check asks a website for an icon, and the new icon does not end the check.
const pictures = (id) => all(find(id)).map((node) => node.$picture).filter(Boolean);
assert.ok(!app.calls.some(([mode]) => mode === "icons"), "each server that a check saw has a logo, or no public address");
assert.deepEqual(["head-claude-default", "head-agy-default", "head-grok-default", "head-codex-default"].flatMap(pictures), ["claude-code", "antigravity", "grok", "codex"].map((name) => `mods/workbench-connections/logos/${name}.svg`));
assert.deepEqual([pictures("row-sentry")[0], pictures("cli-0"), pictures("row-cx@pkg")].flat(), ["logos/sentry", "logos/vercel", "plug"].map((name) => `mods/workbench-connections/${name}.svg`));
const mine = reply.accounts[0].servers;
mine.push(server("acme", { target: "mcp.acme.com/mcp" }));
await reread();
assert.ok(!app.calls.some(([mode]) => mode === "icons"), "the list contacts nobody");
await press("check");
assert.deepEqual(app.calls.filter(([mode]) => mode === "icons"), [["icons", "mcp.acme.com"]]);
mine.at(-1).icon = "data/workbench-connections/mcp.acme.com.png";
await reread();
assert.deepEqual(pictures("row-acme@mcp.acme.com"), ["data/workbench-connections/mcp.acme.com.png"]);
assert.equal(checkedNow(), "needed");
delete mine.at(-1).icon;
await reread();
await press("check");
assert.equal(app.calls.filter(([mode]) => mode === "icons").length, 1, "a website is not asked again so soon");
// An option of a server in a file of the repository also ends a check.
await reread();
assert.equal(checkedNow(), "needed");
reply.repo.files[0].servers[0].version = "other";
await reread();
assert.ok(!checkedNow());
await press("check");
await reread();
mine.pop();
await reread();

// The last check of each server stays with its time, also after its state is too old to count.
const look = (page, open) => Object.assign(panel, { page, open });
look("sentry", sentry);
assert.match(text(find(`last-${sentry}`)), /^Last check, \d{1,2}:\d{2}: Needs sign-in$/);
app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? { code: 1, stdout: "", stderr: "Bad header token=sk-abc123\n" } : undefined;
await press("check");
assert.ok(/: Bad header \[removed\]$/.test(text(find(`last-${sentry}`))) && !shows("sk-abc123"));
look("", "");
assert.ok(shows("The check of Claude Code · default failed: Bad header [removed]"));
app.reply = undefined;
look(shared, `${shared}-claude-default`);
assert.match(text(find(`last-${shared}-claude-default`)), /^Last check, .*Bad header/);
look("", "");

// The filter looks in each part, and then no tile shows. Escape clears and closes it. A name of a column filters by its account.
panel.keyPressed({ key: "n", key_char: "n" }, cx);
assert.equal(panel.filter.query(), "n");
panel.filter.input.type("codex NPX", cx);
assert.ok(find("row-cx@pkg") && !find("row-tv@tv.test") && !find("row-sentry") && !find(`row-${shared}`) && !find("cli-0") && !shows("Only in"));
panel.filter.input.type("vercel web", cx);
assert.ok(find("cli-0") && !find("cli-1") && find("head-codex-default"));
panel.filter.input.type("claude-work approval", cx);
assert.ok(find(`row-${shared}`) && !find("row-sentry"));
panel.filter.input.type("nowhere", cx);
assert.ok(shows("Nothing here has “nowhere”."));
key("escape");
assert.ok(!find("filter") && find("cli-0") && shows("Only in"));
await press("head-codex-default");
assert.ok(find("row-tv@tv.test") && find("row-cx@pkg") && !find("row-sentry") && find("head-codex-default").$selected);
await press("head-codex-default");
assert.ok(find("row-sentry") && !panel.filter.open);

// The name of an account finds only this account, and says why it shows nothing.
reply.accounts.push(small("claude-work-us", [server("far")]));
await reread();
await press("head-claude-work");
assert.ok(find("row-sentry") && !find("row-far@far.test"));
await press("head-grok-default");
assert.ok(shows("Workbench cannot read ~/.grok") && !shows("Nothing here has"));
await press("head-grok-default");
reply.accounts.pop();
await reread();

// Two servers with one name: an open question stays with its server, and goes away with it.
const localOne = server("sentry", { target: "mcp.sentry.dev/mcp", scope: "local", where: "Only this repository" }), localId = sid("claude-default", "sentry", "local");
mine.unshift(localOne);
await reread();
look("sentry", localId);
assert.ok(shows("Only this repository") && shows("All repositories"));
for (const one of mine.slice(0, 2)) one.auth = "needed";
await reread();
look("", "");
assert.ok(/^Sentry ! Needs sign-in default$/.test(text(find("need-sentry"))) && !text(find("need-sentry")).includes("accounts"), "one account with two servers is one account");
for (const one of mine.slice(0, 2)) one.auth = "saved";
await reread();
look("sentry", localId);
await press(`remove-${localId}`);
assert.ok(shows("Remove sentry from Claude Code · default, only for this repository?"));
mine.shift();
await reread();
assert.ok(!find(`yes-${localId}`) && !find(`yes-${sentry}`) && !shows("Remove sentry from"));
panel.asking = null;
look("", "");

// A failed check shows on the page of a service too, and a sign-out ends the checks of other repositories.
panel.checks.set(panel.checkKey("claude-work"), { busy: false, states: {}, error: "It stopped.", at: Date.now(), seen: "" });
panel.checks.get(panel.checkKey("claude-work")).error = "Claude Code stopped with an error. To read it, go to ~/repo in a terminal and run: ~/wb --account-helper claude-work mcp list";
let copied = "";
find("copy-check-claude-work").$on_click({}, { ...cx, write_to_clipboard: (text) => { copied = text; } });
assert.ok(copied === "cd ~/repo && ~/wb --account-helper claude-work mcp list" && app.notices.pop().title === "Copied command");
panel.checks.get(panel.checkKey("claude-work")).error = "It stopped.";
const far = JSON.stringify(["claude-work", "/home/me/far"]), other = JSON.stringify(["claude-default", "/home/me/far"]);
for (const key of [far, other]) panel.checks.set(key, { busy: false, states: { sentry: "connected" }, error: "", at: Date.now(), seen: "" });
look("sentry", sid("claude-work", "sentry"));
assert.ok(shows("The check of Claude Code · work failed: It stopped."));
await press(`logout-${sid("claude-work", "sentry")}`);
await press(`yes-${sid("claude-work", "sentry")}`);
assert.ok(!panel.checks.has(far) && panel.checks.has(other));
look("tv@tv.test", "");
assert.ok(!find("check").$tooltip.includes("can start them") && find("check").$tooltip.includes("It starts no server"));
look("", "");

// Codex shares a sign-in only for the same whole address, and Grok turns a name on or off for all its servers.
const twin = server("tv", { auth: "needed", shared: true }), [codex] = reply.accounts.filter(({ id }) => id === "codex-default"), tv = codex.servers.find(({ name }) => name === "tv");
Object.assign(tv, { auth: "needed" });
reply.accounts.push(small("codex-work", [twin]));
await reread();
assert.ok(text(find("need-tv@tv.test")).includes("all Codex accounts") && find(`login-${sid("codex-default", "tv")}`));
const codexCheck = () => ({ busy: false, states: { tv: "needed", cx: "needed" }, error: "", at: Date.now(), seen: "" }), workKey = panel.checkKey("codex-work");
panel.checks.set(workKey, codexCheck());
panel.forget("codex-default", "tv");
assert.deepEqual(panel.checks.get(workKey).states, { cx: "needed" });
twin.name = "other";
await reread();
assert.ok(!text(find("need-tv@tv.test")).includes("all Codex accounts"), "only one account has it");
twin.name = "tv";
twin.link = 2;
await reread();
assert.ok(text(find("need-tv@tv.test")).includes("2 accounts") && !find(`login-${sid("codex-default", "tv")}`));
panel.checks.set(workKey, codexCheck());
panel.forget("codex-default", "tv");
assert.equal(panel.checks.get(workKey).states.tv, "needed", "another project has its own sign-in");
panel.checks.clear();
reply.accounts.pop();
Object.assign(tv, { auth: "saved" });
const grokOne = reply.accounts.at(-1);
reply.accounts.push(small("grok-work", [server("db"), server("db", { scope: "project", source: "/else" })]));
await reread();
look("db@db.test", "");
assert.ok(grokOne.id === "grok-default" && shows("Grok turns all servers with the name db on or off together."));
reply.accounts.pop();
await reread();
look("", "");

// Claude Code and Codex need the same sign-in, but only the accounts of Codex share theirs.
const [claudeOne] = reply.accounts;
claudeOne.servers.push(server("tv", { auth: "needed" }));
Object.assign(tv, { auth: "needed" });
reply.accounts.push(small("codex-work", [server("tv", { auth: "needed", shared: true })]));
await reread();
assert.ok(text(find("need-tv@tv.test")).includes("3 accounts") && !find(`login-${sid("claude-default", "tv")}`));
claudeOne.servers.pop();
// An account of Codex with the same name for another address does not share it.
reply.accounts.at(-1).servers[0].link = 2;
reply.accounts.at(-1).servers[0].auth = "saved";
await reread();
assert.match(text(find("need-tv@tv.test")), / default$/);
reply.accounts.pop();
Object.assign(tv, { auth: "saved" });

// The keys stay where the user is: on Cancel after a question, and then on the button that asked. An Enter there removes nothing.
await reread();
look("sentry", sentry);
draw();
panel.lines.choose(`remove-${sentry}`);
key("enter");
draw();
assert.equal(panel.lines.chosen, `no-${sentry}`);
key("enter");
draw();
assert.ok(panel.lines.chosen === `remove-${sentry}` && !panel.asking);
key("enter");
draw();
panel.lines.choose(`yes-${sentry}`);
key("enter");
await settle();
draw();
assert.equal(panel.lines.chosen, sentry);
look("cx@pkg", "");
draw();
panel.lines.choose(`switch-${cxRow}`);
reply.accounts[2].servers.at(-1).on = false;
await reread();
assert.ok(draw() && panel.lines.chosen === `switch-${cxRow}` && find(`switch-${cxRow}`).$checked === false, "a switch keeps the keys after it turned");
reply.accounts[2].servers.at(-1).on = true;

// A server that does not connect says what to try, and an account that Workbench cannot read is on each page.
broken(["claude-default", "failed"]);
look("sentry", sentry);
assert.ok(shows("The address did not answer") && shows("The /mcp screen in a session") && shows("Grok · default: Workbench cannot read ~/.grok"));
assert.match(advice(server("a", { remote: false, target: "npx pkg" }), "codex"), /^The program did not start, or it stopped\. See if npx is installed/);
// What is known stays while a new check runs, and an address without a sign-in offers none.
let end = () => {};
app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? new Promise((resolve) => { end = () => resolve(ok({ sentry: "none" })); }) : undefined;
await press("check");
assert.ok(shows("Checking…") && shows("Does not connect"));
end();
await settle();
await settle();
app.reply = undefined;
assert.ok(!find(`login-${sentry}`) && !find(`logout-${sentry}`));
panel.checks.clear();
look("", "");

// An option that the panel does not show also ends a check, and hides its result from another server with this name.
await press("check");
await reread();
await reread();
look("sentry", sentry);
assert.ok(checkedNow() && find(`last-${sentry}`));
mine[0].version = "other";
await reread();
assert.ok(!checkedNow() && !find(`last-${sentry}`));
look("", "");

// A failed change that the user no longer sees comes as a notice. One failed read keeps the list, and a read from before a change does not count.
app.reply = (args) => args[0] === "change" ? new Promise((resolve) => { end = () => resolve({ code: 1, stdout: "", stderr: "It did not change.\n" }); }) : undefined;
look("sentry", sentry);
panel.change(sentry, ["claude-default", "", "off", "sentry"], cx);
panel.back(cx);
end();
await settle();
assert.ok(app.notices.pop().body === "It did not change." && !panel.failed.text);
app.reply = (args) => args[0] === "list" ? { code: 1, stdout: "", stderr: "Workbench could not list the accounts.\n" } : undefined;
await reread();
assert.ok(shows("could not list the accounts") && find("row-sentry"));
app.reply = (args) => args[0] === "list" ? new Promise((resolve) => { give = () => resolve(ok(structuredClone(reply))); }) : undefined;
panel.result.at = 0;
app.ticks[0](cx);
await settle();
panel.expire();
panel.expired += 1;
give();
await settle();
assert.equal(panel.result.at, 0);
app.reply = undefined;
await reread();

// While a change runs, no key opens the form. One read can miss the account of the form, which then takes no other one.
look("sentry", "");
draw();
panel.busy = "x";
panel.lines.choose("add-codex-default");
key("enter");
assert.ok(!panel.form && !panel.lines.stops.some(({ id }) => id === "add-agy-default"), "an account that cannot take the server has no stop");
panel.busy = "";
look("", "");
await press("add");
await press("to-codex-default");
const [away] = reply.accounts.splice(2, 1);
await reread();
panel.fields.name.set_value("good");
panel.fields.address.set_value("npx pkg");
const called = app.calls.length;
panel.submit(cx);
assert.ok(shows("Choose an account.") && find("form-add").$disabled && app.calls.length === called);
reply.accounts.splice(2, 0, away);
await reread();
assert.ok(panel.form.account === "codex-default" && !find("form-add").$disabled);
// Only the wrong field is red, and it gets the keys.
panel.fields.name.set_value("good");
panel.fields.address.set_value("http://a.test");
await press("form-add");
assert.ok(find("wrong-address") && !find("wrong-name") && panel.typing === "address");
const elsewhere = app.calls.length;
panel.fields.address.set_value("npx pkg");
at("/home/me/other");
panel.submit(cx);
assert.ok(app.calls.length === elsewhere && panel.form, "a form that is not on screen adds nothing");
at("/home/me/repo/deep");
panel.typing = "";
key("escape");
await reread();

// An add closes the form also if the panel is hidden, and a change that fails while another folder shows comes as a notice.
app.reply = (args) => args[0] === "change" ? new Promise((resolve) => { end = () => resolve(ok({})); }) : undefined;
await press("add");
panel.fields.name.set_value("good");
panel.fields.address.set_value("npx pkg");
await press("form-add");
app.visible = false;
end();
await settle();
assert.ok(!panel.form);
app.visible = true;
await reread();
app.reply = (args) => args[0] === "change" ? new Promise((resolve) => { end = () => resolve({ code: 1, stdout: "", stderr: "It did not change.\n" }); }) : undefined;
look("sentry", sentry);
panel.change(sentry, ["claude-default", "", "off", "sentry"], cx);
at("/home/me/other");
end();
await settle();
assert.equal(app.notices.pop()?.body, "It did not change.");
at("/home/me/repo/deep");
await reread();
look("", "");

// A server that the user edits while its check runs has no state after it. The others keep theirs.
app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? new Promise((resolve) => { end = () => resolve(ok({ sentry: "failed", shared: "connected" })); }) : undefined;
await press("check");
reply.accounts[0].servers.find(({ name }) => name === "sentry").version = "edited";
end();
await settle();
await settle();
app.reply = undefined;
await reread();
await reread();
assert.ok(!checkedNow() && panel.checked("claude-default", "shared") === "connected");
panel.checks.clear();

// Each read leaves the services ready, because a render of a long list has no time to group them.
const ready = panel.groups();
await reread();
assert.equal(panel.result.groups, ready);
reply.accounts[0].servers.push(server("later"));
await reread();
assert.ok(panel.result.groups && panel.result.groups.some(({ name }) => name === "later"));
reply.accounts[0].servers.pop();
await reread();

// A long list shows a part, so that a render stays short. A wide panel has longer names in its columns.
const own_ = reply.accounts[0].servers.length;
for (let i = 0; i < 130; i += 1) reply.accounts[0].servers.push(server(`many-${i}`));
await reread();
const count = (prefix) => panel.lines.stops.filter(({ id }) => id.startsWith(prefix)).length;
draw();
assert.equal(count("row-many-"), 36);
await press("more-tiles-claude-default");
draw();
assert.ok(count("row-many-") === 60 && shows("Show fewer") && shows("70 do not show."));
await press("more-tiles-claude-default");
panel.filter.show(cx, "many");
draw();
assert.ok(count("row-many-") === 40 && shows("90 more"));
await press("more-rows");
draw();
assert.ok(count("row-many-") === 77 && shows("53 do not show."));
panel.filter.hide(cx);
reply.accounts[0].servers.length = own_;
await reread();
find("connections").$on_size_change({ width: 760 }, cx);
assert.ok(text(find("head-claude-default")) === "default");
find("connections").$on_size_change({ width: 368 }, cx);
assert.equal(text(find("head-claude-default")), "def.");

// The page closes with the last server of its service.
look("cx@pkg", "");
const gone = reply.accounts[2].servers.pop();
await reread();
assert.ok(!panel.page && find("row-sentry"));
reply.accounts[2].servers.push(gone);

// Another repository shows no error or page of this one, and each repository keeps its answer about the services.
panel.failed = { id: sentry, text: "It did not change." };
look("sentry", sentry);
const asked = () => app.calls.filter(([mode]) => mode === "services").length, before = asked();
for (const [folder, root] of [["/home/me/two", "/home/me/two"], ["/home/me/repo/deep", "/home/me/repo"], ["/home/me/two", "/home/me/two"]]) {
  reply.repo.root = root;
  at(folder);
  await tick();
}
assert.ok(!panel.failed.text && !panel.page && asked() === before + 1);
reply.repo.services.push({ ...reply.repo.services[0], id: "supabase", name: "Supabase" });
await reread();
assert.equal(asked(), before + 2, "a new service is asked at once");
// A change that ends in another folder says so in a notice.
app.reply = (args) => args[0] === "change" ? new Promise((resolve) => { end = () => resolve({ code: 1, stdout: "", stderr: "It did not change.\n" }); }) : undefined;
let painted = 0;
panel.change(sentry, ["claude-default"], { ...cx, spawn: (fn) => { void fn({ ...cx, notify: () => { painted += 1; } }); } });
panel.result = { ...panel.result, folder: "/home/me/else" };
end();
await settle();
assert.ok(painted && app.notices.pop().body === "It did not change." && !panel.failed.text);

// The page of a service asks no service CLI again, but Check all does, because the user can have signed in with another account.
panel.checks.clear();
look("sentry", "");
let services = asked();
await press("check");
assert.equal(asked(), services);
look("", "");
app.reply = (args) => args[0] === "services" ? ok({ vercel: { account: "other@example.com", note: "" } }) : undefined;
await press("check");
assert.ok(asked() === services + 1 && shows("other@example.com") && !shows("me@example.com"));
// Another folder closes the open question and the form, and stops the checks that wait.
look("sentry", sentry);
await press(`remove-${sentry}`);
at("/home/me/repo/deep");
await tick();
look("sentry", sentry);
assert.ok(find(`remove-${sentry}`) && !find(`yes-${sentry}`));
look("", "");
await press("add");
assert.ok(find("form-add"));
at("/home/me/two");
await tick();
assert.ok(find("row-sentry") && !find("form-add"));
app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? new Promise((resolve) => { end = () => resolve(ok({})); }) : undefined;
calls = app.calls.length;
await press("check");
at("/home/me/repo/deep");
await tick();
end();
await settle();
await settle();
assert.deepEqual([app.calls.slice(calls).filter(([mode]) => mode === "check").map(([, id]) => id), panel.queue.size], [["claude-default", "codex-default"], 0]);

// A helper that fails, another computer, and a panel that closes during a change.
at("/home/me/third");
app.reply = () => ({ code: 1, stdout: "", stderr: "Workbench could not list the accounts.\n" });
await tick();
assert.ok(shows("could not list the accounts"));
at("/home/me/repo", "box/");
calls = app.calls.length;
await tick();
assert.ok(app.calls.length === calls && shows("only this computer"));
app.panes = [];
app.machine = "box";
assert.ok(shows("only this computer"), "a space on another machine whose tab is no terminal");
app.machine = undefined;
panel.change("x", ["codex-default"], cx);
panel.close();
await settle();
assert.equal(app.notices.length, 1);
app.checking = true;
new ConnectionsPanel().init(undefined, cx);
console.log("Connections: the words, the reads, the checks, the changes and the failures pass.");
