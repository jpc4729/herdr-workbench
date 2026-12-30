#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { actions, addsInTerminal, advice, authOf, checkAbout, commandOf, draft, formError, groups, inFile, labels, lastText, markOf, names, ownName, question, reasons, safeText, scopes, sharers, split, stateText, waits, wantsUser } from "../../../../herdr-app/mods/connections/model.js";
import { server, sid, small } from "../../support/connections.mjs";
import { fakeHerdr, picture } from "../../support/herdr.mjs";

// The words, logos and groups of Connections.
fakeHerdr();
const { brandOf, hostsWithoutLogo, logo, serviceOf, toolBrand } = await import("../../../../herdr-app/mods/connections/brands.js");

const acts = (...args) => actions(...args).map(({ act }) => act);

test("a switch that is off counts before an old check, and a check before the saved sign-in", () => {
  assert.equal(stateText(server("a")), "On, sign-in not checked");
  assert.equal(stateText(server("a"), "connected"), "Connected");
  assert.equal(stateText(server("a", { auth: "saved" }), "unknown"), "On, signed in", "a check that knows nothing hides nothing");
  assert.equal(stateText(server("a", { auth: "saved" }), "needed"), "Needs sign-in");
  assert.equal(stateText(server("a", { on: false }), "connected"), "Off", "an old check does not hide the switch");
  assert.equal(stateText(server("a", { on: false, note: "Rejected" })), "Rejected");
  assert.equal(authOf(server("a", { auth: "key" }), "failed"), "key");
  assert.ok(wantsUser(server("a", { auth: "needed" })) && wantsUser(server("a"), "failed") && !wantsUser(server("a", { auth: "needed", on: false })) && !wantsUser(server("a", { auth: "needed" }), "connected"));
});

test("a server that waits for approval needs the user, whether the file or the check says it", () => {
  const byFile = [server("a", { on: false, note: "Waits for your approval in a session" })], byCheck = [server("a"), "pending"];
  for (const one of [byFile, byCheck]) {
    assert.ok(waits(...one) && wantsUser(...one) && stateText(...one) === "Waits for your approval");
    assert.match(advice(one[0], "claude", one[1]), /Claude Code asks there/);
  }
  for (const one of [[server("a", { on: false, note: "Rejected" })], [server("a", { on: false }), "pending"], [server("a"), "rejected"]]) assert.ok(!waits(...one) && !wantsUser(...one) && !advice(one[0], "claude", one[1]));
});

test("each server has only the actions that its account and file allow, with a reason for the others", () => {
  assert.deepEqual(acts(server("a"), "codex-1"), ["login", "logout", "off", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "saved" }), "codex-1"), ["logout", "off", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "needed", on: false }), "codex-1"), ["login", "on", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "key" }), "codex-1"), ["off", "remove"]);
  assert.deepEqual(acts(server("a", { remote: false, auth: "none", why: { switch: "No." } }), "claude-1"), ["remove"]);
  assert.deepEqual(acts(server("a", { why: { switch: "chezmoi", remove: "chezmoi" }, auth: "needed" }), "codex-1"), ["login"], "chezmoi owns the settings, not the sign-in");
  assert.deepEqual(reasons(server("a"), [{ switch: "No.", login: "Not here.", logout: "Not here." }]), ["No.", "Not here."]);
  assert.deepEqual(reasons(server("a", { remote: false }), [{ remove: "No.", login: "Not here." }, { remove: "No." }]), ["No."]);
});

test("a removal and a sign-out ask first, with who loses the server", () => {
  const removed = question("remove", server("a", { scope: "project", shown: "~/r/.mcp.json" }), "Claude Code · one");
  assert.ok(removed.title === "Remove a from ~/r/.mcp.json?" && /each account and person/.test(removed.detail) && removed.destructive);
  assert.ok(!question("logout", server("a"), "x").destructive && !question("off", server("a"), "x") && !question("login", server("a"), "x"));
  assert.match(question("logout", server("a", { shared: true }), "Codex · one").title, /all Codex accounts/, "the accounts share a Keychain entry");
});

