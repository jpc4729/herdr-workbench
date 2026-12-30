#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { server, sid, small } from "../../support/connections.mjs";
import { all, fakeHerdr, find as within, picture, text } from "../../support/herdr.mjs";

// The panel, with a fake helper.
const app = {};
fakeHerdr(app, {
  layout: () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "connections", children: [{ id: "connections" }] }] }] }),
  spaces: () => [{ id: "s", active: true, machine: app.machine, tabs: [{ id: "t", active: true }] }], focused: () => ({ pane: "p" }),
});
const { default: ConnectionsPanel } = await import("../../../../herdr-app/mods/connections/main.js");

// Each wait takes some time, because the panel compares when a read began and a check ended.
let now = Date.now();
Date.now = () => now;
const settle = async () => { now += 5; for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve)); };
let panel, reply, focused;
const cx = { notify() {}, focus_handle: () => ({ focus() { focused = true; }, release() {}, is_focused: () => focused }), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => { app.tick = fn; }, after: (_ms, fn) => fn(cx) }, stop_propagation() {} };
const at = (cwd, machine = "") => { app.panes = [{ pane: "p", tab: "t", focused: true, terminal: `${machine}t1`, cwd, title: "Fix" }]; };
/** The server of Codex in the list. */
const tv = () => reply.accounts[2].servers[0];
const use = (account, more = {}) => ({ account, on: true, note: "", auth: "unknown", why: {}, ...more });
const listed = () => ({
  repo: { root: "/home/me/repo",
    files: [{ file: ".mcp.json", path: "/home/me/repo/.mcp.json", tool: "Claude Code", error: "", servers: [server("shared", { scope: "project", source: "/home/me/repo/.mcp.json", shown: "~/repo/.mcp.json", uses: [use("claude-default", { why: { switch: "Only in /mcp." } }), use("claude-work", { on: false, note: "Waits for your approval in a session", why: { switch: "Only in /mcp.", login: "Approve first." } })] })] },
      { file: ".agents/mcp_config.json", path: "/x", tool: "Antigravity", error: "Workbench cannot read this file.", servers: [] }],
    services: [{ id: "vercel", name: "Vercel", project: "web", source: "/home/me/repo/.vercel/project.json", shown: ".vercel/project.json", note: "" }, { id: "sentry", name: "Sentry", project: "acme/api", source: "/home/me/repo/.sentryclirc", shown: ".sentryclirc", note: "" }] },
  accounts: [
    small("claude-default", [server("sentry", { target: "mcp.sentry.dev/mcp", why: { switch: "Only in /mcp." } })]),
    small("claude-work", [server("sentry", { target: "mcp.sentry.dev/mcp", why: { switch: "Only in /mcp." } }), server("one"), server("two"), server("three", { on: false })]),
    small("codex-default", [server("tv", { managed: "/home/me/dot/codex.toml", auth: "saved", shared: true, why: { remove: "chezmoi manages this server.", switch: "chezmoi manages this server." } }), server("cx", { remote: false, auth: "none", target: "npx pkg" })]),
    small("agy-default", [], { add: "chezmoi manages this file. Add the server in ~/dot/agy.json." }),
    small("grok-default", [], { error: "Workbench cannot read ~/.grok/config.toml. Check the text of the file and its permissions." }),
  ],
});
const ok = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
const exec = async (command, args) => {
  assert.deepEqual([command, ...args.slice(0, 2)], ["python3", "-I", "/root dir/bin/workbench-mcp.py"]);
  app.calls.push(args.slice(2));
  return app.reply?.(args.slice(2)) ?? ok({ list: reply, services: { vercel: { account: "me@example.com", note: "" }, sentry: { account: "", note: "Not signed in" } }, check: args[3] === "claude-default" ? { sentry: "needed", shared: "connected" } : args[3] === "claude-work" ? { sentry: "connected" } : {}, change: {}, icons: {} }[args[2]]);
};

