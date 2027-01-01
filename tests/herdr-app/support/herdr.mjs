// A fake Herdr for the tests of the mods. Call `fakeHerdr` first, then import the mod.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

// All that the mods import from Herdr. A new import needs its name here.
const HERDR = "agents appHome checking closeOverlay exec focused hc home keys knownAgents layout layoutOptions machines nextCommand notify openOverlay panes pickFiles pickFolder placement props readTextFile run setAgentOrder setShared settings shared spaces terminals theme updates watchFolder window writeTextFile".split(" ");
const VIEWS = "Background Button Checkbox Editor EditorState HoverCard Input InputState PathBuilder Popup Radio RadioGroup ScrollHandle Scrollbar Tab Tabs TextView Textarea TextareaState View VirtualListScrollHandle div h_flex image svg v_flex v_virtual_list".split(" ");

const ASKS = ["exec", "hc", "knownAgents", "readTextFile", "writeTextFile"]; // those that a mod waits for

/** The copy of a mod that runs now, or none for the bar of Spaces. */
const copies = new AsyncLocalStorage();
/**
 * One open copy of a mod. As in Herdr, it owns what it waits for, also in a task with `owner: null`: once it closed, no answer
 * comes, its `cx` throws and its tasks have ended.
 */
export class Copy {
  closed = false;
  #end = Promise.withResolvers();
  /** Runs a part of the mod as this copy. */
  run(part) { return copies.run(this, part); }
  /** Herdr ends it after the handler that closed it. */
  close() { queueMicrotask(() => { this.closed = true; this.#end.resolve(); }); }
  /** The `cx` of this copy. */
  context(cx) {
    const own = new Proxy(cx, { get: (_, name) => {
      if (this.closed) throw Error("this cx belongs to a copy that closed");
      return name === "spawn" ? (fn) => cx.spawn(async () => Promise.race([this.#end.promise, fn(own)])) : cx[name];
    } });
    return own;
  }
}
const answered = async (answer) => {
  const copy = copies.getStore();
  try { return await answer; } finally { if (copy.closed) await new Promise(() => {}); }
};
/** The bar of Spaces starts the work that goes on when its dialog closes, see shared/window/outlive.js. */
const startWaiting = () => queueMicrotask(() => copies.exit(() => { for (const start of globalThis[Symbol.for("workbench.outlive.v1")]) start(); }));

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
        on[value] = handler(first ? (...args) => { first(...args); fn(...args); } : fn);
      }
      else {
        node[`$${key}`] = key.startsWith("on_") ? handler(value) : value ?? true;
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
/** What the user sees, as a text. A handler only is there or not, and a native state paints itself. */
const pictureOf = (tree) => JSON.stringify(tree, (key, value) => {
  if (/^\$(state$|track_)/.test(key)) return "native";
  return typeof value !== "function" ? value : /^\$(?!on_)/.test(key) ? value(element()) : "ƒ";
});
// The live data of Herdr. What a mod read of it, in a draw or in a task, draws the mod again when it changes.
const LIVE = ["agents", "focused", "keys", "layout", "layoutOptions", "machines", "panes", "placement", "settings", "shared", "spaces", "terminals", "theme", "window"];
/** What each view read. @type {WeakMap<object, Map<string, () => unknown>>} */
const reads = new WeakMap();
const readsOf = (view) => reads.get(view) ?? reads.set(view, new Map()).get(view);
const heard = new WeakSet(), drawn = new WeakMap(), looks = new Map(), looksAt = (name) => looks.get(name) ?? 0;
/** How often something asked for a draw of each view: `setShared`, and a test that calls `cx.notify()` itself. */
let everyone = 0;
/** Lets a `cx` tell which view asks for a draw. The one of `init` and of `render` does so by itself. */
export function hear(cx) {
  if (!cx || heard.has(cx)) return cx;
  const { notify } = cx;
  cx.notify = (...args) => {
    const last = drawn.get(views.getStore());
    if (last) last.asked = true;
    else everyone++;
    notify?.apply(cx, args);
  };
  if (cx.timer) {
    // A timer runs for the view that started it. A test can replace the timers later.
    let own;
    const set = (timer) => { own = Object.fromEntries(Object.entries(timer).map(([name, start]) => [name, (ms, fn) => start(ms, AsyncLocalStorage.bind(fn))])); };
    set(cx.timer);
    Object.defineProperty(cx, "timer", { enumerable: true, configurable: true, get: () => own, set });
  }
  heard.add(cx);
  return cx;
}
/** Whether Herdr would draw the view now: after `cx.notify()`, `setShared` or a change of its live data, and not after a move of the keyboard or a new size of the window. */
export function drawsNow(view) {
  const last = drawn.get(view);
  return !last || last.asked || last.everyone !== everyone || last.live.some(([read, value]) => JSON.stringify(read()) !== value);
}
/** Counts how often the mods call a function of Herdr, such as "layout", from now on. */
export function counted(name) {
  const before = looksAt(name);
  return () => looksAt(name) - before;
}
/** Wait until the view asks for a draw. */
export const untilDraw = (view) => until(() => drawsNow(view), "nothing asks for a draw");
/** The view whose code runs now, also in its tasks. What it makes, such as an element or a text field, belongs to it. */
const views = new AsyncLocalStorage();
/** A handler of that view. The fake draws the view after it, so a handler that changed the picture and did not ask for a draw fails there. */
export function handler(fn) {
  const view = views.getStore();
  return !view ? fn : (...args) => {
    const inside = views.getStore(), result = views.run(view, () => fn(...args));
    if (!inside) drawn.get(view)?.again();
    return result;
  };
}
/** Draws the view `of` a mod with `render`, and fails if the picture changed while nothing asked Herdr for a draw. */
export function draw(of, cx, render, app) {
  hear(cx);
  const last = drawn.get(of), due = drawsNow(of), now = { ...last, everyone, asked: false, again: () => draw(of, cx, render, app) };
  readsOf(of).set("the rows in view", () => app.screen);
  drawn.set(of, now); // a timer of a test can ask for the next draw during this one
  drawing = true;
  let tree;
  try { tree = views.run(of, render); } finally { drawing = false; }
  Object.assign(now, { picture: pictureOf(tree), live: [...readsOf(of).values()].map((read) => [read, JSON.stringify(read())]) });
  if (!due && last.picture !== now.picture) {
    const at = [...now.picture].findIndex((letter, i) => letter !== last.picture[i]), [was, is] = [last, now].map(({ picture }) => picture.slice(Math.max(0, at - 120), at + 120));
    throw Error(`The picture changed, and nothing asked Herdr for a draw with cx.notify().\n  from …${was}…\n  to   …${is}…`);
  }
  return tree;
}
const viewOf = (app) => class {
  constructor() {
    const { init, render, command } = this;
    this.init = (props, cx) => views.run(this, () => init?.call(this, props, hear(cx)));
    this.render = (cx) => draw(this, cx, () => render.call(this, cx), app);
    if (command) this.command = views.run(this, () => handler(command.bind(this)));
  }
};

/** What `cx.focus_handle` gives. `app.keyboard` has the keyboard. */
export const focusHandle = (app) => ({ focus() { takeKeyboard(); app.keyboard = this; }, is_focused() { return app.keyboard === this; }, release() {} });

/** The state of a text field. `type`, `emit`, `focus` and `blur` are what the user does. */
export function inputState({ value: first = "", ...options } = {}, app = {}) {
  let text = first, range = { start: text.length, end: text.length };
  const on = {}, quiet = hear({});
  return native({
    options, value: () => text, on(event, fn) { on[event] = handler(fn); }, set_auto_grow() {}, release() { this.released = true; },
    set_value(value) { text = value; range = { start: text.length, end: text.length }; },
    selected_range: () => range, set_selected_range(to) { range = to; },
    type(value, cx, at = value.length) { text = value; range = { start: at, end: at }; on.change?.({}, cx); },
    emit(event, cx, detail = {}) { on[event]?.(detail, cx); },
    // An event comes only when the keyboard moves.
    focus() { takeKeyboard(); if (app.keyboard !== this) { app.keyboard = this; on.focus?.({}, quiet); } },
    blur() { if (app.keyboard === this) { app.keyboard = null; on.blur?.({}, quiet); } },
  });
}

/** Each color is its own name, so a change of a color is a change of the picture. */
const COLORS = new Proxy({}, { get: (_, name) => name });

/** What Herdr gives when a test does not say more. The fields of `app` are what the test sets and reads. */
function standard(app) {
  const button = { new: element }, field = { new: (state) => element("input").state(state) }, state = { new: (options) => inputState(options, app) };
  const scroll = { new: () => native({
    scroll_to_item(at) { app.revealed = this.at = at; }, release() { this.released = true; },
    offset: () => ({ x: 0, y: app.scrolled ?? 0 }), viewport_size: () => app.view ?? { width: 400, height: 90 },
  }) };
  return {
    View: viewOf(app), div: () => element(), svg: (path) => element(path), image: (path) => element().image(path),
    Button: button, Checkbox: button, HoverCard: button, Radio: button, RadioGroup: button, Tab: button, Tabs: button,
    Popup: { new: (id, trigger) => element(id).child(trigger) }, Scrollbar: { vertical: () => element() },
    Input: field, Editor: field, Textarea: field, InputState: state, EditorState: state, TextareaState: state, ScrollHandle: scroll, VirtualListScrollHandle: scroll,
    // As in Herdr, a row of a virtual list cannot have a handler. `app.screen` has the rows in view of a list.
    v_virtual_list: (id, count, height, key, render) => {
      const { start, end } = app.screen?.[id] ?? { start: 0, end: count }, rows = render({ start, end }), keys = Array.from({ length: count }, (_, i) => key(i));
      if (new Set(keys).size !== count || rows.length !== end - start || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
      return element(id).height(height).keys(keys).children(rows);
    },
    agents: () => app.agents ?? [], machines: () => app.machines ?? [{ name: null, layout: "ready" }], panes: () => (app.panes ?? []).map((pane) => ({ ...pane })), // new objects each time, as Herdr gives them
    spaces: () => app.spaces ?? [], terminals: () => app.terminals ?? [],
    focused: () => app.focused ?? null, layout: () => app.layout ?? null, layoutOptions: () => ({}), keys: () => [], props: () => app.props ?? {}, placement: () => app.placement ?? null,
    settings: () => ({ zoom: app.zoom ?? 1, dark: app.dark ?? true }), theme: () => COLORS, window: () => ({ active: app.active ?? true, visible: app.visible ?? true, platform: app.platform ?? "macos" }),
    home: () => app.home ?? "/home/me", appHome: () => "/root dir/herdr-app", checking: () => app.checking ?? false,
    shared: (key) => app.shared?.[key], setShared: (key, value) => { (app.shared ??= {})[key] = value; },
    run: (...args) => { (app.runs ??= []).push(args); }, notify: (note) => { (app.notices ??= []).push(note); },
    openOverlay: (spec) => { (app.overlays ??= []).push(spec); }, closeOverlay: (id) => { (app.closed ??= []).push(id); copies.getStore()?.close(); },
    // `app.send(name)` sends the next command to the mod, and `app.change(paths)` says that files changed.
    nextCommand: () => new Promise((resolve) => { app.send = resolve; }),
    watchFolder: () => Object.assign(new Promise((resolve) => { app.change = resolve; }), { cancel() {} }),
    exec: (...args) => app.exec(...args), hc: (...args) => app.hc(...args), readTextFile: (...args) => app.read(...args), writeTextFile: (...args) => app.write(...args),
    exists: existsSync, readdir: readdirSync, // of fs/promises. A test need not wait for a slow disk.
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

/** What `gh` says without a login. */
export const SIGNED_OUT = "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n";

/** What `exec` gives for /usr/bin/trash when macOS says `why` it refuses. */
export const trashRefuses = (why) => ({ code: 5, stdout: "", stderr: `2027-01-01 01:43:39.977 trash[246:367] # Error attempting to move /a to the trash folder, Error Domain=NSCocoaErrorDomain Code=513 "${why}" UserInfo={NSURL=file:///a, NSUnderlyingError=0x6 {Error Domain=NSOSStatusErrorDomain Code=-5000 "afpAccessDenied"}}\n` });

/** Take the place of Herdr for the mods that the test imports from now on. `own` replaces parts of the standard ones,
 * and a test can also change a function of the result later. */
export function fakeHerdr(app = {}, own = {}) {
  const herdr = globalThis.fakeHerdr = { ...standard(app), ...own };
  herdr.call = (name, args) => {
    if (name === "run" && args[0] === "workbench-spaces.outlive") return startWaiting();
    if (name === "setShared") everyone++;
    if (name === "closeOverlay") drawn.delete(views.getStore()); // Herdr does not draw a closed view
    const view = views.getStore();
    if (view && LIVE.includes(name)) readsOf(view).set(`${name} ${args}`, () => herdr[name](...args));
    looks.set(name, looksAt(name) + 1);
    return herdr[name](...args);
  };
  herdr.ask = (name, args) => copies.getStore() ? answered(herdr[name](...args)) : herdr[name](...args);
  for (const name of ["h_flex", "v_flex"]) herdr[name] ??= herdr.div;
  globalThis.window ??= { viewport_size: () => app.viewport ?? { width: 1440, height: 900 } };
  const url = `data:text/javascript,${encodeURIComponent(`
    const herdr = globalThis.fakeHerdr;
    export const { ${VIEWS} } = herdr;
    ${HERDR.map((name) => `export const ${name} = (...args) => ${ASKS.includes(name) ? "herdr.ask" : "herdr.call"}("${name}", args);`).join("\n")}
  `)}`;
  const files = `data:text/javascript,${encodeURIComponent("export const exists = async (...args) => globalThis.fakeHerdr.exists(...args), readdir = async (...args) => globalThis.fakeHerdr.readdir(...args);")}`;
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
