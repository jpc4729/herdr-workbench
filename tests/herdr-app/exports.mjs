#!/usr/bin/env node
// Each export of a mod or a shared module has a user in another file, in the app or in a test. An `export` that
// nobody needs tells a reader that other code depends on it.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const repo = join(import.meta.dirname, "../.."), read = (pattern) => globSync(pattern, { cwd: repo }).map((file) => [file, readFileSync(join(repo, file), "utf8")]);

test("each export has a user in another file", () => {
  const app = read("herdr-app/{mods,shared}/**/*.js"), words = [...app, ...read("tests/herdr-app/**/*.mjs")].map(([file, text]) => [file, new Set(text.match(/[\w$]+/g))]);
  const exported = app.flatMap(([file, text]) => [...text.matchAll(/^export (?:async )?(?:const|let|class|function\*?) ([\w$]+)/gm)].map(([, name]) => [file, name]));
  assert.ok(exported.length > 100, "the pattern finds the exports");
  assert.deepEqual(exported.filter(([file, name]) => !words.some(([other, names]) => other !== file && names.has(name))).map((one) => one.join(" ")), []);
});
