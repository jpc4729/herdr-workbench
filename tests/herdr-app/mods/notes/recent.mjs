#!/usr/bin/env node
// The list of the Notes button: what it shows, its search and keys, and a note on its way to the Trash.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { all, find, text, until } from "../../support/herdr.mjs";
import { active, addNote, app, block, click, cx, fields, openedNote, settle } from "../../support/notes.mjs";

const { trashNote } = await import("../../../../herdr-app/mods/notes/saved-notes.js");

async function openRecent(rail) {
  click(rail.render(cx), "notes");
  await settle();
  return find(rail.render(cx), "recent-notes");
}
const recentTitles = (menu) => (find(menu, "recent-list")?.kids ?? []).map((row) => text(row.kids[0]));

test("Notes opens the list with New note first, and Enter then opens a new note", async () => {
  addNote("a.md", "# Alpha");
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  assert.deepEqual([find(menu, "recent-list").kids[0].$aria_selected, app.runs], [true, []]);
  const before = readdirSync(join(app.home, "herdr-app", "notes"));
  fields(menu)[0].emit("submit", cx);
  await openedNote();
  assert.equal(find(rail.render(cx), "recent-notes"), undefined);
  const [name, args] = app.runs[0];
  assert.equal(name, "tab.new");
  assert.deepEqual([args.mod, args.name, args.space], ["workbench-editor", "New note", "s1"]);
  assert.match(args.props.path, /\/notes\/\d{4}-\d\d-\d\d-\d{6}\.md$/);
  assert.ok(args.props.path.startsWith(app.home));
  assert.deepEqual(readdirSync(join(app.home, "herdr-app", "notes")), before, "only the first character makes the file");
});

test("the list also has the notes that could not save", async () => {
  const rail = block("rail");
  const lost = join(app.home, "herdr-app", "notes", "2026-12-26-090000.md");
  app.shared["workbench-editor.dirty"] = { [`2026-12-26-090000.md · ${lost}`]: true, "main.js · /repo/main.js": true, [`x.md · box:${app.home}/herdr-app/notes/x.md`]: true };
  const menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "2026-12-26-090000.md (not saved)"]);
  click(menu, `note-${lost}`);
  await openedNote();
  assert.equal(app.runs[0][1].name, "2026-12-26-090000.md", "the tab name can follow the title later");
  addNote("a.md", "# There\n");
  rail.block.recent.closedAt = 0;
  assert.deepEqual(recentTitles(await openRecent(rail)), ["New note", "2026-12-26-090000.md (not saved)", "There"]);
});

test("the list has the Markdown files of the notes folder with dates, newest first, and reads them at each opening", async () => {
  const rail = block("rail"), now = Date.now();
  let menu = await openRecent(rail);
  assert.match(text(menu), /No notes yet/);
  menu.$on_mouse_down_out({}, cx);
  assert.equal(find(rail.render(cx), "recent-notes"), undefined);
  click(rail.render(cx), "notes");
  assert.equal(find(rail.render(cx), "recent-notes"), undefined, "the press that closed the menu does not open it again");
  rail.block.recent.closedAt = 0;
  addNote("b.md", "\n## Backtest questions\nx", now - 60 * 86400_000);
  addNote("a.markdown", "# Release checklist\n", now);
  addNote("empty.MD", "", now - 400 * 86400_000);
  addNote("other.txt", "no note");
  addNote(".hidden.md", "no note");
  mkdirSync(join(app.home, "herdr-app", "notes", "folder.md"));
  menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Release checklist", "Backtest questions", "empty.MD"]);
  assert.match(text(menu), /Release checklist now/);
  assert.equal(app.keyboard, fields(menu)[0]);
  menu.$on_key_down({ key: "escape" }, cx);
  rail.block.recent.closedAt = 0;
  addNote("c.md", "Later", now + 1000);
  assert.equal(recentTitles(await openRecent(rail))[1], "Later");
});