const tick = async () => { app.tick(cx); await settle(); }, draw = () => panel.render(cx), find = (id) => within(draw(), id);
const press = async (id) => { assert.ok(find(id)?.$on_click, id); find(id).$on_click({}, cx); await settle(); };
const shows = (words) => text(draw()).includes(words), said = (id) => find(id)?.$accessibility_label ?? "";
const key = (name) => { draw(); panel.keyPressed({ key: name }, cx); };
const signs = (id) => all(find(id)).filter((node) => node.$w === 29).map((node) => text(node) || (all(node).some((kid) => kid.$bg && kid.$size === 8) ? "on" : all(node).some((kid) => kid.$size === 8) ? "off" : all(node).some(picture) ? "ok" : "-")).join(" ");
const pictures = (id) => all(find(id)).map(picture).filter(Boolean);
const shared = "repo-/home/me/repo/.mcp.json-shared";
const sentry = sid("claude-default", "sentry");
const cxRow = sid("codex-default", "cx");
const look = (page, open) => Object.assign(panel, { page, open });
/** What the last check of an account says of one server. */
const checked = (account, name) => panel.checks.of(account)?.states[name];
const reread = async () => { panel.reads.at = 0; await tick(); }, checkedNow = () => checked("claude-default", "sentry");
const checkOf = (states = {}, more = {}) => ({ busy: false, states, error: "", at: Date.now(), seen: "", ...more });
/** The dialog that asks opened, and its yes. */
const question = () => app.overlays.at(-1)?.props, yes = async () => { app.send(question().command.name.replace(/^workbench-connections\./, "")); await settle(); };
const choose = async (group, words) => { const at = all(find(group)).find((node) => node.$accessibility_label?.startsWith(words)); at.$on_change(true, cx); await settle(); };
const broken = (...ids) => { for (const [id, state] of ids) panel.checks.set(id, checkOf({ sentry: state, tv: state, one: state, two: state, cx: state })); };
const asked = (kind) => app.calls.filter((call) => call[0] === kind);
/** Lets the next answer of one kind wait, and gives what ends the wait. */
const hold = (value, ...args) => {
  const gate = Promise.withResolvers();
  app.reply = (asked) => args.every((arg, i) => arg === asked[i]) ? gate.promise : undefined;
  return async () => { gate.resolve(value); await settle(); };
};
const failed = { code: 1, stdout: "", stderr: "It did not change.\n" };

beforeEach(async () => {
  Object.assign(app, { shared: {}, calls: [], runs: [], notices: [], overlays: [], visible: true, panel: true, checking: false, machine: null, reply: null, exec });
  [reply, focused] = [listed(), true];
  at("/home/me/repo/deep");
  panel = new ConnectionsPanel();
  panel.init(undefined, cx);
  assert.ok(shows("Loading connections…"));
  await tick();
});

test("an open panel lists the servers and services, and asks for no check", async () => {
  assert.deepEqual(app.calls, [["list", "/home/me/repo/deep"], ["services", "/home/me/repo"]]);
  for (const words of ["~/repo/deep", "Only in Claude Code · work", "me@example.com", "Not signed in", "acme/api", "Cannot read .agents/mcp_config.json", "Cannot read the servers of Grok · default", "Workbench cannot read ~/.grok/config.toml. Check the text of the file and its permissions."]) assert.ok(shows(words), words);
});

test("each service has one line, with a mark for each account in its column", async () => {
  draw();
  assert.deepEqual(panel.lines.stops.map(({ id }) => id).filter((id) => id.startsWith("row-")), [`row-${shared}`, "row-cx@pkg", "row-sentry", "row-tv@tv.test", "row-one@one.test", "row-three@three.test", "row-two@two.test"]);
  assert.deepEqual([`row-${shared}`, "row-sentry", "row-tv@tv.test"].map(signs), ["on ! - - ?", "on on - - ?", "- - on - ?"]);
  assert.equal(said("row-sentry"), "Sentry. Claude Code · default: On, sign-in not checked. Claude Code · work: On, sign-in not checked.");
  assert.match(said(`row-${shared}`), /^shared, in \.mcp\.json\. .*work: Waits for your approval/);
  assert.ok(text(find(`row-${shared}`)).includes(".mcp.json"));
  // A narrow panel has only the total.
  find("connections").$on_size_change({ width: 200 }, cx);
  assert.ok(text(find("row-sentry")).includes("On in 2 of 5") && !find("head-codex-default") && !find("legend"));
  find("connections").$on_size_change({ width: 368 }, cx);
  assert.ok(find("head-codex-default") && find("legend"));
});

test("the name of a column stays on one line, and is cut to the room that its letters need", async () => {
  reply.accounts = ["claude-default", "claude-mode", "claude-mammogram", "codex-default", "codex-research", "agy-default", "grok-default"].map((id) => small(id, [server("sentry")]));
  await reread();
  const names = (width) => {
    find("connections").$on_size_change({ width }, cx);
    return all(draw()).filter(({ $id }) => /^head-/.test($id)).map((head) => {
      assert.ok(all(head).some((node) => node.$whitespace_nowrap && text(node) === text(head)), `${text(head)} can wrap`);
      return text(head);
    });
  };
  assert.deepEqual(names(368), ["def.", "mod.", "ma.", "def.", "res.", "", ""], "the logo is enough for a tool with one account");
  assert.deepEqual(names(315), ["def.", "mo.", "ma.", "def.", "res.", "", ""], "a pane with less room has smaller columns");
  assert.deepEqual(names(760), ["default", "mode", "mammogra.", "default", "research", "", ""]);
});

test("the same answer is good for some seconds, and nothing of another folder shows or acts", async () => {
  await tick();
  at("/home/me/other");
  app.panel = false;
  await tick();
  Object.assign(app, { panel: true, visible: false });
  await tick();
  assert.equal(app.calls.length, 2);
  app.visible = true;
  assert.ok(shows("Loading connections…") && !shows("Sentry") && !find("add").$on_click && !find("check").$on_click && !find("filter-open"));
});

