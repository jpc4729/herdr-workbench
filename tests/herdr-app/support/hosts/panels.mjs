// The right panels in a layout that takes each command as Herdr does, for their own tests and for those of the row of tabs.
import assert from "node:assert/strict";
import { fakeHerdr } from "../herdr.mjs";

export const app = {};
globalThis.localStorage = { getItem: (key) => app.storage[key] ?? null, setItem(key, value) { app.writes++; app.storage[key] = value; } };
fakeHerdr(app, { run: (...args) => { app.commands.push(args); } });

export const node = (id) => {
  const search = (at) => at.id === id ? at : at.children?.map(search).find(Boolean);
  const found = search(app.layout);
  assert.ok(found, `the layout has ${id}`);
  return found;
};
/** Do the commands. @returns {string[]} what they were */
export function apply() {
  return app.commands.splice(0).map(([name, args]) => {
    if (name === "layout.select") {
      const stack = node(args.stack);
      assert.ok(stack.children.some((child) => child.id === args.child), args.child);
      stack.active = args.child;
      return `select ${args.child}`;
    }
    assert.match(name, /^layout\.(show|hide)$/);
    node(args.id).hidden = name === "layout.hide";
    return `${name.slice(7)} ${args.id}`;
  });
}
export const act = (fn, id) => { fn(id); return apply(); };
/** What the user sees, from the layout alone. */
export const seen = () => node("panel").hidden ? [] : node("panel").children.filter((n) => !n.hidden).map((n) => n.children ? n.active : n.id);

export const cx = { notify() { app.redraws++; }, timer: { after(_ms, fn) { app.timers.push(fn); } } };
/** A new window, with all panels closed. */
export function reset() {
  Object.assign(app, { storage: {}, writes: 0, shared: {}, commands: [], timers: [], redraws: 0, checking: false });
  app.layout = { id: "root", children: [{ id: "main" }, { id: "panel", hidden: true, children: [
    { id: "checks", hidden: true },
    { id: "panel-body", active: "changes", children: ["changes", "sharpen", "sources"].map((id) => ({ id })) },
  ] }] };
}