test("each tool has its own places for a server", () => {
  assert.match(advice(server("a", { remote: false, target: "npx pkg" }), "codex", "failed"), /^The program did not start, or it stopped\. See if npx is installed/);
  const remover = (tool, accounts) => inFile({ key: "k", file: { file: "f", tool }, server: server("a") }, accounts).account;
  assert.deepEqual([remover("Grok", [small("claude-1", []), small("grok-1", [])]), remover("Cursor", [])], ["grok-1", ""]);
  assert.deepEqual(["claude", "grok", "codex", "agy"].map((tool) => scopes(tool).map(({ scope }) => scope)), [["user", "local", "project"], ["user", "project"], ["user"], ["user"]]);
  assert.ok(!checkAbout("agy") && checkAbout("claude").includes("can start them"));
});

test("a form with a wrong name, a wrong address or a key says which field", () => {
  // The helper checks the same cases, because both must refuse a key.
  const { fits, name: badNames, address: badAddresses, key: keys } = JSON.parse(readFileSync(new URL("../../support/connections-form.json", import.meta.url), "utf8"));
  for (const target of fits) assert.deepEqual(formError("a", target), { field: "", text: "" }, target);
  for (const name of badNames) assert.equal(formError(name, "npx").field, "name", name);
  for (const [targets, said] of [[badAddresses, /https|Give an address/], [keys, /key/]]) for (const target of targets) {
    const { field, text } = formError("a", target);
    assert.ok(field === "address" && said.test(text), `${target}: ${text}`);
  }
  assert.ok(addsInTerminal("codex", "https://a.test") && !addsInTerminal("codex", "npx x") && !addsInTerminal("claude", "https://a.test"));
});

test("the result of a check is short, on one line and has no key, and its command can be copied", () => {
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
});

const site = (name, target, remote = true) => ({ name, target, remote, on: true });

test("only the address of a server decides its logo", () => {
  for (const [name, target, brand] of [
    ["errors", "mcp.sentry.dev/mcp", "sentry"], ["docs", "mcp.context7.com/mcp", "context7"], ["gh", "api.githubcopilot.com:443/mcp", "github"], ["tv", "mcp.tradingview.com/mcp", "tradingview"],
    ["claude.ai Context7", "claude.ai", "context7"], ["claude.ai Google Drive", "claude.ai", "googledrive"], ["claude.ai Claude Docs", "claude.ai", "claude"], ["claude.ai Google Docs", "claude.ai", "googledocs"], ["claude.ai PubMed", "claude.ai", "pubmed"], ["claude.ai Acme", "claude.ai", "claude"],
    // Only the address counts, so a false name or a customer of a service gets no logo.
    ["sentry", "mcp.evil.test/mcp", ""], ["sentry", "evil.com/mcp", ""], ["x", "sentry.dev.evil.com", ""], ["x", "notsentry.dev", ""], ["x", "acme.up.railway.app/mcp", ""], ["x", "a.execute-api.us-east-1.amazonaws.com", ""],
    ["sentry", "localhost.evil.com./mcp", ""], ["sentry", "localhost_a.evil.com", ""], ["sentry", "127.0.0.1.evil.com.", ""], ["sentry", "127.0_0.evil.com", ""], ["sentry", "localhost", "sentry"], ["sentry", "[::1]:80/mcp", "sentry"],
    ["vercel", "an address from a variable", ""], ["paper", "127.0.0.1:29979/mcp", "paper"], ["plugin:paper-desktop:paper", "localhost:29979", "paper"],
  ]) assert.equal(brandOf(site(name, target)), brand, `${name} ${target}`);
});