test("a check runs only on a press, for the accounts of one tool one by one", async () => {
  const end = hold(ok({ sentry: "needed", shared: "connected" }), "check", "claude-default");
  await press("check");
  assert.deepEqual(asked("check").map(([, id]) => id), ["claude-default", "codex-default"]);
  assert.ok(shows("Checking…") && !find("check").$on_click && said("head-claude-work").includes("Checking…"));
  assert.match(said("check"), /^Checking\. Runs the check of each tool/, "a screen reader says the text of a button too");
  await end();
  assert.deepEqual(asked("check").at(-1), ["check", "claude-work", "/home/me/repo/deep"]);
  assert.ok(shows("Check all") && shows("Connects"));
  assert.deepEqual([`row-${shared}`, "row-sentry"].map(signs), ["ok ! - - ?", "! ok - - ?"]);
});

test("what needs the user comes first, with its next step", async () => {
  await press("check");
  assert.ok(text(find("needs")).includes("Sentry") && text(find("need-sentry")).includes("Needs sign-in") && panel.lines.stops[0].id === "need-sentry");
  await press(`login-${sentry}`);
  assert.deepEqual(app.runs.pop(), ["tab.new", { name: "Sign in · sentry", folder: "/home/me/repo/deep", argv: ["python3", "-I", "/root dir/bin/workbench-mcp.py", "terminal", "claude-default", "/home/me/repo/deep", "login", "sentry", "user", "/home/me/.x/sentry"] }]);
  assert.ok(!find("need-sentry"), "a sign-in clears the old check");
  broken(["claude-default", "failed"], ["claude-work", "needed"], ["codex-default", "needed"]);
  draw();
  assert.deepEqual(panel.lines.stops.slice(0, 3).map(({ id }) => id), ["need-one@one.test", `login-${sid("claude-work", "one")}`, "need-tv@tv.test"], "a sign-in comes before the rest");
  const needing = () => all(find("needs")).filter((node) => /^need-/.test(node.$id)).length;
  assert.deepEqual([needing(), text(find("more-needs"))], [3, "3 more"]);
  await press("more-needs");
  assert.deepEqual([needing(), text(find("more-needs"))], [6, "Show fewer"]);
  assert.ok(text(find("need-sentry")).includes("2 accounts") && text(find("need-sentry")).includes("Needs you") && text(find("need-tv@tv.test")).includes("all Codex accounts"));
  await press(`details-${sentry}`);
  assert.ok(find("panel-back") && find(`last-${sentry}`) && panel.open === sentry, "the page shows the details of the first one");
  panel.checks.all.clear();
  key("escape");
  assert.ok(!find("panel-back") && panel.lines.chosen === "row-sentry", "back to the line of the service");
});

test("a server that waits for the approval of the user is with what needs the user, in one word and one sign", async () => {
  const need = find(`need-${shared}`), waiting = `${shared}-claude-work`;
  assert.ok(need && text(need).includes("! Waits for your approval") && !text(need).includes("in a session") && signs(`row-${shared}`).startsWith("on !"));
  await press(`details-${waiting}`);
  assert.ok(text(find(waiting)).includes("! Waits for your approval") && panel.open === waiting && find(`advice-${waiting}`) && !find(`login-${waiting}`));
  // The check of the tool can know it before the file.
  panel.checks.set("claude-default", checkOf({ sentry: "pending" }));
  look("", "");
  assert.ok(text(find("need-sentry")).includes("! Waits for your approval") && signs("row-sentry").startsWith("!"));
});

test("the page of a service has a line for each account, and a removal asks first", async () => {
  await press("row-sentry");
  assert.ok(find(sentry) && find(sid("claude-work", "sentry")) && !shows("mcp.sentry.dev/mcp") && shows("Not added") && !find("add-grok-default"));
  assert.ok(!find(`login-${sentry}`) && !find(`login-${sid("claude-work", "sentry")}`), "a sign-in is the next step only for a server that needs it");
  await press(sentry);
  assert.ok(shows("mcp.sentry.dev/mcp") && shows("Defined in ~/.x/config") && !find(`open-${sentry}`).$on_click && !find(`switch-${sentry}`));
  assert.equal(all(draw()).filter((node) => node.$id?.startsWith("why-") && text(node) === "Only in /mcp.").length, 1, "a reason shows once");
  let calls = app.calls.length;
  await press(`remove-${sentry}`);
  assert.deepEqual([question().title, question().destructive, app.calls.length], ["Remove sentry from Claude Code · default?", true, calls], "a removal asks first");
  assert.match(question().detail, /for all repositories/);
  app.reply = (args) => args[0] === "change" ? { code: 1, stdout: "", stderr: "Traceback\nIt did not change.\n" } : undefined;
  await yes();
  assert.deepEqual(asked("change").at(-1), ["change", "claude-default", "/home/me/repo/deep", "remove", "sentry", "user", "/home/me/.x/sentry"]);
  assert.ok(shows("Cannot remove sentry") && shows("It did not change.") && find(sentry) && panel.lines.chosen === sentry, "an error leaves the page");
  // Check on a page is only for its accounts.
  calls = app.calls.length;
  await press("check");
  assert.deepEqual(app.calls.slice(calls).filter(([mode]) => mode === "check").map(([, id]) => id), ["claude-default", "claude-work"]);
  calls = app.calls.length;
  await tick();
  assert.deepEqual(app.calls.slice(calls), [["list", "/home/me/repo/deep"]], "a check can change the saved sign-ins, so the next tick reads them");
});

