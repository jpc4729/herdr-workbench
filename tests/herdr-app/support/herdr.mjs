// A fake Herdr for the tests of the mods. Call `fakeHerdr` first, then import the mod.
import { execFile } from "node:child_process";
import { registerHooks } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

// All that the mods import from Herdr. A new import needs its name here.
const HERDR = "agents appHome checking closeOverlay exec focused hc home keys knownAgents layout layoutOptions machines nextCommand notify openOverlay panes pickFiles placement props readTextFile run setAgentOrder setShared settings shared spaces terminals theme updates watchFolder window writeTextFile".split(" ");
const VIEWS = "Background Button Editor EditorState HoverCard Input InputState PathBuilder Popup Radio RadioGroup ScrollHandle Scrollbar Switch Tab Tabs TextView Textarea TextareaState View VirtualListScrollHandle div h_flex image svg v_flex v_virtual_list".split(" ");

const placed = new WeakSet();
/** An element. `kids` has its children, and `$name` the value of its last call `.name(value)`.
 * `$name_with` has a second value, and `$on_mouse_down.left` the handler of one button. */
export function element(id) {
  const node = { $id: id, kids: [] }, add = (kid) => { node.kids.push(kid); if (kid?.kids) placed.add(kid); };
  const self = new Proxy(node, {
    get: (_, key) => key in node || /^\$|^then$|^toJSON$/.test(String(key)) ? node[key] : (value, fn) => {
      if (placed.has(self)) throw Error("GPUI takes an element when it goes into another one");
      if (key === "content") node.$content = value;
      if (["child", "content", "trigger"].includes(key)) add(value);
      else if (key === "children") value.forEach(add);
      else if (key === "when") { if (value) fn(self); }
      else if (key === "map") return value(self);
      // A handler for one mouse button or one action. All that are set run.
      else if (typeof fn === "function") {
        const on = node[`$${key}`] ??= {}, first = on[value];
        on[value] = first ? (...args) => { first(...args); fn(...args); } : fn;
      }
      else {
        node[`$${key}`] = value ?? true;
        if (fn !== undefined) node[`$${key}_with`] = fn;
      }
      return self;
    },
  });
  return self;
}
/** An element and all in it. */
export const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
export const find = (node, id) => all(node).find((one) => one.$id === id);
/** The file of an icon or image. */
export const picture = ({ $id, $image }) => $image ?? (/\.(svg|png)$/.test($id) ? $id : null);
/** Each text in an element. */
export const texts = (node) => typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts);
export const text = (node) => texts(node).filter(Boolean).join(" ");

/** Wait until `done` gives something true. */
export async function until(done, what = "It took too long", wait = () => delay(2)) {
  const end = performance.now() + 20_000;
  while (!done()) {
    if (performance.now() > end) throw Error(what);
    await wait();
  }
}

let drawing = false;
/** Nothing can take the keyboard while a view draws, also not through `cx.spawn`, which starts at once.
 * The app loses the error, so a test must not. Call this in each fake that takes the keyboard. */
export function takeKeyboard() {
  if (drawing) throw Error("FocusHandle.focus() cannot run during render or layout");
}
/** Nor can it make a native state then. */
function native(state) {
  if (drawing) throw Error("Cannot create native state during render");
  return state;
}
/** Let `render` of a mod's view keep these rules. */
export function drawsAsHerdr({ prototype }) {
  const { render } = prototype;
  prototype.render = function (cx) {
    drawing = true;
    try { return render.call(this, cx); } finally { drawing = false; }
  };
}

/** What `cx.focus_handle` gives. `app.keyboard` has the keyboard. */
export const focusHandle = (app) => ({ focus() { takeKeyboard(); app.keyboard = this; }, is_focused() { return app.keyboard === this; }, release() {} });

/** The state of a text field. `type`, `emit`, `focus` and `blur` are what the user does. */
export function inputState({ value: first = "", ...options } = {}, app = {}) {
  let text = first, range = { start: text.length, end: text.length };
  const on = {}, quiet = { notify() {} };
  return native({
    options, value: () => text, on(event, fn) { on[event] = fn; }, set_auto_grow() {}, release() { this.released = true; },
    set_value(value) { text = value; range = { start: text.length, end: text.length }; },
    selected_range: () => range, set_selected_range(to) { range = to; },
    type(value, cx, at = value.length) { text = value; range = { start: at, end: at }; on.change?.({}, cx); },
    emit(event, cx, detail = {}) { on[event]?.(detail, cx); },
    focus() { takeKeyboard(); app.keyboard = this; on.focus?.({}, quiet); }, blur() { if (app.keyboard === this) app.keyboard = null; on.blur?.({}, quiet); },
  });
}

