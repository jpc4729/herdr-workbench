#!/usr/bin/env node
import { contrast, rgb } from "../support/contrast.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const home = new URL("../../../../../herdr-app/", import.meta.url);
const { stateIcon } = await import("../../../../../herdr-app/shared/ui/icons/status.js");

test("the icon of each state stands out in both themes, also on the chosen row", () => {
  for (const name of ["dark-2026", "light-2026"]) {
    app.dark = name.startsWith("dark");
    const { chrome, popover, selected } = JSON.parse(readFileSync(new URL(`themes/${name}.json`, home), "utf8")).colors;
    const over = rgb(selected), alpha = parseInt(selected.slice(7), 16) / 255;
    const backs = [chrome, popover].map(rgb).flatMap((row) => [row, row.map((c, i) => c * (1 - alpha) + over[i] * alpha)]);
    for (const status of ["blocked", "done", "working", "idle"]) for (const back of backs) {
      const color = stateIcon(status).$text_color;
      assert.ok(contrast(rgb(color), back) >= 3, `${name} ${status} ${color}`);
    }
  }
});
