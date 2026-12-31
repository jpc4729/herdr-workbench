#!/usr/bin/env node
// Each file of a mod is in the place that its job gives it. docs/conventions.md has the questions and their reasons.
// `LIST=1 node tests/herdr-app/structure.mjs` prints what is wrong now.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { test } from "node:test";

const APP = join(import.meta.dirname, "../../herdr-app"), MODS = join(APP, "mods");
const ROLES = ["data", "model", "state", "view"], OUTSIDE = ["exec", "hc", "readTextFile", "writeTextFile", "watchFolder"];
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
    draws: [...of("gpui-kit"), ...of("gpui-base")].some(drawing),
    waits: /\bawait\b/.test(code) || of("herdr").some((name) => ["setShared", "nextCommand"].includes(name)),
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

/** What is wrong with a JS file, in the words of the standard. */
function faults(file, text) {
  const { role } = place(file), { used, herdr, outside, draws, waits } = does(text), found = [];
  if (file.split("/")[1] === "scripts") return ["is JavaScript in scripts/"];
  if (!role) found.push("has no role");
  if (outside && role !== "data") found.push("reaches outside, but is not in data/");
  if (draws && !["view", "main"].includes(role)) found.push("draws, but is not in view/");
  if (role === "view" && waits) found.push("waits or keeps state in view/");
  if (role === "model" && herdr) found.push("decides, but uses Herdr");
  if (/(?:from |import\()"[./]*\/main\.js"/.test(text)) found.push("depends on main.js");
  for (const { from } of used.filter((one) => role && one.from.startsWith("."))) {
    const target = relative(MODS, join(MODS, dirname(file), from));
    if (target.startsWith("..")) continue; // shared/
    const other = place(target).role;
    if (other && other !== "main" && !USES[role].includes(other)) found.push(`imports ${other} into ${role}`);
  }
  return [...new Set(found)];
}

/** Every fault of the mods and of shared/, each as "file: fault". */
function all() {
  const files = globSync("**/*", { cwd: MODS, withFileTypes: true }).filter((one) => one.isFile() && one.name !== ".DS_Store" && !one.parentPath.includes("__pycache__"))
    .map((one) => relative(MODS, join(one.parentPath, one.name)));
  assert.ok(files.length > 200, "the pattern finds the mods");
  const found = [], roles = new Map();
  for (const file of files) {
    const [mod, first, ...rest] = file.split("/");
    if (/\.(py|zsh|sh|swift)$/.test(file)) { if (first !== "scripts") found.push(`${file}: is a program, but is not in scripts/`); }
    else if (file.endsWith(".js")) {
      found.push(...faults(file, readFileSync(join(MODS, file), "utf8")).map((why) => `${file}: ${why}`));
      const { feature, role } = place(file);
      if (feature && role) roles.set(`${mod}/${feature}`, (roles.get(`${mod}/${feature}`) ?? new Set()).add(role));
    } else if (!rest.length && !/^(mod\.json|LICENSE|[\w-]+\.svg)$/.test(first)) found.push(`${file}: is no picture, license or manifest`);
  }
  for (const [feature, its] of roles) if (its.size < 2) found.push(`${feature}/: is a feature with one role`);
  for (const file of globSync("shared/**/*.js", { cwd: APP })) {
    const { outside, draws } = does(readFileSync(join(APP, file), "utf8"));
    if (draws && !file.startsWith("shared/ui/")) found.push(`${file}: draws, but is not in shared/ui/`);
    if (outside && file.startsWith("shared/ui/")) found.push(`${file}: reaches outside in shared/ui/`);
  }
  return found.sort();
}

// What does not follow the standard yet, with the reason, so that a new fault of a listed file fails too. Take a line
// off the list when you move or split the file, and add none.
const NOT_YET = readFileSync(new URL("./support/structure-not-yet.txt", import.meta.url), "utf8").split("\n").filter(Boolean);

test("each file of a mod is where its job puts it", () => {
  const found = all();
  if (process.env.LIST) return console.log(found.join("\n"));
  assert.deepEqual(found.filter((one) => !NOT_YET.includes(one)), []);
  assert.deepEqual(NOT_YET.filter((one) => !found.includes(one)), [], "this is right now, so take it off the list");
});

test("the test sees what the standard forbids", () => {
  const why = (file, text) => faults(file, text).join(", ");
  assert.equal(why("tabs/misc/x.js", ""), "has no role");
  assert.match(why("tabs/view/x.js", 'import * as herdr from "herdr";'), /reaches outside/);
  assert.match(why("tabs/view/x.js", "export const read = (exec) => exec(1);"), /reaches outside/);
  assert.match(why("tabs/view/x.js", 'import { a } from "../data/a.js";'), /imports data into view/);
  assert.match(why("tabs/view/x.js", "async () => { await 1; };"), /waits/);
  assert.match(why("tabs/state/x.js", 'import { div } from "gpui-kit";'), /draws/);
  assert.match(why("tabs/state/x.js", '/** @import { Tabs } from "../main.js" */'), /depends on main/);
  assert.equal(why("tabs/state/x.js", '/** @import { Element } from "gpui-kit" */\nimport { InputState } from "gpui-base";\nimport { read } from "../data/read.js";'), "");
  assert.equal(basename(MODS), "mods");
});