/** What Herdr gives when a test does not say more. The fields of `app` are what the test sets and reads. */
function standard(app) {
  const button = { new: element }, field = { new: (state) => element("input").state(state) }, state = { new: (options) => inputState(options, app) };
  const scroll = { new: () => native({
    scroll_to_item(at) { app.revealed = this.at = at; }, release() { this.released = true; },
    offset: () => ({ x: 0, y: app.scrolled ?? 0 }), viewport_size: () => app.view ?? { width: 400, height: 90 },
  }) };
  return {
    View: class {}, div: () => element(), svg: (path) => element(path), image: (path) => element().image(path),
    Button: button, HoverCard: button, Radio: button, RadioGroup: button, Switch: button, Tab: button, Tabs: button,
    Popup: { new: (id, trigger) => element(id).child(trigger) }, Scrollbar: { vertical: () => element() },
    Input: field, Editor: field, Textarea: field, InputState: state, EditorState: state, TextareaState: state, ScrollHandle: scroll, VirtualListScrollHandle: scroll,
    // As in Herdr, a row of a virtual list cannot have a handler. `app.screen` has the rows in view of a list.
    v_virtual_list: (id, count, height, key, render) => {
      const { start, end } = app.screen?.[id] ?? { start: 0, end: count }, rows = render({ start, end }), keys = Array.from({ length: count }, (_, i) => key(i));
      if (new Set(keys).size !== count || rows.length !== end - start || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
      return element(id).height(height).keys(keys).children(rows);
    },
    agents: () => app.agents ?? [], machines: () => app.machines ?? [{ name: null, layout: "ready" }], panes: () => app.panes ?? [], spaces: () => app.spaces ?? [], terminals: () => app.terminals ?? [],
    focused: () => app.focused ?? null, layout: () => app.layout ?? null, layoutOptions: () => ({}), keys: () => [], props: () => app.props ?? {}, placement: () => app.placement ?? null,
    settings: () => ({ zoom: app.zoom ?? 1, dark: app.dark ?? true }), theme: () => ({}), window: () => ({ active: app.active ?? true, visible: app.visible ?? true, platform: app.platform ?? "macos" }),
    home: () => app.home ?? "/home/me", appHome: () => "/root dir/herdr-app", checking: () => app.checking ?? false,
    shared: (key) => app.shared?.[key], setShared: (key, value) => { (app.shared ??= {})[key] = value; },
    run: (...args) => { (app.runs ??= []).push(args); }, notify: (note) => { (app.notices ??= []).push(note); },
    openOverlay: (spec) => { (app.overlays ??= []).push(spec); }, closeOverlay: (id) => { (app.closed ??= []).push(id); },
    // `app.send(name)` sends the next command to the mod, and `app.change(paths)` says that files changed.
    nextCommand: () => new Promise((resolve) => { app.send = resolve; }),
    watchFolder: () => Object.assign(new Promise((resolve) => { app.change = resolve; }), { cancel() {} }),
    exec: (...args) => app.exec(...args), hc: (...args) => app.hc(...args), readTextFile: (...args) => app.read(...args), writeTextFile: (...args) => app.write(...args),
  };
}

/** `herdr.exec` that starts the program, in the environment `app.env`. One that cannot start or takes too long
 * rejects, and one that fails gives its code. */
export const realExec = (app) => (command, args = [], { cwd, timeout } = {}) => new Promise((resolve, reject) => {
  execFile(command, args, { cwd, env: app.env, timeout, encoding: "utf8", maxBuffer: 1 << 24 }, (e, stdout, stderr) => {
    if (typeof e?.code === "string" || e?.killed) reject(e);
    else resolve({ code: e ? e.code ?? -1 : 0, stdout, stderr });
  });
});

/** Take the place of Herdr for the mods that the test imports from now on. `own` replaces parts of the standard ones,
 * and a test can also change a function of the result later. */
export function fakeHerdr(app = {}, own = {}) {
  const herdr = globalThis.fakeHerdr = { ...standard(app), ...own };
  for (const name of ["h_flex", "v_flex"]) herdr[name] ??= herdr.div;
  globalThis.window ??= { viewport_size: () => app.viewport ?? { width: 1440, height: 900 } };
  const url = `data:text/javascript,${encodeURIComponent(`
    const herdr = globalThis.fakeHerdr;
    export const { ${VIEWS} } = herdr;
    ${HERDR.map((name) => `export const ${name} = (...args) => herdr.${name}(...args);`).join("\n")}
  `)}`;
  // The files of Herdr. A test need not wait for a slow disk.
  const files = `data:text/javascript,${encodeURIComponent(`
    import { existsSync, readdirSync } from "node:fs";
    export const exists = async (path) => existsSync(path), readdir = async (path, options) => readdirSync(path, options);
  `)}`;
  registerHooks({ resolve: (name, context, next) => {
    if (["gpui-kit", "gpui-base", "herdr"].includes(name)) return { url, shortCircuit: true };
    return name === "fs/promises" && context.parentURL?.includes("/herdr-app/") ? { url: files, shortCircuit: true } : next(name, context);
  } });
  return herdr;
}

/** A `localStorage` as in Herdr, which gives undefined for a key that is not there. */
export function fakeStorage(storage = new Map()) {
  globalThis.localStorage = {
    get length() { return storage.size; }, key: (i) => [...storage.keys()][i] ?? null, clear() { storage.clear(); },
    getItem: (key) => storage.get(key), setItem: (key, value) => { storage.set(key, String(value)); }, removeItem: (key) => { storage.delete(key); },
  };
  return storage;
}
