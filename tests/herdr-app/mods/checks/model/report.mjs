#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { nothing, readReport } from "../../../../../herdr-app/mods/checks/model/report.js";
import { linesOf } from "../../../../../herdr-app/mods/checks/model/text.js";
import { changedText, summaryOf } from "../../../../../herdr-app/mods/checks/model/words.js";
import { at, edited, work } from "../../../support/hosts/session.mjs";
import { check, command, missing, picture, report, review } from "../support/report.mjs";

const ID = `${at(40)}-${"ab".repeat(8)}`;
const TARGET = { machine: "" };
const why = (sets, more = {}) => Object.values(nothing({ own: sets?.[0], loading: !sets, failed: false }, { target: TARGET, work: work({ files: [] }), ...more }, "~/checks")).join(" ");
test("each reason for no report", () => {
  assert.match(why([], { target: { machine: "box" } }), /runs on box/);
  assert.match(why(null), /Loading the checks…/);
  assert.match(why([], { work: null }), /Loading the checks…/);
  assert.match(nothing({ loading: true, failed: true }, { target: TARGET, work: work({ files: [] }) }, "~/checks").text, /permissions of the folder ~\/checks\./);
  const read = (json) => [readReport(ID, typeof json === "string" ? json : JSON.stringify(json), ["1.png"])];
  assert.equal(nothing({ own: read(report())[0], incomplete: true }, { target: TARGET, work: work({ files: [] }) }, "~/checks"), null, "what can be read shows");
  assert.match(why(read(report({ schema: 2, groups: "new" }))), /newer version/);
  assert.equal(read("{")[0].owner, null, "nobody can tell whose it is");
  for (const broken of [
    { groups: [{ name: "A", checks: Array(40).fill(check("one")) }, { name: "B", checks: [check("extra")] }] },
    { schema: 0 }, { rate: 11 }, { rate: "8" }, { verdict: "" }, { missing: null }, { groups: {} }, { groups: [{ name: "g", checks: [{ text: "a" }] }] },
    { missing: [missing("a", { blocks: "no" })] }, { missing: Array(41).fill(missing("a")) }, { groups: [{ name: "g", checks: [check("a", { failed: 1 })] }] },
    ...[{ image: "../../a.png" }, { image: "a.png" }, { width: 0 }, { height: 5000 }, { at: -1 }].map((more) => ({ groups: [{ name: "g", checks: [check("a", { picture: picture(more) })] }] })),
    ...[{ exit: null }, { here: "yes" }, { text: "a".repeat(40_001) }, { step: 1 }].map((more) => ({ groups: [{ name: "g", checks: [check("a", { command: command("a", more) })] }] })),
    { groups: [{ name: "g", checks: [check("a", { review: review({ ready: "yes" }) })] }] }, { groups: [{ name: "g", checks: [check("a", { command: command("a"), review: review() })] }] },
  ]) assert.match(why(read(report(broken))), /damaged/, JSON.stringify(broken).slice(0, 200));
  const long = { groups: [{ name: "g", checks: [check("a", { command: command("🧪".repeat(20_000)) })] }] };
  assert.ok(read(report(long))[0].report, "the longest command that checks.py saves");
  const intact = read(report())[0].report;
  assert.equal(summaryOf(intact), "4 checks passed, 1 missing.");
  assert.equal(summaryOf({ ...intact, groups: [] }), "Nothing checked, 1 missing.");
  assert.equal(summaryOf({ ...intact, missing: [], groups: [{ name: "g", checks: [intact.groups[0].checks[0]] }] }), "1 check passed.");
});

test("text of the session cannot control the panel", () => {
  const [{ report: read }] = [readReport(ID, JSON.stringify(report({ verdict: "a\u202eb\x1b[31mc" })), [])];
  assert.equal(read.verdict, "a\uFFFDbc");
  assert.deepEqual(linesOf("10%\r50%\r100%\n\tx\x07\n", 5), { hidden: 0, lines: ["100%", "    x\u2407"] });
  assert.equal(linesOf("a".repeat(5000), 5).lines[0].length, 400);
});

test("the files that changed after the checks have their names, and the others a number", () => {
  const after = (...names) => changedText({ work: work({ files: [edited("old.js", 10), ...names.map((name) => edited(name, 30))] }), tree: null }, at(20));
  assert.equal(after("a.js", "b.js"), "2 files changed after these checks: a.js and b.js.");
  assert.equal(after("a.js", "b.js", "c.js", "d.js"), "4 files changed after these checks: a.js, b.js and 2 more.");
  assert.equal(after(), "");
  assert.equal(changedText({ work: { status: "unknown", reason: "session" }, tree: null }, at(20)), "");
});
