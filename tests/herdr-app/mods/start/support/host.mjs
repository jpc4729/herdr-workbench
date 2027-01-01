// The start popup in a fake Herdr, with the keys and clicks of a user, for its tests.
import { scratch } from "../../../support/scratch.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { all, Copy, fakeHerdr, find, focusHandle, realExec, text } from "../../../support/herdr.mjs";

export const root = `${scratch}/Private Workbench`;

/** The scripts of the Accounts mod in a Herdr home, and what starts one. Claude Code has a shell that waits. */
export const scriptsIn = (home) => `${home}/mods/workbench-accounts/scripts`;
export const session = (...args) => ["/usr/bin/python3", "-ISB", `${scriptsIn(`${root}/herdr-app`)}/session.py`, ...args];
export const startsClaude = (id) => ["/bin/zsh", "-dfim", `${scriptsIn(`${root}/herdr-app`)}/foreground.zsh`, "/usr/bin/python3", "start", id];
mkdirSync(scriptsIn(`${root}/herdr-app`), { recursive: true });
writeFileSync(session()[2], "");

/** What Herdr has and what the popup did. `reset` starts again. */
export const app = {};
fakeHerdr(app, {
  appHome: () => app.appHome ?? `${root}/herdr-app`, knownAgents: () => app.known(),
});
// The commands of Git and Worktrunk run for real in `app.env`, unless a test takes their place.
const runs = realExec(app);

export function reset() {
  for (const key of Object.keys(app)) delete app[key];
  Object.assign(app, { env: process.env, exec: runs, known: async () => [], runs: [], overlays: [], closed: [], notices: [], shared: {}, copied: [], read: async () => null });
}
reset();

/** The `cx` of a popup. `settle` waits until each task has ended. */
export function context() {
  const tasks = [];
  const cx = {
    async sleep() {}, notify() {}, stop_propagation() {}, timer: { after: () => ({ cancel() {} }) }, focus_handle: () => focusHandle(app),
    write_to_clipboard(copied) { app.copied.push(copied); },
    spawn(fn) {
      const task = Promise.resolve().then(() => fn(cx));
      tasks.push(task);
      return task;
    },
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  return cx;
}

export const { default: Start } = await import("../../../../../herdr-app/mods/start/main.js");

/** The popup that these props open, and what a user does with it. */
export function open(props = {}, cx = context()) {
  app.props = { overlay: "o1", ...props };
  const view = new Start(), copy = new Copy(), own = copy.context(cx);
  copy.run(() => view.init({}, own));
  const ui = {
    view, cx,
    draw: () => view.render(cx),
    get(id) {
      const el = find(ui.draw(), id);
      assert.ok(el, `${id} does not show`);
      return el;
    },
    shows: (id) => Boolean(find(ui.draw(), id)),
    text: () => text(ui.draw()),
    /** What a screen reader says of each row, in order. */
    rows: () => all(ui.draw()).filter((el) => el.$role === "list_box_option").map((el) => el.$accessibility_label),
    /** The name of the row with the highlight, if one has it. */
    row: () => all(ui.draw()).find((el) => el.$role === "list_box_option" && el.$aria_selected)?.$accessibility_label,
    click: (id) => { const el = ui.get(id); copy.run(() => el.$on_click({}, own)); },
    /** Clicks the row of the step whose name starts with `name`. */
    choose(name) {
      const row = all(ui.draw()).find((el) => el.$role === "list_box_option" && el.$accessibility_label.startsWith(name));
      assert.ok(row, `no row ${name}: ${ui.rows().join(" | ")}`);
      copy.run(() => row.$on_click ? row.$on_click({}, own) : ui.get("rs-branches").$on_item_click(row.$id, own));
    },
    /** A key goes to what has the keyboard. A field takes its own Enter, letters and Space. */
    key(keystroke, is_held = false) {
      const root = ui.draw(), key = keystroke.split("-").at(-1), field = app.keyboard?.emit;
      if (field && keystroke === "space") return;
      copy.run(() => field && keystroke === "enter" ? app.keyboard.emit("submit", own) : root.$on_key_down({ key, keystroke, is_held, modifiers: {} }, own));
    },
    /** Types over the text of the field that has the keyboard. */
    type(value) {
      ui.draw();
      copy.run(() => app.keyboard.type(value, own));
    },
    settle: () => cx.settle(),
  };
  return ui;
}

/** The names in its list, with no states. */
export const names = (ui) => ui.rows().map((row) => row.split(",")[0]);

/** A test with a popup of its own, which leaves nothing for the next one. */
export const popupTest = (name, run) => test(name, async () => {
  reset();
  await run();
});
