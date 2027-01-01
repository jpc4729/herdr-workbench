#!/usr/bin/env node
// What goes to search.py and work.py, here and on another computer. With the real shell and Python, and a program that repeats its argument.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";
import { scratch } from "../../support/scratch.mjs";

const homes = { "": `${scratch}/my home`, studio: `${scratch}/its home` }, asked = [];
const appOf = (home) => `${home}/.config/herdr-app`;
for (const home of Object.values(homes)) for (const file of ["search.py", "work.py"]) {
  const folder = `${appOf(home)}/mods/workbench-accounts/scripts`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/${file}`, "import json, sys\nprint(json.dumps({'program': sys.argv[0], 'said': sys.argv[1:]}))\n");
}
const app = { exec: async (command, args, { on }) => {
  asked.push([command, ...args].join(" "));
  return { code: 0, stdout: execFileSync(command, args, { env: { HOME: homes[on ?? ""], PATH: "/usr/bin:/bin" }, encoding: "utf8" }) };
} };
fakeHerdr(app, { machines: () => [{ name: null, layout: "ready" }, { name: "studio", layout: "ready" }], appHome: () => appOf(homes[""]) });
const { askWork, request } = await import("../../../../herdr-app/shared/sessions/request.js");

test("another computer gets the same request as one argument, for the same program in its own home", async () => {
  const input = { op: "query", q: `it's "one" $HOME \`id\` ; x\n -c` };
  for (const [machine, home] of Object.entries(homes)) for (const [ask, file] of [[request, "search.py"], [askWork, "work.py"]]) {
    const { program, said } = await ask(machine, input);
    assert.deepEqual([program, said.map(JSON.parse)], [`${appOf(home)}/mods/workbench-accounts/scripts/${file}`, [input]], `${file} on “${machine}”`);
  }
  assert.ok(asked.filter((text) => text.includes(homes[""])).length === 2, "a path of the home here goes to no other computer");
});

test("an error never has the text of the request", async () => {
  const { exec } = app;
  app.exec = async (_command, args) => { throw Error(`Cannot start: ${args.join(" ")}`); };
  await assert.rejects(request("studio", { op: "query", q: "secret" }), { message: "Session history is unavailable." });
  app.exec = async () => ({ code: 1, stdout: "", stderr: "secret" });
  await assert.rejects(request("", { op: "query", q: "secret" }), { message: "Session history is unavailable." });
  app.exec = exec;
});