test("a server that chezmoi owns only opens its source, and a switch runs once", async () => {
  await press("row-tv@tv.test");
  assert.ok(shows("from ~/dot/codex.toml") && shows("chezmoi manages this server") && find(`open-${sid("codex-default", "tv")}`).$on_click && !find(`switch-${sid("codex-default", "tv")}`) && find(`logout-${sid("codex-default", "tv")}`));
  await press("panel-back");
  await press("row-cx@pkg");
  const calls = app.calls.length;
  const off = find(`switch-${cxRow}`);
  assert.equal(off.$accessibility_label, "cx in Codex · default");
  assert.match(find(`switch-${cxRow}-row`).$tooltip, /^Turns cx off /, "a switch shows no tooltip, so what is around it does");
  off.$on_change(false, cx);
  off.$on_change(false, cx);
  assert.ok(shows("Changing…"));
  await settle();
  assert.deepEqual(app.calls.slice(calls).filter(([mode]) => mode === "change"), [["change", "codex-default", "/home/me/repo/deep", "off", "cx", "user", "/home/me/.x/cx"]]);
  assert.deepEqual(app.calls.at(-1), ["list", "/home/me/repo/deep"], "a change reads the files again at once");
});

test("a server of the repository has one removal, by the tool of the file", async () => {
  await press(`row-${shared}`);
  await press(`${shared}-claude-default`);
  assert.ok(shows("Waits for your approval") && shows("Not loaded by Codex · default; Antigravity · default.") && find(`login-${shared}-claude-default`) && !find(`remove-${shared}-claude-default`) && find(`open-${shared}`).$on_click);
  await press(`${shared}-claude-work`);
  assert.ok(!find(`login-${shared}-claude-work`) && shows("Claude Code asks there if it can use the server.") && !shows("Approve first."), "the row of a server that waits says it once");
  await press(`remove-${shared}`);
  assert.match(question().detail, /for each account and person/);
  await yes();
  assert.deepEqual(asked("change").at(-1), ["change", "claude-default", "/home/me/repo/deep", "remove", "shared", "project", "/home/me/repo/.mcp.json"]);
});

test("a wrong value in the form runs nothing, and Codex adds an address in a terminal", async () => {
  await press("add");
  assert.ok(find("form-account-0").$checked && find("panel-back") && !find("filter-open"));
  let calls = app.calls.length;
  panel.form.inputs.name.set_value("web");
  panel.form.inputs.address.set_value("https://web.test/?token=1");
  await press("form-add");
  assert.ok(shows("This seems to have a key in it.") && app.calls.length === calls);
  panel.form.inputs.address.set_value("https://web.test/mcp");
  await choose("form-scope", "This repository, shared. In .mcp.json");
  focused = false;
  panel.form.inputs.name.emit("submit", cx);
  assert.ok(focused && find("form-add").$disabled && shows("Adding…"), "the panel has the keys while the button is off");
  await settle();
  assert.deepEqual(asked("change").at(-1), ["change", "claude-default", "/home/me/repo/deep", "add", "web", "project", "https://web.test/mcp"]);
  assert.ok(!find("form-add") && find("row-sentry"));
  await press("add");
  await choose("form-account", "Codex · default");
  panel.form.inputs.name.set_value("web");
  panel.form.inputs.address.set_value("https://web.test/mcp");
  assert.ok(shows("Codex adds it in a terminal") && shows("Do not put a key here.") && !find("form-scope"));
  await press("form-add");
  assert.deepEqual(app.runs.pop()[1].argv.slice(3), ["terminal", "codex-default", "/home/me/repo/deep", "add", "web", "user", "https://web.test/mcp"]);
  await press("add");
  await choose("form-account", "Antigravity");
  assert.ok(shows("Add the server in ~/dot/agy.json") && !find("form-add").$on_click);
  for (const blocked of ["Antigravity", "Grok"]) {
    await choose("form-account", blocked);
    panel.form.inputs.name.set_value("web");
    panel.form.inputs.address.set_value("npx pkg");
    calls = app.calls.length;
    panel.form.inputs.name.emit("submit", cx);
    await settle();
    assert.ok(app.calls.length === calls && find("form-add"), "Enter adds nothing where the button cannot");
  }
  key("escape");
  assert.ok(!find("form-add"));
});