test("a local server has the logo of its package or program", () => {
  for (const [name, target, brand] of [
    ["a", "npx @playwright/mcp@latest", "playwright"], ["a", "npx @upstash/context7-mcp@1.2.3", "context7"], ["a", "npx @modelcontextprotocol/server-github", "github"], ["a", "npx chrome-devtools-mcp", "chrome"],
    ["db", "uvx postgres-mcp", "postgresql"], ["codex_app", "launch_codex_app_tools_mcp", "codex"], ["computer-use", "Codex", "codex"], ["node_repl", "node_repl", "codex"],
    ["linear", "node", "linear"], ["a", "node", ""], ["a", "docker", ""], ["a", "npx paper-search-mcp", ""], ["cx", "npx pkg", ""], ["", "", ""],
  ]) assert.equal(brandOf(site(name, target, false)), brand, `${name} ${target}`);
  assert.deepEqual(["claude", "codex", "agy", "grok", "other"].map(toolBrand), ["claude-code", "codex", "antigravity", "grok", ""]);
});

test("only a public address without a logo is asked for an icon", () => {
  assert.deepEqual(hostsWithoutLogo([site("a", "mcp.acme.com/x"), site("b", "mcp.acme.com/y"), site("c", "mcp.sentry.dev"), site("d", "127.0.0.1:3"), site("e", "db.internal/mcp"), site("f", "nas/mcp"), site("j", "x.y"), site("k", "a-.acme.com"),
    { ...site("g", "off.acme.com"), on: false }, { ...site("h", "saved.acme.com"), icon: "data/x.png" }, site("i", "npx acme.com", false), { ...site("claude.ai Superwall", "claude.ai"), site: "superwall.com" }]), ["mcp.acme.com", "superwall.com"]);
  assert.equal(brandOf({ ...site("claude.ai Superwall", "claude.ai"), icon: "data/x.png" }), "", "a saved icon is better than the logo of claude.ai");
});

test("each logo is square and only a picture, and the package has it", () => {
  const folder = new URL("../../../../herdr-app/mods/connections/logos/", import.meta.url), files = readdirSync(folder).filter((name) => name.endsWith(".svg"));
  const packaged = readFileSync(new URL("../../../../herdr-app/package.sh", import.meta.url), "utf8").match(/logos\/\{[^}]+\}\.svg/g)?.flatMap((list) => list.slice(7, -5).split(","));
  assert.deepEqual(packaged?.sort(), files.map((name) => name.slice(0, -4)).sort());
  for (const name of files) {
    const said = readFileSync(new URL(name, folder), "utf8"), box = said.match(/^<svg (?:fill="#\w+" )?width="16" height="16" viewBox="\S+ \S+ (\S+) (\S+)"/);
    assert.ok(box && box[1] === box[2], `${name} is not square`);
    assert.doesNotMatch(said, /<(script|image|style|foreignObject)|href="[^#]|color\(|\son\w+=/, name);
    const drawn = logo(name.slice(0, -4), {});
    assert.equal(picture(drawn.kids[0] ?? drawn), `mods/workbench-connections/logos/${name}`, `${name} has no brand`); // a dark one is on a light tile
  }
  assert.equal(picture(logo("", {})), "mods/workbench-connections/plug.svg");
  assert.equal(picture(logo("", {}, "data/workbench-connections/a.test.png").kids[0]), "data/workbench-connections/a.test.png");
});

