#!/usr/bin/env node
// The list of the Notes button: what it shows, its search and keys, and a note on its way to the Trash.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { all, find, text, trashRefuses, until } from "../../../support/herdr.mjs";
import { active, addNote, app, block, click, cx, fields, openedNote, settle } from "../support/host.mjs";

const { trashNote } = await import("../../../../../herdr-app/mods/notes/state/trash.js");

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

test("a new note gets a name that no note, open tab or earlier click has", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 26, 9) });
  const first = addNote("2026-12-26-090000.md", "# Alpha"), rail = block("rail"), numbered = (number) => first.replace(".md", `-${number}.md`);
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `2026-12-26-090000-2.md · ${numbered(2)}` }];
  for (const number of [3, 4]) {
    Object.assign(app, { runs: [], shared: { ...app.shared, "workbench-editor.opening": null } }); // the tab before it is there
    fields(await openRecent(rail))[0].emit("submit", cx);
    await openedNote();
    assert.equal(app.runs[0][1].props.path, numbered(number));
    rail.block.recent.closedAt = 0;
  }
});

test("no new note opens if the folder cannot say which names it has", async () => {
  const rail = block("rail");
  writeFileSync(join(app.home, "herdr-app", "notes"), "");
  fields(await openRecent(rail))[0].emit("submit", cx);
  await settle();
  assert.deepEqual([app.notices.map(({ title }) => title), app.runs], [["Cannot open a new note"], []]);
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
  const file = addNote("a.markdown", "# Release checklist\n", now);
  addNote("z.md", "# Same time", now);
  addNote("empty.MD", "", now - 400 * 86400_000);
  addNote("other.txt", "no note");
  addNote(".hidden.md", "no note");
  mkdirSync(join(app.home, "herdr-app", "notes", "folder.md"));
  menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Same time", "Release checklist", "Backtest questions", "empty.MD"]);
  assert.match(text(menu), /Release checklist now/);
  assert.equal(find(menu, `note-${file}`).$tooltip, "Release checklist\na.markdown");
  assert.equal(app.keyboard, fields(menu)[0]);
  menu.$on_key_down({ key: "escape" }, cx);
  rail.block.recent.closedAt = 0;
  addNote("c.md", "Later", now + 1000);
  assert.equal(recentTitles(await openRecent(rail))[1], "Later");
  click(rail.render(cx), "notes");
  assert.deepEqual([find(rail.render(cx), "recent-notes"), app.keyboard], [undefined, null], "the button closes it too");
});

test("what comes after the list closed does nothing", async () => {
  const path = addNote("a.md", "# Alpha"), rail = block("rail");
  await openRecent(rail);
  const list = () => find(rail.render(cx), "recent-notes");
  list().$on_key_down({ key: "down" }, cx);
  const old = list(), row = find(old, `note-${path}`), trash = find(old, `trash-${path}`);
  old.$on_key_down({ key: "escape" }, cx);
  old.$on_key_down({ key: "escape" }, cx);
  old.$on_mouse_down_out({}, cx);
  old.$on_size_change({ width: 340, height: 60 }, cx);
  row.$on_hover(false, cx);
  for (const button of [row, trash]) button.$on_click({}, cx);
  fields(old)[0].type("x", cx);
  await settle();
  assert.deepEqual([app.runs, app.notices], [[], []]);
});

test("a search can start before the notes are there, and the list can close while it reads", async () => {
  for (let i = 0; i < 101; i++) addNote(`n${i}.md`, `# Note ${i}`, Date.now() - i * 60_000);
  const rail = block("rail"), list = () => find(rail.render(cx), "recent-notes"), button = () => {
    rail.block.recent.closedAt = 0;
    click(rail.render(cx), "notes");
  };
  button();
  fields(list())[0].type("note 100", cx);
  await settle();
  assert.deepEqual(recentTitles(list()), ["Note 100"]);
  button();
  button();
  button(); // before it has a note
  await settle();
  button();
  await settle();
  fields(list())[0].type("note 100", cx);
  button(); // before it has the others
  await settle();
  assert.deepEqual([list(), app.notices], [undefined, []]);
});

