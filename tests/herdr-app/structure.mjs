#!/usr/bin/env node
// Each file of a mod is in the place that its job gives it, and the subjects of shared/ have one direction.
// docs/conventions.md has the questions and their reasons, and says what only a person can check.
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const APP = join(import.meta.dirname, "../../herdr-app"), MODS = join(APP, "mods");
const ROLES = ["data", "model", "state", "view"], OUTSIDE = ["exec", "hc", "readTextFile", "writeTextFile", "watchFolder"];
/** What only state/ and the window may use of Herdr: the user and the memory. */
const ASKS = ["askFirst", "notify", "openOverlay", "run", "setShared", "settings", "shared"];
/** What a file of each role may import from its own mod. */
const USES = { main: ROLES, view: ["view", "state", "model"], state: ["state", "data", "model"], data: ["data", "model"], model: ["model"] };

const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** Each import and re-export of a text, as the names and the file or module. */
const imports = (text) => [...text.matchAll(/^(?:import|export) (?:([^"';]*?) from )?"([^"]+)"/gm)]
  .map(([, names = "", from]) => ({ from, names: names.replace(/[{}]/g, "").split(",").map((name) => name.trim().split(" as ")[0]).filter(Boolean) }));
const drawing = (name) => name !== "View" && !/(State|Handle)$/.test(name); // the state of a field or of a scroll position is no drawing

/** What a text does itself. */
function does(text) {
  const code = withoutComments(text), used = imports(code), of = (module) => used.filter(({ from }) => from === module).flatMap(({ names }) => names);
  return {
    used,
    herdr: of("herdr").length > 0,
    outside: of("herdr").some((name) => OUTSIDE.includes(name) || name === "*") || used.some(({ from }) => from === "fs/promises") || /(?<![\w.$])(?:exec|fetch)\(/.test(code),
    asks: of("herdr").some((name) => ASKS.includes(name)) || used.some(({ names }) => names.includes("askFirst")),
    remembers: /\blocalStorage\b/.test(code),
    draws: [...of("gpui-kit"), ...of("gpui-base")].some(drawing),
    waits: /\bawait\b/.test(code) || of("herdr").some((name) => ["setShared", "nextCommand"].includes(name)),
    makes: used.filter(({ from }) => from.includes("/state/")).some(({ names }) => names.some((name) => new RegExp(`\\bnew ${name}\\(`).test(code))),
  };
}

/** The feature and the role of a JS file in its mod, from its path only. */
function place(file) {
  const [, ...path] = file.split("/"), name = path.pop();
  if (!path.length) return { feature: "", role: ["main.js", "link.js"].includes(name) ? "main" : name === "model.js" ? "model" : null };
  if (ROLES.includes(path[0])) return { feature: "", role: path[0] };
  if (path.length === 1 && name === "model.js") return { feature: path[0], role: "model" };
  return { feature: path[0], role: ROLES.includes(path[1]) ? path[1] : null };
}

/** What is wrong with a JS file of a mod, in the words of the standard. */
function faults(file, text) {
  const { feature, role } = place(file), { used, herdr, outside, asks, remembers, draws, waits, makes } = does(text), found = [];
  if (file.split("/")[1] === "scripts") return ["is JavaScript in scripts/"];
  if (!role) found.push("has no role");
  if (outside && role !== "data") found.push("reaches outside, but is not in data/");
  if (draws && !["view", "main"].includes(role)) found.push("draws, but is not in view/");
  if (role === "data" && asks) found.push("asks, tells or shares in data/");
  if (remembers && role !== "state") found.push("keeps memory, but is not in state/");
  if (role === "view" && waits) found.push("waits or keeps state in view/");
  if (role === "view" && makes && !feature) found.push("makes the state in view/");
  if (role !== "main" && used.some(({ names }) => names.includes("nextCommand"))) found.push("takes the commands, as only main.js does");
  if (role === "model" && (herdr || waits)) found.push("decides, but uses Herdr or waits");
  if (/(?:from |import\()"[./]*\/main\.js"/.test(text)) found.push("depends on main.js");
  for (const { from } of used.filter((one) => role && one.from.startsWith("."))) {
    const target = relative(MODS, join(MODS, dirname(file), from));
    if (target.startsWith("..")) continue; // shared/
    const other = place(target);
    if (other.role && other.role !== "main" && !USES[role].includes(other.role)) found.push(`imports ${other.role} into ${role}`);
    if (feature && other.feature && other.feature !== feature && ["data", "view"].includes(other.role)) found.push(`imports ${other.role} of the feature ${other.feature}`);
  }
  return [...new Set(found)];
}

/** The uses that go back to where they come from. @param {[string, string][]} uses from the first to the second */
function circles(uses) {
  /** All that `from` needs, also through others. @param {string} from */
  const needs = (from, seen = new Set()) => {
    for (const [user, used] of uses) if (user === from && !seen.has(used)) needs(used, seen.add(used));
    return seen;
  };
  return [...new Set(uses.map(([user]) => user))].filter((one) => needs(one).has(one)).map((one) => `${one}/: uses a folder that uses it`);
}

/** The modules that the `__init__.py` of a folder names, each on a line of its own. @param {string} folder */
function modules(folder) {
  const list = join(MODS, folder, "__init__.py");
  return existsSync(list) ? [...readFileSync(list, "utf8").matchAll(/^(\w+) {2,}/gm)].map(([, name]) => name) : [];
}

/** Whether Node can load a file with nothing of Herdr. @param {string} file */
const loads = (file) => import(pathToFileURL(join(MODS, file)).href).then(() => true, () => false);

test("each file of a mod is where its job puts it", async () => {
  const files = globSync("**/*", { cwd: MODS, withFileTypes: true }).filter((one) => one.isFile() && one.name !== ".DS_Store" && !one.parentPath.includes("__pycache__"))
    .map((one) => relative(MODS, join(one.parentPath, one.name)));
  assert.ok(files.length > 200, "the pattern finds the mods");
  /** The role of each file, and the files that make the state, by feature. */
  const found = [], roles = new Map(), frames = new Map(), uses = [];
  for (const file of files) {
    const [mod, first, ...rest] = file.split("/");
    if (/\.(py|zsh|sh|swift)$/.test(file)) {
      if (first !== "scripts") found.push(`${file}: is a program, but is not in scripts/`);
      else if (rest.length > 1 && rest.at(-1) !== "__init__.py" && !modules(dirname(file)).includes(basename(file, ".py"))) found.push(`${file}: is not in the list of its __init__.py`);
    }
    else if (file.endsWith(".js")) {
      const text = readFileSync(join(MODS, file), "utf8"), { feature, role } = place(file), { used, makes } = does(text), home = `${mod}/${feature}`;
      found.push(...faults(file, text).map((why) => `${file}: ${why}`));
      if (role === "model" && !await loads(file)) found.push(`${file}: needs Herdr to load`);
      if (!feature) continue;
      roles.set(home, [...roles.get(home) ?? [], role]);
      if (role === "view" && makes) frames.set(home, [...frames.get(home) ?? [], file]);
      for (const { from } of used) {
        const target = from.startsWith(".") ? join(dirname(file), from) : "", other = target.startsWith(`${mod}/`) ? place(target).feature : "";
        if (other && other !== feature) uses.push([home, `${mod}/${other}`]);
      }
    } else if (!rest.length && !/^(mod\.json|LICENSE|[\w-]+\.svg)$/.test(first)) found.push(`${file}: is no picture, license or manifest`);
  }
  for (const [feature, its] of roles) if ([1, its.length].includes(new Set(its).size)) found.push(`${feature}/: is no feature, because it has one role, or one file for each role`);
  for (const [feature, its] of frames) if (its.length > 1) found.push(`${feature}/: makes its state in ${its.length} files of view/`);
  assert.deepEqual([...found, ...circles(uses)].sort(), []);
});

test("a file of shared/ has one role and two users, and its subjects have one direction", () => {
  const files = globSync("{mods,shared}/**/*.js", { cwd: APP }).map((file) => [file, readFileSync(join(APP, file), "utf8")]);
  /** Who uses each file, also only a type of it: a mod, or a file of shared/. @type {Map<string, Set<string>>} */
  const users = new Map(files.filter(([file]) => file.startsWith("shared/")).map(([file]) => [file, new Set()]));
  for (const [file, text] of files) for (const [, from] of text.matchAll(/"(\.[^"]+\.js)"/g)) users.get(join(dirname(file), from))?.add(file.startsWith("shared/") ? file : file.split("/")[1]);
  const found = [], uses = [], subject = (file) => file.split("/").slice(0, -1)[1] ?? "";
  for (const [file, text] of files.filter(([file]) => users.has(file))) {
    const { used, outside, asks, draws } = does(text), its = [...users.get(file)];
    if (its.length < 2 && !its.some((one) => one.startsWith("shared/"))) found.push(`${file}: is only for ${its[0] ?? "nobody"}`);
    if (outside && (asks || draws || subject(file) === "ui")) found.push(`${file}: reaches outside, and also asks, tells, shares or draws`);
    for (const { from } of used.filter((one) => one.from.startsWith("."))) {
      const other = subject(join(dirname(file), from));
      if (other !== subject(file)) uses.push([`shared/${subject(file)}`, `shared/${other}`]);
      if (other && other !== "ui" && subject(file) === "ui") found.push(`${file}: a control knows ${other}/`);
    }
  }
  assert.ok(uses.length > 50, "the pattern finds the imports");
  assert.deepEqual([...found, ...circles(uses)].sort(), []);
});

test("the test sees what the standard forbids", () => {
  const why = (file, text) => faults(file, text).join(", ");
  assert.equal(why("tabs/misc/x.js", ""), "has no role");
  assert.match(why("tabs/view/x.js", 'import * as herdr from "herdr";'), /reaches outside/);
  assert.match(why("tabs/view/x.js", "export const read = (exec) => exec(1);"), /reaches outside/);
  assert.match(why("tabs/view/x.js", 'import { a } from "../data/a.js";'), /imports data into view/);
  assert.match(why("tabs/view/x.js", "async () => { await 1; };"), /waits/);
  assert.match(why("tabs/model/x.js", "export const f = async (run) => { await run(); };"), /waits/);
  assert.match(why("tabs/view/x.js", 'import { Rows } from "../state/rows.js";\nconst rows = new Rows();'), /makes the state/);
  assert.match(why("tabs/state/x.js", 'import { div } from "gpui-kit";'), /draws/);
  assert.match(why("tabs/state/x.js", 'import { nextCommand } from "herdr";'), /takes the commands/);
  assert.match(why("tabs/state/x.js", '/** @import { Tabs } from "../main.js" */'), /depends on main/);
  assert.match(why("tabs/data/x.js", 'import { exec, notify } from "herdr";'), /asks/);
  assert.match(why("tabs/data/x.js", "localStorage.getItem(1);"), /keeps memory/);
  assert.match(why("tabs/files/state/x.js", 'import { a } from "../../history/data/a.js";'), /of the feature history/);
  assert.equal(why("tabs/files/state/x.js", 'import { a } from "../../history/model.js";'), "");
  assert.equal(why("tabs/state/x.js", '/** @import { Element } from "gpui-kit" */\nimport { InputState } from "gpui-base";\nimport { read } from "../data/read.js";'), "");
  assert.deepEqual(circles([["a", "b"], ["b", "c"], ["c", "b"]]), ["b/: uses a folder that uses it", "c/: uses a folder that uses it"]);
});
