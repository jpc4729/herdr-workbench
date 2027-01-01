#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { server, sid, small } from "./support/host.mjs";
import { all, fakeHerdr, find as within, focusHandle, picture, text } from "../../support/herdr.mjs";

// The panel, with a fake script.
const app = {};
fakeHerdr(app, {
  layout: () => ({ id: "root", children: [{ id: "panel", hidden: !app.panel, children: [{ id: "panel-body", active: "connections", children: [{ id: "connections" }] }] }] }),
  spaces: () => [{ id: "s", active: true, machine: app.machine, tabs: [{ id: "t", active: true }] }], focused: () => ({ pane: "p" }),
});
const { default: ConnectionsPanel } = await import("../../../../herdr-app/mods/connections/main.js");
const { openPanel } = await import("../../../../herdr-app/shared/window/layout/panels.js");

// Each wait takes some time, because the panel compares when a read began and a check ended.
let now = Date.now();
Date.now = () => now;
let panel, reply;
/** What was started goes on. Each step draws, so a change that asks for no draw shows as an error. */
const settle = async () => {
  now += 5;
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    draw();
  }
};
const cx = { notify() { app.redraws++; }, focus_handle: () => focusHandle(app), spawn: (fn) => { void fn({ ...cx, sleep: settle }); }, timer: { every: (_ms, fn) => { app.tick = fn; }, after: (_ms, fn) => { setImmediate(() => fn(cx)); } }, stop_propagation() {} };
const at = (cwd, machine = "") => { app.panes = [{ pane: "p", tab: "t", focused: true, terminal: `${machine}t1`, cwd, title: "Fix" }]; };
/** The server of Codex in the list. */
const tv = () => reply.accounts[2].servers[0];
const use = (account, more = {}) => ({ account, on: true, waits: false, note: "", auth: "unknown", why: {}, ...more });
const listed = () => ({
  repo: { root: "/home/me/repo",
    files: [{ file: ".mcp.json", path: "/home/me/repo/.mcp.json", tool: "Claude Code", error: "", servers: [server("shared", { scope: "project", source: "/home/me/repo/.mcp.json", shown: "~/repo/.mcp.json", uses: [use("claude-default", { why: { switch: "Only in /mcp." } }), use("claude-work", { on: false, waits: true, why: { switch: "Only in /mcp.", login: "Approve first." } })] })] },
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
const ok = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" }), states = (found) => ok({ states: found });
const exec = async (command, args) => {
  assert.deepEqual([command, ...args.slice(0, 2)], ["/usr/bin/python3", "-ISB", "/root dir/herdr-app/mods/workbench-connections/scripts/connections.py"]);
  app.calls.push(args.slice(2));
  return app.reply?.(args.slice(2)) ?? ok({ list: reply, services: { vercel: { account: "me@example.com", note: "" }, sentry: { account: "", note: "Not signed in" } }, check: { states: args[3] === "claude-default" ? { sentry: "needed", shared: "connected" } : args[3] === "claude-work" ? { sentry: "connected" } : {} }, change: {}, icons: {} }[args[2]]);
};

const tick = async () => { app.tick(cx); await settle(); }, draw = () => panel.render(cx), find = (id) => within(draw(), id);
const press = async (id) => { assert.ok(find(id)?.$on_click, id); find(id).$on_click({}, cx); draw(); await settle(); };
const shows = (words) => text(draw()).includes(words), said = (id) => find(id)?.$accessibility_label ?? "";
const key = (name) => { draw(); panel.keyPressed({ key: name }, cx); };
const signs = (id) => all(find(id)).filter((node) => node.$w === 29).map((node) => text(node) || (all(node).some((kid) => kid.$bg && kid.$size === 8) ? "on" : all(node).some((kid) => kid.$size === 8) ? "off" : all(node).some(picture) ? "ok" : "-")).join(" ");
const pictures = (id) => all(find(id)).map(picture).filter(Boolean);
/** What the page says below “Good to know”. */
const reasons = () => all(draw()).filter(({ $id }) => $id?.startsWith("why-")).map(text);
const shared = "repo-/home/me/repo/.mcp.json-shared";
const sentry = sid("claude-default", "sentry");
const cxRow = sid("codex-default", "cx");
const look = (page, open) => { Object.assign(panel, { page, open }); cx.notify(); };
/** The user goes to a terminal, and Herdr draws after that. */
const toTerminal = () => { app.keyboard = null; cx.notify(); };
/** The keys go to this line. */
const goTo = (id) => { panel.lines.choose(id); cx.notify(); };
/** What the last check of an account says of one server. */
const checked = (account, name) => panel.checks.of(account)?.states[name];
const reread = async () => { panel.reads.at = 0; await tick(); }, checkedNow = () => checked("claude-default", "sentry");
const checkOf = (states = {}, more = {}) => ({ busy: false, states, error: null, at: Date.now(), seen: "", ...more });
/** The dialog that asks opened, and its yes. */
const question = () => app.overlays.at(-1)?.props, yes = async () => { app.send(question().command.name.replace(/^workbench-connections\./, "")); await settle(); };
/** The user types in the form. */
const fill = (values) => { for (const [name, value] of Object.entries(values)) panel.form.inputs[name].type(value, cx); };
const choose = async (group, words) => { const at = all(find(group)).find((node) => node.$accessibility_label?.startsWith(words)); at.$on_change(true, cx); await settle(); };
const broken = (...ids) => { for (const [id, state] of ids) panel.checks.set(id, checkOf({ sentry: state, tv: state, one: state, two: state, cx: state })); cx.notify(); };
const asked = (kind) => app.calls.filter((call) => call[0] === kind);
/** Lets the next answer of one kind wait, and gives what ends the wait. */
const hold = (value, ...args) => {
  const gate = Promise.withResolvers();
  app.reply = (asked) => args.every((arg, i) => arg === asked[i]) ? gate.promise : undefined;
  return async () => { gate.resolve(value); await settle(); };
};
const failed = ok({ error: "It did not change." });

beforeEach(async () => {
  Object.assign(app, { shared: {}, calls: [], runs: [], notices: [], overlays: [], visible: true, panel: true, checking: false, machine: null, reply: null, exec });
  reply = listed();
  at("/home/me/repo/deep");
  panel = new ConnectionsPanel();
  panel.init(undefined, cx);
  panel.handle.focus();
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
  assert.deepEqual(["row-sentry", `row-${shared}`].map((id) => text(find(id))), ["Sentry On in 2 of 5", "shared .mcp.json ! On in 1 of 5"]);
  assert.ok(!find("head-codex-default") && !find("legend"));
  find("connections").$on_size_change({ width: 368 }, cx);
  app.redraws = 0;
  for (const width of [368, 0]) find("connections").$on_size_change({ width }, cx); // 0 while it is hidden
  assert.ok(find("head-codex-default") && find("legend") && !app.redraws);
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

test("a mark shows only where it says something, and a heading only for two parts", async () => {
  const tile = (id) => [text(find(id)), all(find(id)).some(({ $size }) => $size === 8)];
  assert.ok(shows("In this repository") && shows("In your accounts"));
  assert.equal(text(find("legend")), "On Off or not loaded ! Needs you Not added ? Cannot read");
  assert.deepEqual(["row-one@one.test", "row-three@three.test"].map(tile), [["one", false], ["three", true]], "a tile that is on has none");
  reply.accounts[1].servers.push(server("one", { scope: "local" }));
  reply.repo.files = [];
  reply.repo.services[0].project = "";
  await reread();
  assert.deepEqual(tile("row-one@one.test"), ["one 2", false]);
  assert.ok(find("row-sentry") && !shows("In your accounts") && text(find("cli-0")).includes("No project in this file"));
});

test("without a server or an account, the list and the form say what to do", async () => {
  for (const account of reply.accounts) Object.assign(account, { servers: [], error: "" });
  reply.repo.files = [];
  await reread();
  assert.ok(shows("No servers yet") && !shows("No connected accounts") && !find("needs"));
  await press("add");
  reply.accounts = [];
  await reread();
  assert.ok(shows("No connected accounts") && find("open-accounts") && !find("form-add"));
  key("escape");
  assert.ok(find("open-accounts") && !shows("No servers yet") && !find("add").$on_click);
});

test("the keys reach each button, and nothing that does not show", async () => {
  broken(["claude-default", "needed"]);
  for (const [page, open, button] of [["", "", `login-${sentry}`], ["sentry", sentry, `login-${sentry}`], ["cx@pkg", cxRow, `switch-${cxRow}`], ["tv@tv.test", sid("codex-default", "tv"), "add-claude-default"], [shared, `${shared}-claude-default`, `remove-${shared}`]]) {
    look(page, open);
    const list = find("connections-list"), stops = panel.lines.stops.map(({ id }) => id), buttons = all(list).filter(({ $on_click, $on_change }) => $on_click || $on_change).map(({ $id }) => $id);
    assert.ok(buttons.includes(button));
    assert.deepEqual([buttons.filter((id) => !stops.includes(id)), stops.filter((id) => !within(list, id))], [[], []], page);
    assert.equal(new Set(buttons).size, buttons.length, "no button is there twice");
  }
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
  const end = hold(states({ sentry: "needed", shared: "connected" }), "check", "claude-default");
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
  assert.deepEqual(app.runs.pop(), ["tab.new", { name: "Sign in · sentry", folder: "/home/me/repo/deep", argv: ["/usr/bin/python3", "-ISB", "/root dir/herdr-app/mods/workbench-connections/scripts/connections.py", "terminal", "claude-default", "/home/me/repo/deep", "login", "sentry", "user", "/home/me/.x/sentry"] }]);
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
  cx.notify();
  key("escape");
  assert.ok(!find("panel-back") && panel.lines.chosen === "row-sentry", "back to the line of the service");
});

test("a server that waits for the approval of the user is with what needs the user, in one word and one sign", async () => {
  const need = find(`need-${shared}`), waiting = `${shared}-claude-work`;
  assert.ok(need && text(need).includes("! Waits for your approval") && !text(need).includes("in a session") && signs(`row-${shared}`).startsWith("on !"));
  await press(`details-${waiting}`);
  assert.ok(text(find(waiting)).includes("! Waits for your approval") && panel.open === waiting && panel.lines.chosen === waiting && find(`advice-${waiting}`) && !find(`login-${waiting}`));
  // The check of the tool can know it before the file.
  panel.checks.set("claude-default", checkOf({ sentry: "pending" }));
  look("", "");
  assert.ok(text(find("need-sentry")).includes("! Waits for your approval") && signs("row-sentry").startsWith("!"));
});

test("the page of a service has a line for each account, and a removal asks first", async () => {
  await press("row-sentry");
  assert.ok(find(sentry) && find(sid("claude-work", "sentry")) && !shows("mcp.sentry.dev/mcp") && shows("Not added") && !find("add-grok-default") && !find("heads") && !find("legend"));
  assert.ok(!find(`login-${sentry}`) && !find(`login-${sid("claude-work", "sentry")}`), "a sign-in is the next step only for a server that needs it");
  await press(sentry);
  assert.ok(shows("mcp.sentry.dev/mcp") && shows("Defined in ~/.x/config") && !find(`open-${sentry}`).$on_click && !find(`switch-${sentry}`));
  assert.deepEqual(reasons(), ["Only in /mcp."], "a reason shows once");
  let calls = app.calls.length;
  await press(`remove-${sentry}`);
  assert.deepEqual([question().title, question().destructive, app.calls.length], ["Remove sentry from Claude Code · default?", true, calls], "a removal asks first");
  assert.match(question().detail, /for all repositories/);
  const end = hold(failed, "change");
  await yes();
  assert.ok(shows("Changing…"));
  await end();
  app.reply = null;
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

test("the error of a change goes with the next change, with another page, and when the files change later", async () => {
  const start = () => { find(`switch-${cxRow}`).$on_change(false, cx); draw(); }, said = () => shows("Cannot turn off cx"), fail = async () => {
    app.reply = ([mode]) => mode === "change" ? failed : undefined;
    start();
    await settle();
    assert.ok(said());
  };
  look("cx@pkg", "");
  await fail();
  reply.accounts[0].servers[0].version = "2";
  await reread();
  assert.ok(said(), "the change itself can have changed them");
  now += 2001;
  reply.accounts[0].servers[0].version = "3";
  await reread();
  assert.ok(!said());
  await fail();
  await press("panel-back");
  await press("row-cx@pkg");
  assert.ok(!said());
  await fail();
  const end = hold(ok({}), "change");
  start();
  assert.ok(shows("Changing…"));
  await end();
  assert.ok(!said());
});

test("a server of the repository has one removal, by the tool of the file", async () => {
  await press(`row-${shared}`);
  await press(`${shared}-claude-default`);
  assert.ok(shows("Waits for your approval") && shows("Not loaded by Codex · default; Antigravity · default.") && find(`login-${shared}-claude-default`) && !find(`remove-${shared}-claude-default`) && find(`open-${shared}`).$on_click);
  await press(`${shared}-claude-work`);
  assert.equal(panel.lines.chosen, `${shared}-claude-work`);
  assert.ok(!find(`login-${shared}-claude-work`) && shows("Claude Code asks there if it can use the server.") && !shows("Approve first."), "the row of a server that waits says it once");
  await press(`remove-${shared}`);
  assert.match(question().detail, /for each account and person/);
  assert.ok(!shows("has no connected account"));
  await yes();
  assert.deepEqual(asked("change").at(-1), ["change", "claude-default", "/home/me/repo/deep", "remove", "shared", "project", "/home/me/repo/.mcp.json"]);
  const [ofRepo] = reply.repo.files[0].servers, reason = "chezmoi manages this file.";
  for (const one of [ofRepo, ...ofRepo.uses]) one.why = { remove: reason, switch: reason };
  await reread();
  assert.deepEqual(reasons(), [reason], "a reason of the file shows once");
  ofRepo.why = {};
  reply.accounts.splice(0, 2);
  await reread();
  assert.ok(shows("Only Claude Code can remove it here, and it has no connected account.") && !find(`remove-${shared}`));
});

test("a wrong value in the form runs nothing, and Codex adds an address in a terminal", async () => {
  await press("add");
  assert.ok(find("form-account-0").$checked && find("panel-back") && !find("filter-open") && panel.form.typing === "name");
  let calls = app.calls.length;
  fill({ name: "web", address: "https://web.test/?token=1" });
  await press("form-add");
  assert.ok(shows("This seems to have a key in it.") && app.calls.length === calls);
  fill({ address: "https://web.test/mcp" });
  assert.ok(!shows("This seems to have a key in it."), "a wrong value is the one from before");
  await choose("form-scope", "This repository, shared. In .mcp.json");
  panel.form.inputs.name.emit("submit", cx);
  assert.ok(panel.handle.is_focused() && !find("form-add"), "the panel has the keys, and there is no second Add");
  await settle();
  assert.deepEqual(asked("change").at(-1), ["change", "claude-default", "/home/me/repo/deep", "add", "web", "project", "https://web.test/mcp"]);
  assert.ok(!find("form-add") && find("row-sentry"));
  await press("add");
  await choose("form-account", "Codex · default");
  fill({ name: "web", address: "https://web.test/mcp" });
  assert.ok(shows("Codex adds it in a terminal") && shows("Do not put a key here.") && !find("form-scope"));
  await press("form-add");
  assert.deepEqual(app.runs.pop()[1].argv.slice(3), ["terminal", "codex-default", "/home/me/repo/deep", "add", "web", "user", "https://web.test/mcp"]);
  panel.form.inputs.name.emit("submit", cx);
  assert.ok(panel.handle.is_focused() && !app.runs.length, "a second Enter, before the next frame, adds nothing");
  reply.accounts[0].add = "chezmoi manages this file.";
  await reread();
  await press("add");
  assert.ok(find("form-account-1").$checked, "the first account that can have another server");
  await choose("form-account", "Antigravity");
  assert.ok(shows("Add the server in ~/dot/agy.json") && !find("form-add").$on_click);
  for (const blocked of ["Antigravity", "Grok"]) {
    await choose("form-account", blocked);
    fill({ name: "web", address: "npx pkg" });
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
  fill({ name: "web", address: "npx pkg" });
  app.reply = ([mode]) => mode === "change" ? ok({ error: "web already exists there.", command: "run web" }) : undefined;
  await press("form-add");
  assert.ok(shows("Cannot add web") && shows("web already exists there.") && find("copy-form") && panel.form.inputs.name.value() === "web" && !app.notices.length);
  assert.equal(app.keyboard, panel.form.inputs.name, "it is back in the form");
  const end = hold(failed, "change");
  await press("form-add");
  assert.ok(!shows("Cannot add web"), "the next try has no error yet");
  toTerminal();
  await end();
  assert.ok(shows("Cannot add web") && app.keyboard === null);
  fill({ name: "web2" });
  assert.ok(find("form-add").$on_click && !shows("Cannot add web"));
});

test("the keyboard comes when the user opens the panel and with its command, and the form keeps it", async () => {
  toTerminal();
  openPanel("connections");
  draw();
  await settle();
  assert.ok(panel.handle.is_focused());
  const asks = async () => {
    toTerminal();
    for (const command of ["another one", "focus"]) {
      app.send(command);
      await settle();
    }
    return app.keyboard;
  };
  assert.equal(await asks(), panel.handle);
  await press("add");
  assert.equal(await asks(), panel.form.inputs.name);
});

test("the panel takes only the keys that it uses", async () => {
  const takes = (key, key_char) => { let taken = false; draw(); panel.keyPressed({ key, key_char }, { ...cx, stop_propagation() { taken = true; } }); return taken; };
  assert.deepEqual([takes("f5"), takes("home"), takes("o", "o")], [false, true, true], "a letter opens the filter");
  draw();
  const { chosen } = panel.lines;
  assert.deepEqual([takes("left"), takes("right"), panel.lines.chosen], [false, false, chosen], "in its text");
  assert.ok(takes("down") && panel.lines.chosen !== chosen);
  assert.ok(takes("escape") && !panel.filter.open);
  await press("add");
  assert.ok(!takes("a", "a") && !takes("enter") && panel.form.open, "the form has the keys");
  assert.ok(takes("escape") && !panel.form.open);
});

test("the line that the keys chose shows only while the panel has the keyboard", async () => {
  const marked = () => find("row-cx@pkg").$bg === "selected";
  goTo("row-cx@pkg");
  assert.ok(marked());
  toTerminal();
  assert.ok(!marked());
  panel.filter.show(cx, "cx");
  goTo("row-cx@pkg");
  assert.ok(marked(), "Enter in the filter opens it");
});

test("a check of Herdr draws the panel and starts nothing", () => {
  Object.assign(app, { checking: true, calls: [], tick: null });
  const one = new ConnectionsPanel();
  one.init(undefined, cx);
  assert.ok(text(one.render(cx)).includes("Loading connections…"));
  assert.deepEqual([app.calls, app.tick], [[], null]);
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
  goTo("row-one@one.test");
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

test("the end of the ten minutes shows, also with the same servers", async () => {
  await press("check");
  await reread();
  panel.checks.of("claude-default").at -= 600_001;
  app.redraws = 0;
  await reread();
  assert.deepEqual([checkedNow(), app.redraws], [undefined, 1]);
  await reread();
  assert.equal(app.redraws, 1, "nothing is new after that");
});

test("a read from before the end of a check does not end it", async () => {
  // It does not know what the check changed.
  const before = ok(structuredClone(reply)), check = Promise.withResolvers(), list = Promise.withResolvers();
  app.reply = ([mode, id]) => id === "claude-default" ? check.promise : mode === "list" ? list.promise : undefined;
  await press("check");
  await reread();
  check.resolve(states({ sentry: "needed" }));
  await settle();
  reply.accounts[0].servers[0].auth = "needed";
  app.reply = null; // only the read that runs has the old answer
  list.resolve(before);
  await settle();
  await reread();
  await reread();
  assert.equal(checkedNow(), "needed");
});

test("there is a check only for an account that has a server or loads one of the repository", async () => {
  for (const account of reply.accounts) account.servers = [];
  await reread();
  assert.ok(find("check").$on_click);
  reply.repo.files = [];
  await reread();
  assert.ok(!find("check").$on_click && find("check").$tooltip === "Nothing here has a check");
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
  const end = hold(ok({}), "icons");
  await press("check");
  await tick();
  assert.deepEqual(asked("icons"), [["icons", "mcp.acme.com"]]);
  mine.at(-1).icon = "data/workbench-connections/mcp.acme.com.png";
  await end();
  await tick();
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
  // What the program says itself has no key, but the end of a traceback can quote one.
  app.reply = (args) => args[0] === "check" && args[1] === "claude-default" ? { code: 1, stdout: "", stderr: "Traceback\nBad header token=sk-abc123\n" } : undefined;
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
  look("", "");
  assert.ok(signs("row-sentry").startsWith("2 on") && text(find("legend")).includes("Added 2 times"));
  for (const one of mine.slice(0, 2)) one.auth = "needed";
  await reread();
  look("", "");
  assert.ok(/^Sentry default ! Needs sign-in$/.test(text(find("need-sentry"))) && !text(find("need-sentry")).includes("accounts"), "one account with two servers is one account");
  assert.ok(signs("row-sentry").startsWith("! on") && !text(find("legend")).includes("Added"));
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
  look("sentry", sentry);
  await press(`remove-${sentry}`);
  const end = hold(ok({}), "change");
  panel.changes.make(panel.changes.placeOf(cxRow), "off", cx);
  await yes();
  assert.ok(asked("change").length === 1 && app.notices.pop().body.includes("Another change runs"));
  await end();
});

test("a failed check shows on the page of a service, and a sign-out ends the checks of other repositories", async () => {
  const said = "Claude Code stopped with an error. To read it, go to ~/3f2a9c1e-77aa-4b1e and run: session.py", command = "cd ~/3f2a9c1e-77aa-4b1e && session.py";
  app.reply = (args) => args[1] === "claude-work" ? ok({ error: said, command }) : undefined;
  await press("check");
  app.reply = null;
  let copied = "";
  find("copy-check-claude-work").$on_click({}, { ...cx, write_to_clipboard: (text) => { copied = text; } });
  assert.ok(shows(said) && copied === command && app.notices.pop().title === "Command copied", "the program chose each word, so a folder can look like a key");
  panel.checks.of("claude-work").error = Error("It stopped.");
  cx.notify();
  app.calls = [];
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
  assert.deepEqual(pictures("need-tv@tv.test").slice(1), ["mods/workbench-connections/logos/codex.svg"], "the tool of the sign-in");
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
  reply.accounts.at(-1).servers = [];
  await reread();
  panel.checks.set("codex-work", codexCheck());
  panel.checks.forget("codex-default", "tv");
  assert.deepEqual(panel.checks.of("codex-work").states, { cx: "needed" }, "a server that is not in the list now can be of any project");
});

test("a reason names its accounts, if it is not for all of them and does not name the tool", async () => {
  reply.accounts[0].servers[0].why = {};
  reply.accounts[3].servers.push(server("sentry", { target: "mcp.sentry.dev/mcp", why: { remove: "chezmoi manages this file." } }));
  await reread();
  look("sentry", "");
  assert.deepEqual(reasons(), ["Claude Code · work: Only in /mcp.", "Antigravity · default: chezmoi manages this file.", "Antigravity has no command that checks a connection. See /mcp in a session."]);
  // The name alone turns a server of Grok on or off.
  const twins = ["user", "project"].map((scope) => server("db", { scope, source: `/${scope}` }));
  for (const [account, servers, said] of [["grok-work", twins, ["Grok turns all servers with the name db on or off together."]], ["grok-work", [twins[0]], []], ["codex-work", twins, []]]) {
    reply.accounts[4] = small(account, servers);
    await reread();
    look("db@db.test", "");
    assert.deepEqual(reasons(), said);
  }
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
  goTo(`remove-${sentry}`);
  key("enter");
  draw();
  assert.ok(question() && panel.lines.chosen === `remove-${sentry}`, "after a no, the button that asked has them");
  await yes();
  draw();
  assert.equal(panel.lines.chosen, sentry);
  look("cx@pkg", "");
  draw();
  goTo(`switch-${cxRow}`);
  reply.accounts[2].servers.at(-1).on = false;
  await reread();
  assert.ok(draw() && panel.lines.chosen === `switch-${cxRow}` && find(`switch-${cxRow}`).$checked === false, "a switch keeps the keys after it turned");
});

test("a server that does not connect says what to try, and keeps its state while a check runs", async () => {
  broken(["claude-default", "failed"]);
  assert.ok(find(`details-${sentry}`) && !find(`login-${sentry}`), "a sign-in is not what it needs");
  look("sentry", sentry);
  assert.ok(shows("The address did not answer") && shows("The /mcp screen in a session") && shows("Cannot read the servers of Grok · default"));
  // What is known stays while a new check runs, and an address without a sign-in offers none.
  const end = hold(states({ sentry: "none" }), "check", "claude-default");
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
  // These say nothing of the server in this account.
  await press("check");
  await reread();
  own.link = 7;
  ofRepo.uses[1].on = true;
  await reread();
  await reread();
  assert.ok(checkedNow());
});

test("the yes of a question does nothing if the server is another one by then", async () => {
  const mine = () => reply.accounts[0].servers[0], tvId = sid("codex-default", "tv");
  for (const [act, page, id, one, change] of [
    ["remove", "sentry", sentry, mine, { version: "2" }], ["logout", "sentry", sentry, mine, { link: 9 }],
    ["remove", shared, shared, () => reply.repo.files[0].servers[0], { version: "2" }], ["logout", "tv@tv.test", tvId, tv, { shared: false }],
  ]) {
    reply = listed();
    Object.assign(one(), { version: "1", auth: "saved" });
    await reread();
    look(page, id);
    await press(`${act}-${id}`);
    Object.assign(one(), change); // after the last read
    await yes();
    await settle();
    assert.deepEqual([asked("change"), shows("This server changed after the question")], [[], true], `${act} ${id}`);
  }
});

test("the form of an add that runs takes no edit, and closes while the add continues", async () => {
  await press("add");
  fill({ name: "web", address: "npx pkg" });
  const end = hold(failed, "change");
  await press("form-add");
  assert.ok(shows("Adding web…") && shows("npx pkg, to Claude Code · default") && !find("form-name") && !find("form-account"));
  assert.deepEqual([text(find("form-cancel")), find("form-cancel").$tooltip], ["Close", "Adding continues (Esc)"]);
  key("escape");
  assert.ok(find("row-sentry") && !panel.form.open && find("add").$disabled);
  await end();
  assert.deepEqual(app.notices.map(({ title, body }) => [title, body]), [["Cannot add web", "It did not change."]]);
});

test("nothing starts for a folder that the user left, also before the panel reads the next one", async () => {
  const end = hold(states({}), "check", "claude-default");
  await press("check");
  at("/home/me/two");
  await end();
  assert.deepEqual([asked("check").map(([, id]) => id), panel.checks.queue.size], [["claude-default", "codex-default"], 0]);
  // The list of a folder where the user was only for a moment.
  at("/home/me/repo/deep");
  await press("add");
  const list = hold(ok({ ...listed(), repo: { ...listed().repo, root: "/home/me/two" } }), "list"), { length } = asked("services");
  at("/home/me/two");
  await tick();
  at("/home/me/repo/deep");
  await list();
  assert.ok(panel.form.open && panel.reads.folder === "/home/me/repo/deep", "the form stays");
  assert.equal(asked("services").length, length);
});

test("a hidden panel asks no service for its account, and asks once it shows", async () => {
  const list = hold(ok({ ...listed(), repo: { ...listed().repo, root: "/home/me/two" } }), "list"), { length } = asked("services");
  at("/home/me/two");
  await tick();
  app.panel = false;
  await list();
  await tick();
  assert.equal(asked("services").length, length);
  app.panel = true;
  await tick();
  assert.equal(asked("services").length, length + 1);
});

test("what is old leaves no trace: the checks, the icons and the accounts of other repositories, and the earlier versions of a server", async () => {
  const { checks, reads } = panel, acme = server("acme", { target: "mcp.acme.com/mcp", version: "1" });
  reply.accounts[0].servers.push(acme);
  await reread();
  await press("check");
  const said = () => [...checks.last.values()].reduce((all, { size }) => all + size, 0), size = said();
  acme.version = "2";
  await reread();
  await press("check");
  assert.equal(said(), size, "the earlier version");
  reply.accounts[0].servers.pop();
  await reread();
  await press("check");
  assert.equal(said(), size - 1, "a server that is gone");
  reply.accounts[0].servers.push(acme);
  await reread();
  await press("check");
  assert.ok(checks.all.size && checks.icons.size && reads.signedIn.size);
  acme.target = "localhost:1"; // without an icon
  now += 600_001;
  reply.repo.root = "/home/me/two";
  at("/home/me/two");
  await tick();
  await press("check");
  assert.deepEqual([[...checks.all.keys()], [...checks.icons.keys()], [...reads.signedIn.keys()]], [["/home/me/two"], [], ["/home/me/two"]]);
});

test("a failed change that the user no longer sees comes as a notice", async () => {
  for (const away of [() => panel.back(cx), () => look("cx@pkg", ""), () => { app.visible = false; }, () => { Object.assign(app, { visible: true, panel: false }); }, () => { app.panel = true; at("/home/me/other"); }]) {
    const end = hold(failed, "change");
    look("sentry", sentry);
    panel.changes.make(panel.changes.placeOf(sentry), "off", cx);
    away();
    await end();
    const { title, body } = app.notices.pop();
    assert.deepEqual([title, body, panel.changes.failed], ["Cannot turn off sentry", "It did not change.", null]);
  }
});

test("one failed read keeps the list, and a read from before a change does not count", async () => {
  app.reply = ([mode]) => mode === "list" ? { code: 1, stdout: "", stderr: "It took too long.\n" } : undefined;
  await reread();
  assert.ok(shows("Cannot read the connections") && shows("It took too long.") && find("row-sentry"));
  app.reply = null;
  draw();
  goTo("try-again");
  toTerminal();
  await press("try-again");
  assert.ok(panel.handle.is_focused() && !shows("It took too long."), "the panel has the keys when the button goes away");
  const give = hold(ok(structuredClone(reply)), "list"), { length } = asked("list");
  panel.reads.at = 0;
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(asked("list").length, length + 1, "one read at a time");
  panel.reads.expire();
  panel.reads.expired += 1;
  await give();
  assert.equal(asked("list").length, length + 2, "it reads again at once");
});

test("while a change runs, no key opens the form, and the form waits for an account that is away", async () => {
  look("sentry", "");
  draw();
  panel.changes.busy = "x";
  goTo("add-codex-default");
  key("enter");
  assert.ok(!panel.form.open && !panel.lines.stops.some(({ id }) => id === "add-agy-default"), "an account that cannot take the server has no stop");
  panel.changes.busy = "";
  look("", "");
  await press("add");
  await choose("form-account", "Codex · default");
  const [away] = reply.accounts.splice(2, 1);
  await reread();
  fill({ name: "good", address: "npx pkg" });
  const called = app.calls.length;
  panel.form.submit(cx);
  assert.ok(shows("Choose an account.") && find("form-add").$disabled && app.calls.length === called);
  reply.accounts.splice(2, 0, away);
  await reread();
  assert.ok(panel.form.account === "codex-default" && !find("form-add").$disabled);
});

test("only the wrong field of the form is marked, and it gets the keys", async () => {
  await press("add");
  fill({ name: "good", address: "http://a.test" });
  await press("form-add");
  assert.ok(find("wrong-address") && !find("wrong-name") && panel.form.typing === "address");
  fill({ address: "ftp://a.test" });
  await press("form-add");
  assert.ok(find("wrong-address"), "a field that has the keys already is marked again");
  panel.form.inputs.name.focus();
  panel.form.inputs.address.emit("blur", cx); // it can come after the focus of the next field
  assert.ok(draw() && panel.form.typing === "name");
  panel.form.inputs.name.blur();
  assert.ok(draw() && !panel.form.typing);
  const elsewhere = app.calls.length;
  fill({ address: "npx pkg" });
  at("/home/me/other");
  panel.form.submit(cx);
  assert.ok(app.calls.length === elsewhere && panel.form.open, "a form that is not on screen adds nothing");
});

test("an add closes the form also if the panel is hidden", async () => {
  const end = hold(ok({}), "change");
  await press("add");
  fill({ name: "good", address: "npx pkg" });
  await press("form-add");
  app.visible = false;
  await end();
  assert.ok(!panel.form.open);
});

test("a server that the user edits while its check runs has no state after it", async () => {
  const end = hold(states({ sentry: "failed", shared: "connected" }), "check", "claude-default");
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
  panel.changes.failed = { id: sentry, title: "Cannot remove sentry", error: Error("It did not change."), at: Date.now() };
  look("sentry", sentry);
  const before = asked("services").length;
  for (const [folder, root] of [["/home/me/two", "/home/me/two"], ["/home/me/repo/deep", "/home/me/repo"], ["/home/me/two", "/home/me/two"]]) {
    reply.repo.root = root;
    at(folder);
    await tick();
  }
  assert.ok(!panel.changes.failed && !panel.page && asked("services").length === before + 1);
  reply.repo.services.push({ ...reply.repo.services[0], id: "supabase", name: "Supabase" });
  await reread();
  assert.equal(asked("services").length, before + 2, "a new service is asked at once");
});

test("the account of a service is asked again after ten minutes, and its row says so", async () => {
  app.reply = ([mode]) => mode === "services" ? failed : undefined;
  reply.repo.root = "/home/me/two";
  at("/home/me/two");
  await tick();
  assert.ok(shows("Account not known"));
  const end = hold(ok({ vercel: { account: "me@example.com", note: "" } }), "services");
  now += 600_001;
  await tick();
  assert.ok(/Checking…$/.test(text(find("cli-0"))));
  await end();
  const next = hold(failed, "services");
  now += 600_001;
  await tick();
  assert.ok(/me@example\.com$/.test(text(find("cli-0"))), "the last answer stays");
  await next();
  assert.ok(/me@example\.com$/.test(text(find("cli-0"))));
});

test("only Check all asks the services again", async () => {
  look("sentry", "");
  const services = asked("services").length;
  await press("check");
  assert.equal(asked("services").length, services);
  look("", "");
  const end = hold(ok({ vercel: { account: "other@example.com", note: "" } }), "services");
  for (let i = 0; i < 2; i++) await press("check");
  assert.ok(asked("services").length === services + 1 && /Checking…$/.test(text(find("cli-0"))), "once at a time, and the old answer can be of another account");
  await end();
  assert.ok(shows("other@example.com") && !shows("me@example.com"));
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
  const end = hold(states({}), "check", "claude-default");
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
  gate.resolve(states({ sentry: "connected" }));
  await settle();
  await settle();
  assert.deepEqual([asked("check").length, panel.checks.queue.size], [1, 0]);
});

test("without the accounts the panel opens Accounts, and it reads only this computer", async () => {
  at("/home/me/third");
  app.reply = () => ok({ error: "Workbench could not list the accounts.", unlisted: true });
  await tick();
  assert.ok(shows("could not list the accounts") && find("open-accounts") && !find("try-again"));
  at("/home/me/repo", "box/");
  const calls = app.calls.length;
  await tick();
  assert.ok(app.calls.length === calls && shows("only this computer"));
  app.panes = [];
  app.machine = "box";
  assert.ok(shows("only this computer"), "a space on another machine whose tab is no terminal");
});
