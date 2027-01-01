#!/usr/bin/env node
// Which servers are one service, and what the table says of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceOf } from "../../../../../herdr-app/mods/connections/model/brands.js";
import { draft, groups, labels, markOf, split } from "../../../../../herdr-app/mods/connections/model/services.js";
import { server, sid, small } from "../support/host.mjs";

const grouped = (...accounts) => groups({ repo: { files: [] }, accounts }).map(({ key, name, brand, places }) => `${key}|${name}|${brand}|${places.map(({ id }) => id)}`);
const c7 = (name, target = "mcp.context7.com/mcp") => server(name, { target });

test("a service with another name in each tool has one line", () => {
  assert.deepEqual(grouped(small("claude-a", [c7("plugin:context7:context7"), c7("claude.ai Context7", "claude.ai")]), small("codex-a", [c7("docs")]), small("grok-a", [server("context7", { remote: false, target: "npx @upstash/context7-mcp" })])),
    [`context7|Context7|context7|${[sid("claude-a", "plugin:context7:context7"), sid("claude-a", "claude.ai Context7"), sid("codex-a", "docs"), sid("grok-a", "context7")]}`]);
});

test("two projects of one brand in one account stay apart", () => {
  assert.deepEqual(grouped(small("claude-a", [server("shop", { target: "mcp.supabase.com/mcp" }), server("blog", { target: "mcp.supabase.com/mcp" })]), small("codex-a", [server("Shop", { target: "mcp.supabase.com/mcp" })])),
    [`supabase blog|blog|supabase|${sid("claude-a", "blog")}`, `supabase shop|shop|supabase|${sid("claude-a", "shop")},${sid("codex-a", "Shop")}`]);
});

test("the brand alone does not join services that no list knows", () => {
  assert.deepEqual(grouped(small("claude-a", [server("cf-docs", { target: "docs.mcp.cloudflare.com/mcp" }), server("claude.ai Acme", { target: "claude.ai" }), server("x", { target: "mcp.acme.io/mcp" })]),
    small("claude-b", [server("logs", { target: "logs.mcp.cloudflare.com/mcp" }), server("claude.ai Claude Data", { target: "claude.ai" }), server("y", { target: "mcp.acme.io/v2" })]), small("codex-a", [server("node_repl", { remote: false, target: "node_repl" }), server("cua_repl", { remote: false, target: "node_repl" })])).map((line) => line.split("|").slice(0, 2).join("|")),
  ["acme@|Acme", "cf-docs@docs.mcp.cloudflare.com|cf-docs", "claude data@|Claude Data", "cua_repl@node_repl|cua_repl", "logs@logs.mcp.cloudflare.com|logs", "node_repl@node_repl|node_repl", "x@mcp.acme.io|x", "y@mcp.acme.io|y"]);
  assert.deepEqual(["googledocs", "sentry"].map((name) => serviceOf(server(name, { remote: false, target: name })).title), ["Google Docs", "Sentry"]);
});

test("neither one host nor one name is enough to join two servers", () => {
  const joined = (...servers) => groups({ repo: { files: [] }, accounts: servers.map((one, i) => small(`claude-${i}`, [one])) }).map(({ name, under, places }) => [name, under, places.length]);
  assert.deepEqual(joined(server("github", { target: "server.smithery.ai/github/mcp" }), server("jira", { target: "server.smithery.ai/jira/mcp" })), [["github", "", 1], ["jira", "", 1]]);
  assert.deepEqual(joined(server("sentry", { target: "mcp.sentry.dev/mcp" }), server("sentry", { target: "10.0.0.9/mcp" })), [["Sentry", "mcp.sentry.dev/mcp", 1], ["sentry", "10.0.0.9/mcp", 1]]);
  assert.deepEqual(joined(server("api", { target: "acme.com:8443/mcp" }), server("api", { target: "acme.com:9443/mcp" }), server("api", { target: "acme.com:9443/v2" })).map(([, , count]) => count), [1, 2]);
  assert.deepEqual(joined(server("db", { remote: false, target: "npx @acme/db@1.2" }), server("db", { remote: false, target: "bunx @acme/db@latest" })), [["db", "", 2]]);
  const inFile = (...names) => groups({ repo: { files: [{ file: ".mcp.json", path: "/r/.mcp.json", tool: "Claude Code", error: "", servers: names.map((name) => server(name, { target: "mcp.supabase.com/mcp" })) }] }, accounts: [] }).map(({ name }) => name);
  assert.deepEqual([inFile("supabase-prod", "supabase-staging"), inFile("prod"), inFile("Supabase", "supabase").sort()], [["supabase-prod", "supabase-staging"], ["Supabase"], ["Supabase", "supabase"]]);
});

