#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

fakeHerdr();

// Compare with the icons that VS Code 1.151 shows, without needing VS Code.
const home = new URL("../../../../../herdr-app/", import.meta.url);
const { fileIcon } = await import("../../../../../herdr-app/shared/ui/icons/file-icons.js");
const { ICONS, ...tables } = await import("../../../../../herdr-app/shared/ui/icons/file-icons-data.js");

const FILES = [
  // Seti's exact names win over the extension.
  ["README.md", "info"],
  ["tsconfig.json", "tsconfig"],
  ["TODO.md", "todo"],
  // The longest extension wins.
  ["a.d.ts", "typescript"],
  ["a.test.ts", "typescript"],
  // Languages match an exact name, a pattern, then an extension.
  [".gitignore", "git"],
  ["Dockerfile", "docker"],
  ["compose.prod.yaml", "docker"],
  ["ci.yaml", "yml"],
  ["notes.md", "markdown"],
  ["x.PY", "python"],
  ["main.rs", "rust"],
  ["run.sh", "shell"],
  // Unknown names get the default, also when they are names of object members.
  ["justfile", "default"],
  ["constructor", "default"],
  ["a.unknown", "default"],
];

test("a file gets the icon that VS Code picks for its name, in the colors for dark and light", () => {
  for (const [name, icon] of FILES) {
    const [dark, light] = [fileIcon(name, true), fileIcon(name, false)];
    assert.deepEqual([dark.path, light.path], Array(2).fill(`mods/workbench-files/icons/${icon}.svg`), name);
    assert.notEqual(dark.color, light.color, name);
  }
  assert.deepEqual([fileIcon("main.rs", true).color, fileIcon("main.rs", false).color], ["#6d8086", "#627379"]);
});

test("every name, extension and pattern has a known icon", () => {
  for (const [table, icons] of Object.entries(tables)) {
    assert.ok(icons.size, table);
    for (const [key, icon] of icons) assert.ok(ICONS.has(icon), `${table} ${key}: ${icon}`);
  }
});

test("every icon has two colors and a drawable SVG, and no SVG is unused", () => {
  const files = new Set();
  for (const [icon, [file, ...colors]] of ICONS) {
    files.add(`${file}.svg`);
    assert.equal(colors.length, 2, icon);
    for (const color of colors) assert.match(color, /^#[0-9a-f]{6}$/, icon);
    const svg = readFileSync(new URL(`mods/files/icons/${file}.svg`, home), "utf8");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" [^<>]*viewBox="0 0 1000 1000"[^<>]*>\n  <!--[^<>]*-->\n  <path d="M[-\d ,MLHVQCZ]+Z" \/>\n<\/svg>\n$/, file);
  }
  const folder = readdirSync(new URL("mods/files/icons/", home));
  assert.deepEqual(folder.filter((file) => file.endsWith(".svg")).sort(), [...files].sort());
  assert.ok(folder.includes("LICENSE"));
});
