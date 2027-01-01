#!/usr/bin/env node
// What the panel says of one server, and what it offers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { actions, addsInTerminal, advice, checkAbout, formError, inFile, lastText, names, question, reasons, safeText, scopes, serversOf, sharers, stateText, waits, wantsUser } from "../../../../../herdr-app/mods/connections/model/server.js";
import { server, small } from "../support/host.mjs";

const acts = (...args) => actions(...args).map(({ act }) => act);

test("a switch that is off counts before an old check, and a check before the saved sign-in", () => {
  assert.equal(stateText(server("a")), "On, sign-in not checked");
  assert.equal(stateText(server("a"), "connected"), "Connected");
  assert.equal(stateText(server("a", { auth: "saved" }), "unknown"), "On, signed in", "a check that knows nothing hides nothing");
  assert.equal(stateText(server("a", { auth: "saved" }), "needed"), "Needs sign-in");
  assert.equal(stateText(server("a", { on: false }), "connected"), "Off", "an old check does not hide the switch");
  assert.equal(stateText(server("a", { on: false, note: "Rejected" })), "Rejected");
  assert.ok(wantsUser(server("a", { auth: "needed" })) && wantsUser(server("a"), "failed") && !wantsUser(server("a", { auth: "needed", on: false })) && !wantsUser(server("a", { auth: "needed" }), "connected"));
});

test("a server that waits for approval needs the user, whether the file or the check says it", () => {
  const byFile = [server("a", { on: false, waits: true })], byCheck = [server("a"), "pending"];
  for (const one of [byFile, byCheck]) {
    assert.ok(waits(...one) && wantsUser(...one) && stateText(...one) === "Waits for your approval");
    assert.match(advice(one[0], "claude", one[1]), /Claude Code asks there/);
  }
  for (const one of [[server("a", { on: false, note: "Rejected" })], [server("a", { on: false }), "pending"], [server("a"), "rejected"]]) assert.ok(!waits(...one) && !wantsUser(...one) && !advice(one[0], "claude", one[1]));
});

test("each server has only the actions that its account and file allow, with a reason for the others", () => {
  assert.deepEqual(acts(server("a"), "codex-1"), ["login", "logout", "off", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "key" }), "codex-1", "failed"), ["off", "remove"], "a check that failed says nothing of the sign-in");
  assert.deepEqual(acts(server("a", { auth: "saved" }), "codex-1"), ["logout", "off", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "needed", on: false }), "codex-1"), ["login", "on", "remove"]);
  assert.deepEqual(acts(server("a", { auth: "key" }), "codex-1"), ["off", "remove"]);
  assert.deepEqual(acts(server("a", { remote: false, auth: "none", why: { switch: "No." } }), "claude-1"), ["remove"]);
  assert.deepEqual(acts(server("a", { why: { switch: "chezmoi", remove: "chezmoi" }, auth: "needed" }), "codex-1"), ["login"], "chezmoi owns the settings, not the sign-in");
  assert.deepEqual([{}, { scope: "project", shown: "~/r/.mcp.json" }].map((more) => actions(server("a", more), "Claude Code · one").at(-1).about),
    ["Removes a from Claude Code · one.", "Removes a from ~/r/.mcp.json, for each account and person that uses the file."]);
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
  assert.match(advice(server("a", { remote: false, target: "npx pkg" }), "codex", "failed"), /^The program did not start, or it stopped\. See if it is installed/);
  const remover = (tool, accounts) => inFile({ key: "k", file: { file: "f", tool }, server: server("a") }, accounts).account;
  assert.deepEqual([remover("Grok", [small("claude-1", []), small("grok-1", [])]), remover("Cursor", [])], ["grok-1", ""]);
  assert.deepEqual(["claude", "grok", "codex", "agy"].map((tool) => scopes(tool).map(({ scope }) => scope)), [["user", "local", "project"], ["user", "project"], ["user"], ["user"]]);
  assert.ok(!checkAbout("agy") && checkAbout("claude").includes("can start them"));
});

test("a form with a wrong name, a wrong address or a key says which field", () => {
  // The script checks the same cases, because both must refuse a key.
  const { fits, name: badNames, address: badAddresses, key: keys } = JSON.parse(readFileSync(new URL("../support/form.json", import.meta.url), "utf8"));
  for (const target of fits) assert.deepEqual(formError("a", target), { field: "", text: "" }, target);
  for (const name of badNames) assert.equal(formError(name, "npx").field, "name", name);
  for (const [targets, said] of [[badAddresses, /https|Give an address/], [keys, /key/]]) for (const target of targets) {
    const { field, text } = formError("a", target);
    assert.ok(field === "address" && said.test(text), `${target}: ${text}`);
  }
  assert.ok(addsInTerminal("codex", "https://a.test") && !addsInTerminal("codex", "npx x") && !addsInTerminal("claude", "https://a.test"));
});

test("the last check says the state of the server, or why there is none", () => {
  assert.equal(lastText(server("a", { auth: "saved" }), "needed"), "Needs sign-in");
  assert.equal(lastText(server("a", { on: false }), "connected"), "Connected", "the server was on then");
  assert.equal(lastText(server("a"), undefined), "The tool gave no result for this name.");
  assert.equal(lastText(server("a"), undefined, "It stopped."), "It stopped.");
});

test("an error that nobody expects is short, on one line and has no key", () => {
  assert.equal(safeText("It took\n\u001b[31m too long."), "It took [31m too long.");
  assert.equal(safeText("Failed at https://me:pw@a.test with sk-abc123 now"), "Failed at [removed] with [removed] now");
  for (const said of ["curl --token hunter2 failed", "Authorization: hunter2", "sent Bearer hunter2", "password: hunter2"]) assert.match(safeText(said), /does not show it/, said);
  assert.equal(safeText("The token has expired."), "The token has expired.");
  assert.equal(safeText("word ".repeat(200)).length, 200);
});

test("an account has its own servers, and those of the repository that it loads", () => {
  const ofRepo = server("shared", { uses: [{ account: "claude-a", on: false }, { account: "claude-b", on: true }] });
  const found = { repo: { files: [{ servers: [ofRepo] }] }, accounts: [small("claude-a", [server("own")]), small("codex-a", [])] };
  assert.deepEqual(["claude-a", "claude-b", "codex-a"].map((id) => serversOf(id, found).map(({ name, on }) => `${name} ${on}`)), [["own true", "shared false"], ["shared true"], []]);
});

test("several accounts have a short name, and Codex accounts share a sign-in for one whole address", () => {
  assert.equal(names(["codex-default", "codex-work", "grok-default"]), "Codex · default, work; Grok · default");
  const place = { id: "", account: "codex-a", server: server("tv") }, others = (...links) => [small("codex-a", [server("tv")]), ...links.map((link, i) => small(`codex-${i}`, [server("tv", { link })]))];
  assert.deepEqual([sharers(place, others(1)), sharers(place, others(1, 2))], ["all Codex accounts", "a, 0"]);
  assert.equal(sharers({ ...place, server: server("tv", { uses: [{ account: "codex-0" }] }) }, others(1, 2)), "0", "of a server of the repository, those that load it");
});
