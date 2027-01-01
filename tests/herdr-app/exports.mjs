#!/usr/bin/env node
// Each export of a mod or a shared module has a user in another file of the app. An `export` that nobody needs tells a
// reader that other code depends on it. A test uses what the app uses.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

const app = join(import.meta.dirname, "../../herdr-app");

test("each export has a user in another file", () => {
  const files = globSync("{mods,shared}/**/*.js", { cwd: app }).map((file) => [file, readFileSync(join(app, file), "utf8")]);
  const used = new Set(files.flatMap(([file, text]) => [...text.matchAll(/\{([^{}]*)\} from "(\.[^"]+)"/g)]
    .flatMap(([, names, from]) => names.split(",").map((name) => `${join(dirname(file), from)} ${name.trim().split(" as ")[0]}`))));
  // Herdr itself calls what link.js exports.
  const exported = files.filter(([file]) => !file.endsWith("/link.js"))
    .flatMap(([file, text]) => [...text.matchAll(/^export (?:async )?(?:const|let|class|function\*?) ([\w$]+)/gm)].map(([, name]) => `${file} ${name}`));
  assert.ok(exported.length > 100, "the pattern finds the exports");
  assert.deepEqual(exported.filter((one) => !used.has(one)), []);
});
