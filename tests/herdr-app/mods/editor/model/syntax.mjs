#!/usr/bin/env node
// The language and the indent of a text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { indentOf, syntaxOf } from "../../../support/hosts/editor.mjs";

test("the indent comes from the content", () => {
  assert.deepEqual(indentOf("a\n  b\n    c\nd\n  e\n"), { tab_size: 2 });
  assert.deepEqual(indentOf("a\n    b\n        c\r\n"), { tab_size: 4 });
  assert.deepEqual(indentOf("1. a\n   - b\n2. c\n   - d\n"), { tab_size: 3 }, "a list in Markdown");
  assert.deepEqual(indentOf("/**\n * a\n */\n"), {});
  assert.deepEqual(indentOf(""), {});
});

test("the language comes from the name, then from the first line", () => {
  const language = (name, text = "") => syntaxOf(name, text, true, "#f").language;
  for (const [expected, ...names] of [
    ["go", "a.b.TSX", "a.d.ts", "main.go"], ["js", "a.mjs"], ["py", "a.py"], ["rs", "a.rs"], ["rb", "Gemfile", "Cargo.toml", "Dockerfile", "Dockerfile.dev"],
    ["sh", ".zshrc", ".gitignore", ".envrc"], ["properties", ".env", ".env.local"], ["json", "bun.lock", "a.js.map"], ["makefile", "Makefile", "justfile"],
    ["hs", "a.hs"], ["txt", "LICENSE", "go", "a.", ""],
  ]) for (const name of names) assert.equal(language(name), expected, name);
  assert.equal(language("run", "#!/usr/bin/env -S python3.12 -I\nimport os"), "py");
  assert.equal(language("run", "#!/bin/bash\r\n"), "sh");
  assert.equal(language("a.sh.tmpl", "#!/bin/sh"), "sh", "the name says nothing");
  assert.equal(language("run", "text\n#!/bin/bash"), "txt", "only the first line counts");
  for (const name of ["a.rs", "a.pl"]) assert.equal(language(name, "#!/bin/sh"), name.slice(2), "the name wins");
  assert.equal(language("icon", "<?xml version='1.0'?>"), "xml");
  assert.equal(language("a.js", "x".repeat(20_000)), "js");
  assert.equal(language("a.js", "x".repeat(20_001)), "txt", "colors make typing slow in a large file");
});

test("no language loses its colors", () => {
  // A wrong color name would silently become the color of the text.
  for (const [name, plain] of [["a.hs", "punctuation variable"], ["a.go", "punctuation"], ["a.html", "punctuation variable"], ["a.md", "link punctuation variable"]]) {
    const groups = Object.entries(syntaxOf(name, "", true, "#f").syntax).filter(([, color]) => color === "#f").map(([group]) => group);
    assert.equal(groups.sort().join(" "), plain, name);
  }
});