test("the list searches titles and text, and the keys pick a note", async () => {
  addNote("a.md", "# Alpha\nshared word", 3e12 / 2);
  const beta = addNote("b.md", "# Beta\nshared Thing", 2e12 / 2);
  addNote("c.md", "# Gamma\n", 1e12 / 2);
  const rail = block("rail");
  let menu = await openRecent(rail);
  const [input] = fields(menu);
  input.type("SHARED  ", cx);
  menu = find(rail.render(cx), "recent-notes");
  assert.deepEqual(recentTitles(menu), ["Alpha", "Beta"]);
  menu.$on_key_down({ key: "up" }, cx);
  assert.equal(find(rail.render(cx), "recent-list").kids[1].$aria_selected, true);
  input.type("nothing", cx);
  assert.match(text(find(rail.render(cx), "recent-notes")), /Nothing here has “nothing”\./);
  input.emit("submit", cx);
  assert.ok(find(rail.render(cx), "recent-notes"));
  input.type("thing shared", cx);
  input.emit("submit", cx);
  assert.equal(find(rail.render(cx), "recent-notes"), undefined);
  assert.equal(input.released, true);
  await openedNote();
  assert.deepEqual(app.runs, [["tab.new", { mod: "workbench-editor", props: { path: beta }, name: "Beta", space: "s1" }]]);
});

test("the list shows the tab of a note that is already open and skips links", async () => {
  const path = addNote("a.md", "# Alpha");
  symlinkSync(path, join(app.home, "herdr-app", "notes", "alias.md"));
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `a.md · ${path}` }];
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  find(menu, "recent-list").kids[1].$on_click({}, cx);
  await settle();
  assert.deepEqual(app.runs, [["tab.select", { id: "t9" }], ["pane.focus", { pane: "e1" }]]);
});

test("a notes folder that cannot be read says so, and can be read again", async () => {
  const { exec } = app, rail = block("rail");
  app.exec = async () => { throw Error("find failed"); };
  const failed = await openRecent(rail);
  assert.deepEqual([recentTitles(failed), all(failed).find((el) => el.$role === "alert").$accessibility_label], [["New note"], "Cannot read the notes. find failed."]);
  app.exec = exec;
  addNote("a.md", "# Alpha");
  click(failed, "try-again");
  assert.match(text(find(rail.render(cx), "recent-notes")), /Loading notes…/);
  await settle();
  assert.deepEqual(recentTitles(find(rail.render(cx), "recent-notes")), ["New note", "Alpha"]);
});

test("a search keeps the height of the list, so its field does not move", async () => {
  for (const name of ["a", "b", "c"]) addNote(`${name}.md`, `# ${name}`);
  const rail = block("rail"), menu = await openRecent(rail);
  menu.$on_size_change({ width: 340, height: 170 }, cx);
  fields(menu)[0].type("a", cx);
  const found = find(rail.render(cx), "recent-notes");
  found.$on_size_change({ width: 340, height: 60 }, cx);
  assert.equal(find(rail.render(cx), "recent-notes").$min_h, 170);
  app.viewport.height = 200;
  const low = find(rail.render(cx), "recent-notes");
  assert.deepEqual([low.$max_h, low.$min_h], [144, 144], "a low window has the last word");
});