test("a failed add keeps the form with its values, and says why until a value changes", async () => {
  await press("add");
  panel.form.inputs.name.set_value("web");
  panel.form.inputs.address.set_value("npx pkg");
  app.reply = ([mode]) => mode === "change" ? { code: 1, stdout: "", stderr: "web already exists there.\n" } : undefined;
  await press("form-add");
  assert.ok(shows("Cannot add web") && shows("web already exists there.") && panel.form.inputs.name.value() === "web" && !app.notices.length);
  panel.form.inputs.name.type("web2", cx);
  assert.ok(find("form-add").$on_click && !shows("Cannot add web"));
});

test("the form of a page has the same service for the other account", async () => {
  await press("row-sentry");
  assert.ok(shows("Add the server in ~/dot/agy.json") && !find("add-agy-default"));
  await press("add-codex-default");
  assert.deepEqual([panel.form.inputs.name.value(), panel.form.inputs.address.value(), panel.form.account], ["sentry", "https://mcp.sentry.dev/mcp", "codex-default"]);
  assert.ok(shows("this can be incomplete"));
  key("escape");
  assert.ok(!find("form-add") && find(sentry));
});

test("the keys reach each line and tile, and a letter on a page does not open the filter", async () => {
  panel.lines.choose("row-one@one.test");
  key("right");
  assert.equal(panel.lines.chosen, "row-three@three.test");
  key("left");
  key("enter");
  assert.equal(panel.page, "one@one.test");
  panel.keyPressed({ key: "n", key_char: "n" }, cx);
  assert.ok(!panel.filter.open);
});

test("a check counts until the files change or for ten minutes", async () => {
  await press("check");
  await reread();
  await reread();
  assert.equal(checkedNow(), "needed");
  reply.accounts[0].servers[0].auth = "saved";
  await reread();
  assert.equal(checkedNow(), undefined, "a sign-in elsewhere makes the check old");
  await press("check");
  await reread();
  panel.checks.of("claude-default").at -= 600_001;
  await reread();
  assert.equal(checkedNow(), undefined);
});

test("a read from before the end of a check does not end it", async () => {
  // It does not know what the check changed.
  const give = hold(ok(structuredClone(reply)), "list");
  panel.reads.at = 0;
  await tick();
  app.reply = null;
  await press("check");
  reply.accounts[0].servers[0].auth = "needed";
  await give();
  await reread();
  assert.equal(checkedNow(), "needed");
});

test("only a check asks a website for an icon, and the new icon does not end the check", async () => {
  assert.ok(!app.calls.some(([mode]) => mode === "icons"), "each server that a check saw has a logo, or no public address");
  assert.deepEqual(["head-claude-default", "head-agy-default", "head-grok-default", "head-codex-default"].flatMap(pictures), ["claude-code", "antigravity", "grok", "codex"].map((name) => `mods/workbench-connections/logos/${name}.svg`));
  assert.deepEqual([pictures("row-sentry")[0], pictures("cli-0"), pictures("row-cx@pkg")].flat(), ["logos/sentry", "logos/vercel", "plug"].map((name) => `mods/workbench-connections/${name}.svg`));
  const mine = reply.accounts[0].servers;
  await press("check");
  mine.push(server("acme", { target: "mcp.acme.com/mcp" }));
  await reread();
  assert.ok(!app.calls.some(([mode]) => mode === "icons"), "the list contacts nobody");
  await press("check");
  assert.deepEqual(asked("icons"), [["icons", "mcp.acme.com"]]);
  mine.at(-1).icon = "data/workbench-connections/mcp.acme.com.png";
  await reread();
  assert.deepEqual(pictures("row-acme@mcp.acme.com"), ["data/workbench-connections/mcp.acme.com.png"]);
  assert.equal(checkedNow(), "needed");
  delete mine.at(-1).icon;
  await reread();
  await press("check");
  assert.equal(asked("icons").length, 1, "a website is not asked again so soon");
});

test("the last check of each server stays with its time, without a key in it", async () => {
  look("sentry", sentry);
  await press("check");
  assert.match(text(find(`last-${sentry}`)), /^Last check, \d{1,2}:\d{2}: Needs sign-in$/);
  app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? { code: 1, stdout: "", stderr: "Bad header token=sk-abc123\n" } : undefined;
  await press("check");
  assert.ok(/: Bad header \[removed\]$/.test(text(find(`last-${sentry}`))) && !shows("sk-abc123"));
  look("", "");
  assert.ok(shows("Cannot check Claude Code · default") && shows("Bad header [removed]"));
  look(shared, `${shared}-claude-default`);
  assert.match(text(find(`last-${shared}-claude-default`)), /^Last check, .*Bad header/);
});

