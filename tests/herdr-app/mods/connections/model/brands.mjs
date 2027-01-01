#!/usr/bin/env node
// Which service a server is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostsWithoutLogo, serviceOf, toolBrand } from "../../../../../herdr-app/mods/connections/model/brands.js";

const site = (name, target, remote = true) => ({ name, target, remote, on: true });

test("only the address of a server decides its logo", () => {
  for (const [name, target, brand] of [
    ["errors", "mcp.sentry.dev/mcp", "sentry"], ["docs", "mcp.context7.com/mcp", "context7"], ["gh", "api.githubcopilot.com:443/mcp", "github"], ["tv", "mcp.tradingview.com/mcp", "tradingview"],
    ["claude.ai Context7", "claude.ai", "context7"], ["claude.ai Google Drive", "claude.ai", "googledrive"], ["claude.ai Claude Docs", "claude.ai", "claude"], ["claude.ai Google Docs", "claude.ai", "googledocs"], ["claude.ai PubMed", "claude.ai", "pubmed"], ["claude.ai Acme", "claude.ai", "claude"],
    // Only the address counts, so a false name or a customer of a service gets no logo.
    ["sentry", "mcp.evil.test/mcp", ""], ["sentry", "evil.com/mcp", ""], ["x", "sentry.dev.evil.com", ""], ["x", "notsentry.dev", ""], ["x", "acme.up.railway.app/mcp", ""], ["x", "a.execute-api.us-east-1.amazonaws.com", ""],
    ["sentry", "localhost.evil.com./mcp", ""], ["sentry", "localhost_a.evil.com", ""], ["sentry", "127.0.0.1.evil.com.", ""], ["sentry", "127.0_0.evil.com", ""], ["sentry", "localhost", "sentry"], ["sentry", "[::1]:80/mcp", "sentry"],
    ["vercel", "an address from a variable", ""], ["paper", "127.0.0.1:29979/mcp", "paper"], ["plugin:paper-desktop:paper", "localhost:29979", "paper"],
  ]) assert.equal(serviceOf(site(name, target)).brand, brand, `${name} ${target}`);
});

test("a local server has the logo of its package or program", () => {
  for (const [name, target, brand] of [
    ["a", "npx @playwright/mcp@latest", "playwright"], ["a", "npx @upstash/context7-mcp@1.2.3", "context7"], ["a", "npx @modelcontextprotocol/server-github", "github"], ["a", "npx chrome-devtools-mcp", "chrome"],
    ["db", "uvx postgres-mcp", "postgresql"], ["codex_app", "launch_codex_app_tools_mcp", "codex"], ["computer-use", "Codex", "codex"], ["node_repl", "node_repl", "codex"],
    ["linear", "node", "linear"], ["a", "node", ""], ["a", "docker", ""], ["a", "npx paper-search-mcp", ""], ["cx", "npx pkg", ""], ["", "", ""],
  ]) assert.equal(serviceOf(site(name, target, false)).brand, brand, `${name} ${target}`);
  assert.deepEqual(["claude", "codex", "agy", "grok", "other"].map(toolBrand), ["claude-code", "codex", "antigravity", "grok", ""]);
});

test("only a public address without a logo is asked for an icon", () => {
  assert.deepEqual(hostsWithoutLogo([site("a", "mcp.acme.com/x"), site("b", "mcp.acme.com/y"), site("c", "mcp.sentry.dev"), site("d", "127.0.0.1:3"), site("e", "db.internal/mcp"), site("f", "nas/mcp"), site("j", "x.y"), site("k", "a-.acme.com"),
    { ...site("g", "off.acme.com"), on: false }, { ...site("h", "saved.acme.com"), icon: "data/x.png" }, site("i", "npx acme.com", false), { ...site("claude.ai Superwall", "claude.ai"), site: "superwall.com" }]), ["mcp.acme.com", "superwall.com"]);
  assert.equal(serviceOf({ ...site("claude.ai Superwall", "claude.ai"), icon: "data/x.png" }).brand, "", "a saved icon is better than the logo of claude.ai");
});