test("a link cannot turn another folder into private notes", async () => {
  const real = join(app.home, "synced");
  mkdirSync(real);
  symlinkSync(real, join(app.home, "herdr-app", "notes"));
  const rail = block("rail");
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${real}/a.md` };
  assert.deepEqual(active(rail), []);
  assert.match(text(await openRecent(rail)), /symbolic link/);
  assert.deepEqual(app.runs, []);
});

test("a note goes to the Trash after a question, from the chosen row or the one under the pointer", async () => {
  const alpha = addNote("a.md", "# Alpha", 3e12 / 2), beta = addNote("b.md", "# Beta", 1e12 / 2), lost = join(app.home, "herdr-app", "notes", "lost.md");
  app.shared["workbench-editor.dirty"] = { [`lost.md · ${lost}`]: true };
  const { exec } = app, trashed = [], asked = [];
  app.openOverlay = (spec) => { asked.push(spec); return "o"; };
  app.exec = async (command, args, options) => command === "/usr/bin/trash" ? (trashed.push(args), { code: app.full ? 1 : 0, stdout: "", stderr: "no room" }) : exec(command, args, options);
  const rail = block("rail");
  await openRecent(rail);
  const draw = () => find(rail.render(cx), "recent-notes"), shown = () => [alpha, beta, lost].filter((path) => find(draw(), `trash-${path}`));
  assert.deepEqual(shown(), [], "New note is chosen");
  find(draw(), `note-${beta}`).$on_hover(true, cx);
  assert.deepEqual(shown(), [beta]);
  find(draw(), `note-${alpha}`).$on_hover(true, cx);
  find(draw(), `note-${beta}`).$on_hover(false, cx); // Herdr can say this after the next row
  assert.deepEqual(shown(), [alpha]);
  find(draw(), `note-${alpha}`).$on_hover(false, cx);
  draw().$on_key_down({ key: "down" }, cx);
  assert.deepEqual([text(draw()).includes("lost.md (not saved)"), shown()], [true, []], "a note without a file has only its draft");
  draw().$on_key_down({ key: "down" }, cx);
  assert.deepEqual(shown(), [alpha]);
  let stopped = 0;
  find(draw(), `trash-${alpha}`).$on_click({}, { ...cx, stop_propagation() { stopped++; } });
  assert.deepEqual([stopped, draw(), trashed, app.runs], [1, undefined, [], []], "the row does not open the note, and nothing goes before the answer");
  const { mod, props } = asked[0];
  assert.deepEqual([mod, props.title, props.verb, props.lines, props.destructive], ["workbench-confirm", "Move “Alpha” to the Trash?", "Move to Trash", [], false]);
  // Each window has a rail, and each one gets the command.
  const answer = async (command) => { trashNote(command.slice(command.indexOf(":") + 1), cx); app.send(command.replace("workbench-notes.", "")); await Promise.resolve(); await until(() => trashed.length || app.notices.length); };
  // The next character in its open tab would make the note again.
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `a.md · ${alpha}` }, { pane: "e2", mod: "workbench-editor", tab: "t9", name: `b.md · ${beta}` }];
  await answer(props.command.name);
  await until(() => app.runs.length);
  assert.deepEqual([trashed, app.runs, app.notices], [[[alpha]], [["pane.close", { pane: "e1" }]], []]);
  // Unsaved edits are named, and their tab stays with the last copy.
  app.shared["workbench-editor.dirty"] = { [`b.md · ${beta}`]: true };
  app.runs = [];
  trashed.length = 0;
  rail.block.recent.closedAt = 0;
  await openRecent(rail);
  find(draw(), `note-${beta}`).$on_hover(true, cx);
  click(draw(), `trash-${beta}`);
  assert.deepEqual([asked[1].props.lines, asked[1].props.destructive], [["It has unsaved edits"], true], "only the edits cannot come back");
  await answer(asked[1].props.command.name);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([trashed, app.runs], [[[beta]], []]);
  trashed.length = 0;
  app.full = true;
  await answer(asked[1].props.command.name);
  await until(() => app.notices.length);
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Cannot move this note to the Trash", "no room"]);
  // Only a note of the folder can go.
  for (const path of [join(app.home, "other.md"), join(app.home, "herdr-app", "notes", "..", "x.md")]) {
    app.notices = [];
    trashed.length = 0;
    app.send(`trash-note:${path}`);
    await until(() => app.notices.length);
    assert.deepEqual(trashed, []);
  }
  app.full = false;
});