test("the filter looks in each part, and the name of a column filters by its account", async () => {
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
});

test("the name of an account finds only this account, and says why it shows nothing", async () => {
  reply.accounts.push(small("claude-work-us", [server("far")]));
  await reread();
  await press("head-claude-work");
  assert.ok(find("row-sentry") && !find("row-far@far.test"));
  await press("head-grok-default");
  assert.ok(shows("Workbench cannot read ~/.grok") && !shows("Nothing here has"));
  await press("head-grok-default");
});

test("with two servers of one name, a question stays with its server and does nothing if it is gone", async () => {
  const mine = reply.accounts[0].servers, localOne = server("sentry", { target: "mcp.sentry.dev/mcp", scope: "local", where: "Only this repository" }), localId = sid("claude-default", "sentry", "local");
  mine.unshift(localOne);
  await reread();
  look("sentry", localId);
  assert.ok(shows("Only this repository") && shows("All repositories"));
  for (const one of mine.slice(0, 2)) one.auth = "needed";
  await reread();
  look("", "");
  assert.ok(/^Sentry default ! Needs sign-in$/.test(text(find("need-sentry"))) && !text(find("need-sentry")).includes("accounts"), "one account with two servers is one account");
  for (const one of mine.slice(0, 2)) one.auth = "saved";
  await reread();
  look("sentry", localId);
  await press(`remove-${localId}`);
  assert.ok(question().title === "Remove sentry from Claude Code · default?" && question().detail.includes("only for this repository"));
  mine.shift();
  await reread();
  const calls = app.calls.length;
  await yes();
  assert.ok(app.calls.length === calls && app.notices.pop().body.includes("not in the list any more"), "the yes is not for the other server");
});

test("a failed check shows on the page of a service, and a sign-out ends the checks of other repositories", async () => {
  panel.checks.set("claude-work", checkOf({}, { error: "Claude Code stopped with an error. To read it, go to ~/repo in a terminal and run: ~/wb --account-helper claude-work mcp list" }));
  let copied = "";
  find("copy-check-claude-work").$on_click({}, { ...cx, write_to_clipboard: (text) => { copied = text; } });
  assert.ok(copied === "cd ~/repo && ~/wb --account-helper claude-work mcp list" && app.notices.pop().title === "Command copied");
  panel.checks.of("claude-work").error = "It stopped.";
  const far = new Map(["claude-work", "claude-default"].map((id) => [id, checkOf({ sentry: "connected" })]));
  panel.checks.all.set("/home/me/far", far);
  look("sentry", sid("claude-work", "sentry"));
  assert.ok(shows("Cannot check Claude Code · work") && shows("It stopped."));
  await press("recheck-claude-work");
  assert.deepEqual(asked("check"), [["check", "claude-work", "/home/me/repo/deep"]]);
  await press(`logout-${sid("claude-work", "sentry")}`);
  assert.ok(question().title === "Sign Claude Code · work out of sentry?" && !question().destructive);
  await yes();
  assert.deepEqual([...far.keys()], ["claude-default"]);
  look("tv@tv.test", "");
  assert.ok(!find("check").$tooltip.includes("can start them") && find("check").$tooltip.includes("It starts no server"));
});

test("Codex shares a sign-in only for the same whole address", async () => {
  const twin = server("tv", { auth: "needed", shared: true });
  tv().auth = "needed";
  reply.accounts.push(small("codex-work", [twin]));
  await reread();
  assert.ok(text(find("need-tv@tv.test")).includes("all Codex accounts") && find(`login-${sid("codex-default", "tv")}`));
  const codexCheck = () => checkOf({ tv: "needed", cx: "needed" });
  panel.checks.set("codex-work", codexCheck());
  panel.checks.forget("codex-default", "tv");
  assert.deepEqual(panel.checks.of("codex-work").states, { cx: "needed" });
  twin.name = "other";
  await reread();
  assert.ok(!text(find("need-tv@tv.test")).includes("all Codex accounts"), "only one account has it");
  twin.name = "tv";
  twin.link = 2;
  await reread();
  assert.ok(text(find("need-tv@tv.test")).includes("2 accounts") && !find(`login-${sid("codex-default", "tv")}`));
  panel.checks.set("codex-work", codexCheck());
  panel.checks.forget("codex-default", "tv");
  assert.equal(panel.checks.of("codex-work").states.tv, "needed", "another project has its own sign-in");
});

test("Grok turns a name on or off for all its servers", async () => {
  reply.accounts.push(small("grok-work", [server("db"), server("db", { scope: "project", source: "/else" })]));
  await reread();
  look("db@db.test", "");
  assert.ok(shows("Grok turns all servers with the name db on or off together."));
});

