#!/usr/bin/env node
// How the finder reads what the user types, and which names fit it best.
import assert from "node:assert/strict";
import { test } from "node:test";
import { best, parse, placeIn } from "../../../../../herdr-app/mods/find/model/query.js";

const top = (words, ...paths) => best(paths, words, (path) => path, 10).map(({ item }) => item);

test("the query has a name, a line and a column, or a text after %", () => {
  assert.deepEqual(parse("main.js"), { mode: "go", words: "main.js" });
  assert.deepEqual(parse("main.js:12"), { mode: "go", words: "main.js", line: 12 });
  assert.deepEqual(parse("main.js:12:5"), { mode: "go", words: "main.js", line: 12, column: 5 });
  assert.deepEqual(parse("main.js:"), { mode: "go", words: "main.js" }, "the person still types the line");
  assert.deepEqual(parse("% a:12"), { mode: "text", words: "a:12" });
});

test("a match in the name goes before one in the folders", () => {
  assert.deepEqual(top("tabs", "tabs/deep/other.js", "src/tabs.js"), ["src/tabs.js", "tabs/deep/other.js"]);
  assert.deepEqual(top("main", "src/domain.js", "src/main.js"), ["src/main.js", "src/domain.js"]);
  assert.deepEqual(top("rtm", "src/other.js", "red-tiles/main.js"), ["red-tiles/main.js"]);
  assert.deepEqual(top("red main", "blue-tiles/main.js", "red-tiles/main.js"), ["red-tiles/main.js"], "each word must fit");
  assert.deepEqual(top("tiles/main", "red-tiles/main.js", "main/tiles.js"), ["red-tiles/main.js"]);
  assert.deepEqual(top("zzz", "a.js"), []);
  assert.deepEqual([["main", "src/main.js"], ["fb", "src/FooBar.js"]].map(([words, path]) => best([path], words, String, 1)[0].fit.hits), [[4, 5, 6, 7], [4, 7]]);
});

test("a capital letter makes the place of a text exact", () => {
  assert.equal(placeIn("The needle", "Needle"), -1);
  assert.equal(placeIn("The Needle", "needle"), 4);
});