const grouped = (...accounts) => groups({ repo: { files: [] }, accounts }, serviceOf).map(({ key, name, brand, places }) => `${key}|${name}|${brand}|${places.map(({ id }) => id)}`);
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
  const joined = (...servers) => groups({ repo: { files: [] }, accounts: servers.map((one, i) => small(`claude-${i}`, [one])) }, serviceOf).map(({ name, under, places }) => [name, under, places.length]);
  assert.deepEqual(joined(server("github", { target: "server.smithery.ai/github/mcp" }), server("jira", { target: "server.smithery.ai/jira/mcp" })), [["github", "", 1], ["jira", "", 1]]);
  assert.deepEqual(joined(server("sentry", { target: "mcp.sentry.dev/mcp" }), server("sentry", { target: "10.0.0.9/mcp" })), [["Sentry", "mcp.sentry.dev/mcp", 1], ["sentry", "10.0.0.9/mcp", 1]]);
  assert.deepEqual(joined(server("api", { target: "acme.com:8443/mcp" }), server("api", { target: "acme.com:9443/mcp" }), server("api", { target: "acme.com:9443/v2" })).map(([, , count]) => count), [1, 2]);
  assert.deepEqual(joined(server("db", { remote: false, target: "npx @acme/db@1.2" }), server("db", { remote: false, target: "bunx @acme/db@latest" })), [["db", "", 2]]);
  const inFile = (...names) => groups({ repo: { files: [{ file: ".mcp.json", path: "/r/.mcp.json", tool: "Claude Code", error: "", servers: names.map((name) => server(name, { target: "mcp.supabase.com/mcp" })) }] }, accounts: [] }, serviceOf).map(({ name }) => name);
  assert.deepEqual([inFile("supabase-prod", "supabase-staging"), inFile("prod"), inFile("Supabase", "supabase").sort()], [["supabase-prod", "supabase-staging"], ["Supabase"], ["Supabase", "supabase"]]);
});

test("the page says the name that the title does not, and where each of two servers with one name is", () => {
  const place = (name, more, account = "a") => ({ id: "", account, server: server(name, more) }), names = (name, ...places) => places.map((one) => ownName({ name, places }, one));
  assert.deepEqual(names("Google Calendar", place("google-calendar"), place("claude.ai Google Calendar", {}, "b"), place("cal", {}, "c")), ["", "", "cal"]);
  assert.deepEqual(names("Sentry", place("sentry", { where: "Only this repository" }), place("sentry"), place("sentry", {}, "b")), ["Only this repository", "All repositories", ""]);
  assert.equal(names("Sentry", place("errors"), place("errors"))[0], "errors · All repositories");
});

test("the table has what several accounts can have, and tiles what only one has", () => {
  const singles = ["one", "two", "three"].map((name) => server(name));
  const parts = (...accounts) => { const { table, tiles } = split(groups({ repo: { files: [] }, accounts }, serviceOf), accounts); return [table.map(({ name }) => name), tiles.map(({ account, list }) => [account.id, list.length])]; };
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

test("several accounts have a short name, and Codex accounts share a sign-in for one whole address", () => {
  assert.equal(names(["codex-default", "codex-work", "grok-default"]), "Codex · default, work; Grok · default");
  const place = { id: "", account: "codex-a", server: server("tv") }, others = (...links) => [small("codex-a", [server("tv")]), ...links.map((link, i) => small(`codex-${i}`, [server("tv", { link })]))];
  assert.deepEqual([sharers(place, others(1)), sharers(place, others(1, 2))], ["all Codex accounts", "a, 0"]);
});

test("the form gets the same server for another account, or nothing if its address is not whole", () => {
  const drafted = (...servers) => draft({ places: servers.map((server) => ({ server })) });
  assert.deepEqual(drafted(server("claude.ai Context7", { target: "claude.ai" }), c7("plugin:context7:context7")), { name: "context7", target: "https://mcp.context7.com/mcp" });
  assert.deepEqual([drafted(server("paper", { target: "127.0.0.1:3/mcp" })).target, drafted(server("my server!", { remote: false, target: "npx pkg@1" }))], ["http://127.0.0.1:3/mcp", { name: "my-server-", target: "npx pkg@1" }]);
  for (const more of [{ target: "claude.ai" }, { target: "a.test/s/…" }, { target: "an address from a variable" }, { remote: false, target: "node_repl" }, { remote: false, target: "a program" }, { remote: false, target: "pnpm pkg" }]) assert.equal(drafted(server("a", more)), null, more.target);
});