test("a sign-in that only some accounts share has no single button", async () => {
  const [claudeOne] = reply.accounts;
  claudeOne.servers.push(server("tv", { auth: "needed" }));
  tv().auth = "needed";
  reply.accounts.push(small("codex-work", [server("tv", { auth: "needed", shared: true })]));
  await reread();
  assert.ok(text(find("need-tv@tv.test")).includes("3 accounts") && !find(`login-${sid("claude-default", "tv")}`));
  claudeOne.servers.pop();
  // An account of Codex with the same name for another address does not share it.
  reply.accounts.at(-1).servers[0].link = 2;
  reply.accounts.at(-1).servers[0].auth = "saved";
  await reread();
  assert.match(text(find("need-tv@tv.test")), /^tv default !/);
});

test("the keys stay on the row of a server when one of its buttons goes away", async () => {
  look("sentry", sentry);
  draw();
  panel.lines.choose(`remove-${sentry}`);
  key("enter");
  draw();
  assert.ok(question() && panel.lines.chosen === `remove-${sentry}`, "after a no, the button that asked has them");
  await yes();
  draw();
  assert.equal(panel.lines.chosen, sentry);
  look("cx@pkg", "");
  draw();
  panel.lines.choose(`switch-${cxRow}`);
  reply.accounts[2].servers.at(-1).on = false;
  await reread();
  assert.ok(draw() && panel.lines.chosen === `switch-${cxRow}` && find(`switch-${cxRow}`).$checked === false, "a switch keeps the keys after it turned");
});

test("a server that does not connect says what to try, and keeps its state while a check runs", async () => {
  broken(["claude-default", "failed"]);
  look("sentry", sentry);
  assert.ok(shows("The address did not answer") && shows("The /mcp screen in a session") && shows("Cannot read the servers of Grok · default"));
  // What is known stays while a new check runs, and an address without a sign-in offers none.
  const end = hold(ok({ sentry: "none" }), "check", "claude-default");
  await press("check");
  assert.ok(shows("Checking…") && shows("Does not connect"));
  await end();
  assert.ok(!find(`login-${sentry}`) && !find(`logout-${sentry}`));
});

test("an option that the panel does not show also ends a check", async () => {
  const [own] = reply.accounts[0].servers, [ofRepo] = reply.repo.files[0].servers;
  for (const one of [own, ofRepo]) {
    await press("check");
    await reread();
    await reread();
    look("sentry", sentry);
    assert.ok(checkedNow() && find(`last-${sentry}`));
    one.version = "other";
    await reread();
    assert.ok(!checkedNow());
    if (one === own) assert.ok(!find(`last-${sentry}`), "its result is not for another server with this name");
    look("", "");
  }
});

test("a failed change that the user no longer sees comes as a notice", async () => {
  for (const away of [() => panel.back(cx), () => at("/home/me/other")]) {
    const end = hold(failed, "change");
    look("sentry", sentry);
    panel.changes.make(panel.changes.placeOf(sentry), "off", cx);
    away();
    await end();
    const { title, body } = app.notices.pop();
    assert.deepEqual([title, body, panel.changes.failed.text], ["Cannot turn off sentry", "It did not change.", ""]);
  }
});

test("one failed read keeps the list, and a read from before a change does not count", async () => {
  app.reply = ([mode]) => mode === "list" ? { code: 1, stdout: "", stderr: "Workbench could not list the accounts.\n" } : undefined;
  await reread();
  assert.ok(shows("Cannot read the connections") && shows("could not list the accounts") && find("row-sentry"));
  app.reply = null;
  await press("try-again");
  assert.ok(!shows("could not list the accounts"));
  const give = hold(ok(structuredClone(reply)), "list");
  panel.reads.at = 0;
  await tick();
  panel.reads.expire();
  panel.reads.expired += 1;
  await give();
  assert.equal(panel.reads.at, 0);
});

test("while a change runs, no key opens the form, and the form waits for an account that is away", async () => {
  look("sentry", "");
  draw();
  panel.changes.busy = "x";
  panel.lines.choose("add-codex-default");
  key("enter");
  assert.ok(!panel.form.open && !panel.lines.stops.some(({ id }) => id === "add-agy-default"), "an account that cannot take the server has no stop");
  panel.changes.busy = "";
  look("", "");
  await press("add");
  await choose("form-account", "Codex · default");
  const [away] = reply.accounts.splice(2, 1);
  await reread();
  panel.form.inputs.name.set_value("good");
  panel.form.inputs.address.set_value("npx pkg");
  const called = app.calls.length;
  panel.form.submit(cx);
  assert.ok(shows("Choose an account.") && find("form-add").$disabled && app.calls.length === called);
  reply.accounts.splice(2, 0, away);
  await reread();
  assert.ok(panel.form.account === "codex-default" && !find("form-add").$disabled);
});

