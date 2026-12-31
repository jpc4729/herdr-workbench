#!/usr/bin/env node
// Each export of a mod or a shared module has a user in another file, in the app or in a test. An `export` that
// nobody needs tells a reader that other code depends on it.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const repo = join(import.meta.dirname, "../.."), read = (pattern) => globSync(pattern, { cwd: repo }).map((file) => [file, readFileSync(join(repo, file), "utf8")]);

/** The names that a file imports, also with `await import(…)` in a test. */
const imported = (text) => new Set([...text.matchAll(/\{([^{}]*)\}(?: from | = await )/g)].flatMap(([, names]) => names.split(",").map((name) => name.trim().split(/ as |:/)[0].trim())));

test("each export has a user in another file", () => {
  const app = read("herdr-app/{mods,shared}/**/*.js"), users = [...app, ...read("tests/herdr-app/**/*.mjs")].map(([file, text]) => [file, imported(text)]);
  const exported = app.flatMap(([file, text]) => [...text.matchAll(/^export (?:async )?(?:const|let|class|function\*?) ([\w$]+)/gm)].map(([, name]) => [file, name]));
  assert.ok(exported.length > 100, "the pattern finds the exports");
  assert.deepEqual(exported.filter(([file, name]) => !users.some(([other, names]) => other !== file && names.has(name))).map((one) => one.join(" ")), []);
});
