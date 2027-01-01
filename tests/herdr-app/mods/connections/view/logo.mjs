#!/usr/bin/env node
// The files of the logos.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fakeHerdr, picture } from "../../../support/herdr.mjs";

fakeHerdr();
const { logo } = await import("../../../../../herdr-app/mods/connections/view/logo.js");

test("each logo is square, only a picture, and of a brand", () => {
  const folder = new URL("../../../../../herdr-app/mods/connections/logos/", import.meta.url), files = readdirSync(folder).filter((name) => name.endsWith(".svg"));
  assert.ok(files.length > 50, "the logos are there");
  for (const name of files) {
    const said = readFileSync(new URL(name, folder), "utf8"), box = said.match(/^<svg (?:fill="#\w+" )?width="16" height="16" viewBox="\S+ \S+ (\S+) (\S+)"/);
    assert.ok(box && box[1] === box[2], `${name} is not square`);
    assert.doesNotMatch(said, /<(script|image|style|foreignObject)|href="[^#]|color\(|\son\w+=/, name);
    const drawn = logo(name.slice(0, -4), {});
    assert.equal(picture(drawn.kids[0] ?? drawn), `mods/workbench-connections/logos/${name}`, `${name} has no brand`); // a dark one is on a light tile
  }
  assert.equal(picture(logo("", {})), "mods/workbench-connections/plug.svg");
  assert.equal(picture(logo("", {}, "data/workbench-connections/a.test.png").kids[0]), "data/workbench-connections/a.test.png");
});