test("only the wrong field of the form is marked, and it gets the keys", async () => {
  await press("add");
  panel.form.inputs.name.set_value("good");
  panel.form.inputs.address.set_value("http://a.test");
  await press("form-add");
  assert.ok(find("wrong-address") && !find("wrong-name") && panel.form.typing === "address");
  const elsewhere = app.calls.length;
  panel.form.inputs.address.set_value("npx pkg");
  at("/home/me/other");
  panel.form.submit(cx);
  assert.ok(app.calls.length === elsewhere && panel.form.open, "a form that is not on screen adds nothing");
});

test("an add closes the form also if the panel is hidden", async () => {
  const end = hold(ok({}), "change");
  await press("add");
  panel.form.inputs.name.set_value("good");
  panel.form.inputs.address.set_value("npx pkg");
  await press("form-add");
  app.visible = false;
  await end();
  assert.ok(!panel.form.open);
});

test("a server that the user edits while its check runs has no state after it", async () => {
  const end = hold(ok({ sentry: "failed", shared: "connected" }), "check", "claude-default");
  await press("check");
  reply.accounts[0].servers.find(({ name }) => name === "sentry").version = "edited";
  await end();
  await reread();
  await reread();
  assert.ok(!checkedNow() && checked("claude-default", "shared") === "connected");
});

test("a long list shows a part", async () => {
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
});

test("the page closes with the last server of its service", async () => {
  look("cx@pkg", "");
  reply.accounts[2].servers.pop();
  await reread();
  assert.ok(!panel.page && find("row-sentry"));
});

test("another repository shows no error or page of this one, and each keeps its answer about the services", async () => {
  panel.changes.failed = { id: sentry, title: "Cannot remove sentry", text: "It did not change.", at: Date.now() };
  look("sentry", sentry);
  const before = asked("services").length;
  for (const [folder, root] of [["/home/me/two", "/home/me/two"], ["/home/me/repo/deep", "/home/me/repo"], ["/home/me/two", "/home/me/two"]]) {
    reply.repo.root = root;
    at(folder);
    await tick();
  }
  assert.ok(!panel.changes.failed.text && !panel.page && asked("services").length === before + 1);
  reply.repo.services.push({ ...reply.repo.services[0], id: "supabase", name: "Supabase" });
  await reread();
  assert.equal(asked("services").length, before + 2, "a new service is asked at once");
});

test("only Check all asks the services again", async () => {
  look("sentry", "");
  const services = asked("services").length;
  await press("check");
  assert.equal(asked("services").length, services);
  look("", "");
  app.reply = (args) => args[0] === "services" ? ok({ vercel: { account: "other@example.com", note: "" } }) : undefined;
  await press("check");
  assert.ok(asked("services").length === services + 1 && shows("other@example.com") && !shows("me@example.com"));
});

test("a question of another folder does nothing, and another folder closes the form and stops the checks that wait", async () => {
  look("sentry", sentry);
  await press(`remove-${sentry}`);
  at("/home/me/two");
  await tick();
  await yes();
  assert.ok(!asked("change").length && app.notices.pop().title === "Cannot make the change");
  look("", "");
  await press("add");
  at("/home/me/repo/deep");
  await tick();
  assert.ok(find("row-sentry") && !find("form-add"));
  const end = hold(ok({}), "check", "claude-default");
  await press("check");
  at("/home/me/two");
  await tick();
  await end();
  assert.deepEqual([asked("check").map(([, id]) => id), panel.checks.queue.size], [["claude-default", "codex-default"], 0]);
});

test("an account that waits for its check leaves the queue also if the list cannot be read by then", async () => {
  const gate = Promise.withResolvers();
  let down = false;
  app.reply = (args) => args[0] === "check" ? gate.promise : args[0] === "list" && down ? failed : undefined;
  panel.checks.start(reply.accounts.filter(({ tool }) => tool === "claude"), cx);
  assert.equal(panel.checks.queue.size, 2);
  at("/elsewhere");
  await reread();
  down = true;
  at("/home/me/repo/deep");
  await reread();
  assert.equal(panel.reads.found, null);
  gate.resolve(ok({ sentry: "connected" }));
  await settle();
  await settle();
  assert.deepEqual([asked("check").length, panel.checks.queue.size], [1, 0]);
});

test("a helper that fails, another computer, and a panel that closes during a change", async () => {
  at("/home/me/third");
  app.reply = () => ({ code: 1, stdout: "", stderr: "Workbench could not list the accounts.\n" });
  await tick();
  assert.ok(shows("could not list the accounts"));
  at("/home/me/repo", "box/");
  const calls = app.calls.length;
  await tick();
  assert.ok(app.calls.length === calls && shows("only this computer"));
  app.panes = [];
  app.machine = "box";
  assert.ok(shows("only this computer"), "a space on another machine whose tab is no terminal");
  app.machine = null;
  panel.changes.start("x", "Cannot turn off x", ["codex-default"], cx);
  panel.close();
  await settle();
  assert.equal(app.notices.length, 1);
});