test("the page says the name that the title does not, and where each of two servers with one name is", () => {
  const names = (...accounts) => groups({ repo: { files: [] }, accounts: accounts.map((servers, i) => small(`claude-${i}`, servers)) })[0].places.map(({ own }) => own);
  const calendar = (name, target = "calendarmcp.googleapis.com/mcp") => server(name, { target }), sentry = (name, more) => server(name, { target: "mcp.sentry.dev/mcp", ...more });
  assert.deepEqual(names([calendar("google-calendar")], [calendar("claude.ai Google Calendar", "claude.ai")], [calendar("cal")]), ["", "", "cal"]);
  assert.deepEqual(names([sentry("sentry", { where: "Only this repository" }), sentry("sentry")], [sentry("sentry")]), ["Only this repository", "All repositories", ""]);
  assert.equal(names([sentry("errors"), sentry("errors")])[0], "errors · All repositories");
});

test("the table has what several accounts can have, and tiles what only one has", () => {
  const singles = ["one", "two", "three"].map((name) => server(name));
  const parts = (...accounts) => { const { table, tiles } = split(groups({ repo: { files: [] }, accounts }), accounts); return [table.map(({ name }) => name), tiles.map(({ account, list }) => [account.id, list.length])]; };
  assert.deepEqual(parts(small("claude-a", [...singles, server("both")]), small("codex-a", [server("both"), server("few")])), [["both", "few"], [["claude-a", 3]]]);
  assert.deepEqual(parts(small("claude-a", singles)), [["one", "three", "two"], []], "one account needs no tiles");
});

test("the mark of a service in an account, and a short label for each account", () => {
  const has = (...list) => markOf(list.map(([more, checked]) => ({ server: server("a", more), checked })));
  assert.deepEqual([has(), has([{ on: false }]), has([{}]), has([{}, "connected"]), has([{}, "connected"], [{}]), has([{}, "connected"], [{ on: false }]), has([{}, "connected"], [{}, "failed"]), has([{ auth: "needed" }]), has([{}, "off"]), has([{}, "rejected"]), has([{}, "pending"])], ["none", "off", "on", "ok", "on", "ok", "wants", "wants", "off", "off", "wants"]);
  const said = (ids, fits) => [...labels(ids.map((id) => ({ id, tool: id.split("-")[0] })), fits).values()], four = (text) => text.length <= 4;
  assert.deepEqual(said(["claude-default", "claude-mode", "claude-work-us", "claude-work-eu", "claude-abcdxyz", "claude-abcxxyz", "codex-default"], four), ["def.", "mode", ".-us", ".-eu", "#5", "#6", ""], "one account of a tool needs only its logo");
  const narrow = (text) => four(text) && !/m.*m|mode/.test(text);
  assert.deepEqual(said(["claude-mode", "claude-mammogram", "claude-work"], narrow), ["mod.", "ma.", "work"], "wide letters need more room");
  assert.deepEqual(said(["claude-mode", "claude-modern"], narrow), [".ode", ".ern"], "a shorter cut still tells two accounts apart");
});

test("the form gets the same server for another account, or nothing if its address is not whole", () => {
  const drafted = (...servers) => draft({ places: servers.map((server) => ({ server })) });
  assert.deepEqual(drafted(server("claude.ai Context7", { target: "claude.ai", copyable: false }), c7("plugin:context7:context7")), { name: "context7", target: "https://mcp.context7.com/mcp" });
  assert.deepEqual([drafted(server("paper", { target: "127.0.0.1:3/mcp" })).target, drafted(server("my server!", { remote: false, target: "npx pkg@1" }))], ["http://127.0.0.1:3/mcp", { name: "my-server-", target: "npx pkg@1" }]);
  assert.equal(drafted(server("a", { copyable: false })), null);
});