test("the list searches titles and text, and the keys pick a note", async () => {
  addNote("a.md", "# Alpha\nshared word", 3e12 / 2);
  const beta = addNote("b.md", "# Beta\nshared Thing", 2e12 / 2);
  addNote("c.md", "# Gamma\n", 1e12 / 2);
  const rail = block("rail"), list = () => find(rail.render(cx), "recent-notes"), chosen = () => find(list(), "recent-list").kids.findIndex((row) => row.$aria_selected);
  /** Whether the list used the key. */
  const press = (key) => {
    let stopped = false;
    list().$on_key_down({ key }, { ...cx, stop_propagation() { stopped = true; } });
    return stopped;
  };
  const [input] = fields(await openRecent(rail));
  input.type("SHARED  ", cx);
  assert.deepEqual(recentTitles(list()), ["Alpha", "Beta"]);
  assert.deepEqual([press("up"), chosen(), app.revealed], [true, 1, 1]);
  assert.deepEqual([press("left"), press("s"), chosen()], [false, false, 1], "the field has the other keys");
  input.type("nothing", cx);
  assert.match(text(list()), /Nothing here has “nothing”\./);
  assert.deepEqual([press("down"), app.revealed], [false, 0]);
  input.emit("submit", cx);
  assert.ok(list());
  assert.deepEqual([press("escape"), input.value(), recentTitles(list()).length], [true, "", 4], "Escape takes the words first");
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
  app.keyboard = null; // the press takes it from the field
  find(menu, "recent-list").kids[1].$on_click({}, cx);
  assert.equal(find(rail.render(cx), "recent-notes"), undefined);
  await settle();
  assert.deepEqual(app.runs, [["tab.select", { id: "t9" }], ["pane.focus", { pane: "e1" }]]);
});

test("a long list shows its first notes before it reads the others, which a search reads too", async () => {
  const now = Date.now(), { read } = app, word = "haystack";
  for (let i = 0; i < 250; i++) addNote(`n${i}.md`, `# Note ${i}${i === 249 ? `\n${word}` : ""}`, now - i * 60_000);
  let reads = 0, active = 0, most = 0;
  app.read = async (path) => {
    reads++;
    most = Math.max(most, ++active);
    await new Promise(setImmediate);
    active--;
    return read(path);
  };
  const rail = block("rail"), menu = await openRecent(rail), list = () => find(rail.render(cx), "recent-notes");
  assert.deepEqual([reads, recentTitles(menu).length, recentTitles(menu)[100]], [100, 101, "Note 99"], "New note takes no place of a note");
  assert.match(text(menu), /150 more\. Search to find them\./);
  for (const words of [word.slice(1), word]) fields(menu)[0].type(words, cx);
  assert.match(text(list()), /Searching the other notes…/, "it does not say yet that nothing has the word");
  await settle();
  assert.doesNotMatch(text(list()), /Searching/);
  assert.deepEqual([recentTitles(list()), reads, most], [["Note 249"], 250, 100]);
  fields(menu)[0].type("note", cx);
  await settle();
  assert.deepEqual([recentTitles(list()).length, reads], [100, 250], "it reads each note once");
  assert.match(text(list()), /150 more\./);
});

test("a search that ended and a list that closed read no more notes", async () => {
  for (let i = 0; i < 350; i++) addNote(`n${i}.md`, `# Note ${i}`, Date.now() - i * 60_000);
  const { read } = app, rail = block("rail"), menu = await openRecent(rail), [field] = fields(menu);
  let reads = 0;
  app.read = async (path) => { reads++; await new Promise(setImmediate); return read(path); };
  for (const words of ["note", ""]) field.type(words, cx);
  await settle();
  assert.equal(reads, 100, "only those that it had asked for");
  field.type("note 349", cx);
  await settle();
  assert.deepEqual([recentTitles(find(rail.render(cx), "recent-notes")), reads], [["Note 349"], 250], "the next search reads the others");
  for (const _ of ["close it", "open it", "close it before it has the names"]) {
    rail.block.recent.closedAt = 0;
    click(rail.render(cx), "notes");
  }
  await settle();
  assert.equal(reads, 250);
});

