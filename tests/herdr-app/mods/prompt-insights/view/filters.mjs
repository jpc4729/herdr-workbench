#!/usr/bin/env node
// The buttons of the filters, and what the menu of each one offers.
import assert from "node:assert/strict";
import test from "node:test";
import { element, fakeHerdr } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const { Filters } = await import("../../../../../herdr-app/mods/prompt-insights/state/filters.js");
const { filterButtons } = await import("../../../../../herdr-app/mods/prompt-insights/view/filters.js");

const known = { projects: ["aspen", "birch"], folders: { aspen: ["/src/aspen"], birch: ["/src/birch"] } };
const rows = [{ machine: "", cwd: "/src/aspen" }, { machine: "", cwd: "/src/cedar" }, { machine: "studio", cwd: "/src/cedar" }];

function setup() {
  Object.assign(app, { machines: [{ name: null }, { name: "studio" }], spaces: [{ machine: "studio", folder: "/src/cedar" }, { machine: null, folder: "/src/oak" }] });
  const filters = new Filters({ known }, () => {});
  /** The buttons by their ID. */
  const buttons = (tab = {}) => {
    const shown = {};
    filterButtons({ button: (choice) => { shown[choice.id] = choice; return element(); } }, filters, { narrow: false, rows, ...tab });
    return shown;
  };
  const items = (id, query = "", tab) => buttons(tab)[id].groups(query).flat();
  /** What a menu says, with the choice that holds now in brackets. */
  const menu = (...args) => items(...args).map(({ heading, label, chosen }) => heading ?? (chosen ? `[${label}]` : label)).join(", ");
  const choose = (id, label) => items(id).find((item) => item.label === label).run();
  return { filters, buttons, menu, choose };
}

test("each menu marks its choice, and has only the projects of the chosen machine", () => {
  const { filters, buttons, menu, choose } = setup();
  assert.equal(menu("days"), "Last 7 days, [Last 30 days], Last 90 days, All dates");
  assert.equal(menu("tool"), "[All tools], Claude Code, Codex, Antigravity, Grok");
  assert.equal(menu("machine"), "[All machines], This Mac, studio");
  assert.equal(menu("project"), "[All projects], aspen, birch, cedar · This Mac, cedar · studio, oak · This Mac", "a folder once, and none of a project");
  choose("machine", "studio");
  assert.deepEqual([menu("machine"), menu("project")], ["All machines, This Mac, [studio]", "[All projects], cedar · studio"]);
  choose("project", "cedar · studio");
  assert.equal(menu("project"), "All projects, [cedar · studio]");
  choose("machine", "This Mac");
  assert.equal(menu("project"), "[All projects], aspen, birch, cedar · This Mac, oak · This Mac");
  choose("project", "aspen");
  choose("machine", "This Mac");
  assert.equal(filters.project, "aspen", "the same machine again changes nothing");
  assert.equal(menu("project"), "All projects, [aspen], birch, cedar · This Mac, oak · This Mac");
  assert.deepEqual([buttons().project.text, buttons().machine.text], ["aspen", "This Mac"]);
  app.machines.pop();
  assert.ok(!buttons({ rows: null }).machine, "a report has no machines");
  assert.equal(menu("project", "", { rows: null }), "All projects, [aspen], birch");
});

test("words find a project or a folder, and a path goes to each machine", () => {
  const { menu } = setup();
  assert.equal(menu("project", "BIR"), "birch");
  assert.equal(menu("project", "ced"), "cedar · This Mac, cedar · studio");
  assert.equal(menu("project", "/src/new"), "new · This Mac, new · studio");
  assert.equal(menu("filters", "bir", { narrow: true }), "Project, birch");
  assert.equal(menu("filters", "nothing", { narrow: true }), "");
});

test("the one button of a narrow tab counts the filters beside the period", () => {
  const { filters, buttons, menu } = setup(), words = (tab) => buttons({ narrow: true, ...tab }).filters.text;
  assert.equal(words(), "30 days");
  assert.equal(menu("filters", "", { narrow: true }).split(", ").filter((name) => /^(Period|Tool|Machine|Project)$/.test(name)).join(" "), "Period Tool Machine Project");
  filters.setMachine(null, "studio");
  assert.deepEqual([words(), words({ rows: null })], ["30 days, 1 more", "30 days"]);
  filters.set(null, { days: 0, tool: "codex" });
  assert.equal(words(), "All dates, 2 more");
  filters.setProject(null, "aspen");
  assert.equal(words(), "All dates, 2 more", "a project has its own machine");
  filters.setFolder(null, { machine: "studio", path: "/src/cedar" });
  assert.equal(words(), "All dates, 2 more");
  app.machines.pop();
  filters.setProject(null, "");
  assert.ok(buttons().machine, "a chosen machine can be gone");
  filters.clear(null);
  assert.ok(!buttons().machine);
});
