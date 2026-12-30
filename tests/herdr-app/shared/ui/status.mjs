#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const home = new URL("../../../../herdr-app/", import.meta.url);
const { stateIcon, total } = await import(new URL("shared/ui/status.js", home));

const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (color) => color.map((c) => c / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };

test("the icon of each state stands out in both themes, also on the chosen row", () => {
  for (const name of ["dark-2026", "light-2026"]) {
    app.dark = name.startsWith("dark");
    const { chrome, popover, selected } = JSON.parse(readFileSync(new URL(`themes/${name}.json`, home), "utf8")).colors;
    const over = parts(selected), alpha = parseInt(selected.slice(7), 16) / 255;
    const backs = [chrome, popover].map(parts).flatMap((row) => [row, row.map((c, i) => c * (1 - alpha) + over[i] * alpha)]);
    for (const status of ["blocked", "done", "working", "idle"]) for (const back of backs) {
      const color = stateIcon(status).$text_color;
      assert.ok(contrast(parts(color), back) >= 3, `${name} ${status} ${color}`);
    }
  }
});

test("a count has commas, also where the engine has no locales", () => {
  assert.deepEqual([1, 0, 999, 1000, 1234567].map((n) => total(n, "file")), ["1 file", "0 files", "999 files", "1,000 files", "1,234,567 files"]);
});
