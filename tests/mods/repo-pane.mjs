#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Draw the header of a pane through a fake Herdr.
const app = globalThis.paneApp = { log: [] };
const host = `
  const app = globalThis.paneApp;
  export class View {}
  // An element is an array of its children that remembers the argument of each other call.
  export const div = () => {
    const row = [], self = new Proxy(row, {
      get: (_, key) => key in row || typeof key === "symbol" || key[0] === "$" ? row[key] : (arg, fn) => {
        if (key === "child") row.push(arg);
        else if (key === "when") { if (arg) fn(self); }
        else row["$" + key] = arg;
        return self;
      },
    });
    return self;
  };
  const picture = (kind) => (path) => { const el = div(); el[kind](path); return el; };
  export const svg = picture("svg"), image = picture("image"), h_flex = div;
  export const panes = () => [app.pane], props = () => ({ pane: "p" }), settings = () => ({ dark: true }), home = () => "/home/me";
  export const theme = () => ({ foreground: "#f", muted: "#m", dim: "#d", background: "#0" });
  export const run = (...args) => { app.log.push(args); }, openOverlay = (spec) => { app.log.push(["overlay", spec]); }, terminals = () => [];
  export const exec = () => {}; export const layout = exec, keys = exec, window = exec, notify = exec, setShared = exec, shared = exec, nextCommand = exec, pickFiles = exec, spaces = exec;
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Pane } = await import("../../herdr-app/mods/repo-pane/main.js");
const { fileKey } = await import("../../herdr-app/shared/open.js");
const { fileIcon } = await import("../../herdr-app/shared/icons.js");

const all = (el) => [el, ...el.filter(Array.isArray).flatMap(all)];
function header(pane) {
  app.pane = { pane: "p", tab: "a", focused: true, ...pane };
  const view = new Pane();
  view.init();
  const row = view.render();
  return { texts: row.flat(Infinity).filter((v) => typeof v === "string"), icon: all(row).map((el) => el.$svg ?? el.$image).find(Boolean) };
}
const file = (path, on) => header({ mod: "workbench-editor", name: fileKey(path, on), title: "workbench-editor" });

assert.deepEqual(file("/home/me/src/AGENTS.md"), { texts: ["AGENTS.md", "~/src"], icon: fileIcon("AGENTS.md", true).path });
assert.deepEqual(file("/home/me/x.py").texts, ["x.py", "~"]);
assert.deepEqual(file("/etc/hosts").texts, ["hosts", "/etc"]);
assert.deepEqual(file("/hosts").texts, ["hosts", "/"]);
assert.deepEqual(file("/srv/x.py", "vps").texts, ["x.py", "vps:/srv"], "a remote file keeps its machine");
assert.deepEqual(file("/x.py", "vps").texts, ["x.py", "vps:/"]);

// Other panes stay as shipped.
const claude = { name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };
assert.deepEqual(header({ terminal: "t1", program: claude, cwd: "/home/me/src", branch: "main" }), { texts: ["Claude Code", "~/src · main"], icon: "icons/claude.svg" });
assert.deepEqual(header({ mod: "other", name: fileKey("/etc/hosts") }).texts, ["hosts · /etc/hosts", ""]);
assert.equal(header({ mod: "workbench-prompt-insights", name: null, title: "workbench-prompt-insights" }).texts[0], "Insights");

// The × asks before it stops an agent that works.
function close(pane) {
  app.pane = { pane: "p", tab: "a", terminal: "t1", program: claude, focused: true, ...pane };
  app.log = [];
  const view = new Pane();
  view.init();
  view.hovered = true;
  all(view.render()).find((el) => el.$id === "ph-x-p").$on_click({}, { stop_propagation() {} });
  return app.log;
}
assert.deepEqual(close({ status: "idle" }), [["pane.close", { pane: "p" }]]);
const [[kind, spec]] = close({ status: "working", title: "fix login" });
assert.deepEqual([kind, spec.mod, spec.props.lines, spec.props.command], ["overlay", "workbench-confirm", ["Claude Code, “fix login”, is working"], { name: "pane.close", args: { pane: "p" } }]);

console.log("herdr-app workbench-pane: 11 cases passed");
