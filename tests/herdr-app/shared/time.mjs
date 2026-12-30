#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { age, ago, clock, day, stamp } from "../../../herdr-app/shared/time.js";

const at = (...parts) => new Date(...parts).getTime(), now = at(2026, 11, 25, 15, 30), MINUTE = 60_000;

test("how long ago, in a sentence and in a narrow row", () => {
  const cases = [[20_000, "just now", "<1m"], [12 * MINUTE, "12 min ago", "12m"], [210 * MINUTE, "3 h ago", "3h"], [50 * 60 * MINUTE, "2 d ago", "2d"]];
  for (const [past, long, short] of cases) assert.deepEqual([ago(now - past, now), age(now - past, now)], [long, short]);
  assert.equal(ago("2026-12-18T10:00:00Z", Date.parse("2026-12-18T13:30:00Z")), "3 h ago");
  assert.deepEqual([ago("no date", now), age(NaN, now), age(now + MINUTE, now)], ["", null, null], "no time, or one to come");
});

test("the day of a change in a list", () => {
  const cases = [[now - 30_000, "now"], [at(2026, 11, 25, 9, 5), "09:05"], [at(2026, 11, 24, 23, 59), "yesterday"], [at(2026, 11, 23, 23), "23 Dec"], [at(2025, 11, 25), "25 Dec 2025"]];
  for (const [then, text] of cases) assert.equal(stamp(then, now), text);
  assert.deepEqual([day(now, now), day(at(2025, 11, 25), now)], ["25 Dec", "25 Dec 2025"], "a day of a chart has no time of day");
});

test("the time of an event, with its day unless it is today", () => {
  assert.deepEqual([clock(at(2026, 11, 25, 9, 5), now), clock(at(2026, 11, 24, 9, 5), now)], ["09:05", "09:05 on 24 Dec"]);
});