test("a note that cannot be read says so, also in a search, which cannot tell what it has", async () => {
  const { read } = app, locked = addNote("b.md", "# Beta\nneedle", 1e12 / 2), rail = block("rail"), list = () => find(rail.render(cx), "recent-notes");
  addNote("a.md", "# Alpha\nneedle", 3e12 / 2);
  addNote("c.md", "# Gamma", 2e12 / 2);
  app.read = async (path) => { if (path === locked) throw Error("Permission denied"); return read(path); };
  const [field] = fields(await openRecent(rail));
  assert.deepEqual(recentTitles(list()), ["New note", "Alpha", "Gamma", "b.md (cannot be read)"]);
  field.type("needle", cx);
  assert.deepEqual(recentTitles(list()), ["Alpha", "b.md (cannot be read)"]);
  click(list(), `note-${locked}`);
  await openedNote();
  assert.equal(app.runs[0][1].name, "b.md", "its tab has the name of the file");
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
  cx.notify(); // the least height is the one that it has, so nothing asks for a draw
  menu.$on_size_change({ width: 340, height: 170 }, cx);
  fields(menu)[0].type("a", cx);
  const found = find(rail.render(cx), "recent-notes");
  found.$on_size_change({ width: 340, height: 60 }, cx);
  assert.equal(find(rail.render(cx), "recent-notes").$min_h, 170);
  app.viewport.height = 200;
  cx.notify();
  const low = find(rail.render(cx), "recent-notes");
  assert.deepEqual([low.$max_h, low.$min_h], [144, 144], "a low window has the last word");
});

test("a link cannot turn another folder into private notes", async () => {
  const real = join(app.home, "synced"), folder = join(app.home, "herdr-app", "notes"), rail = block("rail"), path = addNote("a.md", "# Alpha"), menu = await openRecent(rail);
  renameSync(folder, real);
  symlinkSync(real, folder);
  click(menu, `note-${path}`);
  await settle();
  assert.deepEqual(app.notices.map(({ title }) => title), ["Cannot open this note"], "also if the list is from before");
  rail.block.recent.closedAt = 0;
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${real}/a.md` };
  assert.deepEqual(active(rail), []);
  assert.match(text(await openRecent(rail)), /symbolic link/);
  assert.deepEqual(app.runs, []);
});

test("a note goes to the Trash after a question, from the chosen row or the one under the pointer", async () => {
  const alpha = addNote("a.md", "# Alpha", 3e12 / 2), beta = addNote("b.md", "# Beta", 1e12 / 2), lost = join(app.home, "herdr-app", "notes", "lost.md");
  app.shared["workbench-editor.dirty"] = { [`lost.md · ${lost}`]: true };
  app.shared["workbench-editor.global"] = { [`a.md · ${alpha}`]: "Alpha" };
  const { exec } = app, trashed = [], asked = [];
  app.openOverlay = (spec) => { asked.push(spec); return "o"; };
  app.exec = async (command, args, options) => command === "/usr/bin/trash" ? (trashed.push(args), app.full ? trashRefuses("“a.md” could not be moved.") : { code: 0, stdout: "", stderr: "" }) : exec(command, args, options);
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
  assert.deepEqual([trashed, app.runs, app.notices, app.shared["workbench-editor.global"]], [[[alpha]], [["pane.close", { pane: "e1" }]], [], {}]);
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
  await settle();
  assert.deepEqual([trashed, app.runs], [[[beta]], []]);
  trashed.length = 0;
  app.full = true;
  await answer(asked[1].props.command.name);
  await until(() => app.notices.length);
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Cannot move this note to the Trash", "“a.md” could not be moved."]);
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
