#!/usr/bin/env node
// The tab of a diff: its rows, its changes and the keys.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, Changes, cx, disk, repo, reset } from "../../support/changes.mjs";
import { find, texts, until } from "../../support/herdr.mjs";

const { commit } = await import("../../../../herdr-app/mods/changes/git.js");
const { changeEnd, changeStarts, diffRows, sideRows } = await import("../../../../herdr-app/mods/changes/diff.js");

test("two sides have the same changes as one, also around the note on the last line", async () => {
  const rows = diffRows(["@@ -1,6 +1,6 @@", " a", "-b", "-c", "+B", " d", "+e", " f", "-g", "\\ No newline at end of file", "+g"]);
  const sides = sideRows(rows);
  assert.deepEqual([changeStarts(rows), changeStarts(sides)], [[2, 6, 8], [2, 5, 7]]);
  assert.deepEqual([changeEnd(rows, 8), changeEnd(sides, 7)], [11, 9]);
  assert.deepEqual(sides.slice(1, 6).map(({ left, right }) => [left?.text, left?.number, right?.text, right?.number]),
    [["a", 1, "a", 1], ["b", 2, "B", 2], ["c", 3, undefined, undefined], ["d", 4, "d", 3], [undefined, undefined, "e", 4]]);
});

test("the tab of a diff follows the shared value, and jumps between the changes", async () => {
  const { root, git, write, at } = repo();
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
  write("long", `${lines.join("\n")}\n`);
  await commit(at, "long", "changes");
  write("long", `${lines.map((text, i) => i === 4 || i === 40 ? "changed" : text).filter((_, i) => i !== 20).join("\n")}\n`);
  reset({ exec: at.exec, ...disk, props: { part: "diff", space: "s1" } });
  const target = { root, on: null, file: { group: "changes", path: "long", status: "M", fresh: false } };
  app.shared["workbench-changes.diff"] = { s1: { target, name: "long (diff)", at: 0 } };
  const view = new Changes();
  view.init({}, cx);
  const tab = view.diff, render = () => view.render(cx);
  render();
  await until(() => !tab.loading, "the diff");
  const count = () => texts(find(render(), "diff-count"))[0];
  const key = (shift) => find(render(), "changes-diff-tab").$on_key_down({ key: "f5", keystroke: shift ? "alt-shift-f5" : "alt-f5", modifiers: { alt: true, shift } }, cx);
  assert.deepEqual([count(), tab.scroll.at], ["1 of 3", tab.starts[0]]);
  key(false);
  assert.deepEqual([count(), tab.scroll.at, tab.place().line], ["2 of 3", tab.starts[1], 21], "a removed line opens at the next one");
  find(render(), "diff-next").$on_click({}, cx);
  assert.deepEqual([count(), tab.place().line], ["3 of 3", 40]);
  key(false);
  assert.equal(count(), "1 of 3");
  key(true);
  assert.equal(count(), "3 of 3");
  // Two sides when they fit. The same change stays.
  find(render(), "changes-diff-tab").$on_size_change({ width: 1200, height: 600 }, cx);
  assert.deepEqual([tab.two, count(), tab.place().line, tab.scroll.at], [true, "3 of 3", 40, tab.starts[2]]);
  find(render(), "diff-sides").$on_click({}, cx);
  assert.equal(tab.two, false);
  // One change stages, and the next one takes its place. Discard asks first.
  const space = async (keystroke, more = {}) => { find(render(), "changes-diff-tab").$on_key_down({ key: keystroke, keystroke, ...more }, cx); await until(() => !tab.busy && !tab.loading, "the change"); };
  const files = () => [git("diff", "--cached", "--numstat").split("\t").slice(0, 2).join(), git("diff", "--numstat").split("\t").slice(0, 2).join()];
  app.keyboard = null;
  await space("space");
  assert.deepEqual(files(), ["", "2,3"], "a button that has the keyboard presses itself");
  app.keyboard = "list";
  await space("space", { is_held: true });
  assert.deepEqual(files(), ["", "2,3"]);
  // A change that is not on the screen only shows.
  tab.scroll.at = null;
  await space("space");
  assert.deepEqual([files(), tab.scroll.at], [["", "2,3"], tab.starts[2]]);
  app.view = { width: 300, height: 9000 };
  await space("space");
  assert.deepEqual([files(), count()], [["1,1", "1,2"], "2 of 2"]);
  assert.deepEqual(app.runs, [["workbench-changes.refresh"]], "the panel shows it at once");
  app.overlays = [];
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: root, title: "helper" }];
  await space("backspace");
  assert.deepEqual([app.overlays[0].props.title, app.overlays[0].props.lines, files()[1]], ["Discard this change?", ["long, line 21", "- line 21", "1 agent works in this checkout:", "helper"], "1,2"]);
  app.terminals = [];
  const yes = app.overlays[0].props.command.name.replace("workbench-changes.", "");
  tab.pending.until = 0;
  tab.command(yes, cx);
  assert.deepEqual([find(render(), "diff-error").$role, files()[1]], ["alert", "1,2"], "an old answer does nothing");
  find(render(), "diff-discard").$on_click({}, cx);
  tab.command(app.overlays[1].props.command.name.replace("workbench-changes.", ""), cx);
  await until(() => !tab.busy && !tab.loading, "the discard");
  assert.deepEqual([files(), count(), tab.error], [["1,1", "1,1"], "1 of 1", ""]);
  // The tab stays at its change when others come before it, and shows the one that takes its place.
  const all = readFileSync(join(root, "long"), "utf8");
  const reload = async () => { tab.load(cx); await until(() => !tab.loading, "the diff"); };
  write("long", `first\n${all}`);
  tab.scroll.at = null;
  await reload();
  assert.deepEqual([count(), tab.changes[tab.at].lines, tab.scroll.at], ["2 of 2", ["- line 5", "+ changed"], null]);
  write("long", `first\n${all.replace("changed\nline 6", "line 5\nline 6")}`);
  await reload();
  assert.deepEqual([count(), tab.scroll.at], ["1 of 1", tab.starts[0]]);
  // Equal changes: lines above can bring another one to the same line.
  const block = (value) => `r: ${value}\n${"-\n".repeat(8)}`, long = (...values) => values.map(block).join("");
  write("long", long(3, 3, 3, 3));
  const index = git("ls-files", "-s", "long");
  git("add", "long");
  write("long", long(9, 9, 9, 9));
  await reload();
  tab.at = 2;
  write("long", `${"new\n".repeat(9)}${long(9, 9, 9, 9)}`);
  await reload();
  assert.deepEqual([count(), tab.changes[tab.at].old, tab.changes[tab.at].next], ["3 of 4", 19, 28]);
  git("update-index", "--cacheinfo", `100644,${index.split(" ")[1]},long`);
  write("long", all);
  await reload();
  // A diff that is out of date changes nothing.
  app.runs = [];
  write("long", "other\n");
  await space("space");
  assert.match(tab.error, /changed since/);
  assert.equal(files()[0], "1,1");
  app.runs = [];
  // A commit comes in the same tab.
  const id = git("rev-parse", "HEAD").trim();
  app.shared["workbench-changes.diff"] = { s1: { target: { root, on: null, commit: { id, subject: "long", author: "Ann" } }, name: "", at: 0 } };
  render();
  await until(() => !tab.loading, "the commit");
  assert.deepEqual([count(), tab.place()], ["1 of 1", { path: "long", gone: false, line: 1 }]);
  // The header of the pane says Diff, but a name of the user stays.
  tab.namePane();
  assert.deepEqual(app.runs, [], "the pane is not there yet");
  app.panes.push({ pane: "d1", mod: "workbench-changes", tab: "t2", name: null });
  tab.namePane();
  tab.namePane();
  assert.deepEqual(app.runs, [["pane.rename", { pane: "d1", name: "Diff" }]]);
  app.panes.pop();
  view.close();
  assert.equal(tab.context, null);
  app.props = null;
});
