// The palette command "Use VS Code keys". Any edit of keys.json makes the
// whole file the user's, and Herdr then adds no new default to it. So this
// asks first, and takes only keys that are free or still as Herdr ships them.
// The tab bar answers most of them, so they hold only while the layout of
// Workbench shows. In another layout Herdr's own keys work as before.
import { appHome, notify, openOverlay, readTextFile, window, writeTextFile } from "herdr";

/** @typedef {Record<string, unknown>} Section */
/** `text` is the new file. `kept` are the keys that already do something else. @typedef {{ text: string, added: string[], kept: string[] }} Plan */

// Each key, its action, and the action of a new keys.json.
/** @type {[string, string, string?][]} */
export const KEYS = [
  ["cmd-p", "workbench-tabs.find", "mod.open:picker"],
  ["cmd-shift-f", "workbench-tabs.find-text"],
  ["cmd-w", "workbench-tabs.close", "tab.close"],
  ["cmd-shift-w", "workbench-tabs.close-pane", "pane.close"],
  ["cmd-alt-t", "workbench-tabs.close-others"],
  ["cmd-k u", "workbench-tabs.close-files"],
  ["cmd-k w", "workbench-tabs.close-all"],
  ["cmd-shift-t", "workbench-tabs.reopen-closed"],
  ["cmd-k enter", "workbench-tabs.keep-open"],
  ["cmd-k shift-enter", "workbench-tabs.pin"],
  ["ctrl-tab", "workbench-tabs.recent-next", "tab.next"],
  ["ctrl-shift-tab", "workbench-tabs.recent-previous", "tab.prev"],
  // In VS Code these are Ctrl+- and Ctrl+Shift+-, which undo in a shell and in agents.
  ["cmd-k left", "workbench-tabs.back"],
  ["cmd-k right", "workbench-tabs.forward"],
  ["cmd-k cmd-shift-left", "workbench-tabs.move-left"],
  ["cmd-k cmd-shift-right", "workbench-tabs.move-right"],
  ["cmd-\\", "pane.split:right"],
  ["cmd-k z", "workbench-tabs.focus-mode"],
  ["cmd-alt-s", "workbench-tabs.save-all"],
  ["cmd-shift-e", "workbench-notes.files"],
  ["ctrl-shift-g", "workbench-notes.changes"],
];

const SECTION = "layout:workbench";
const MODIFIERS = ["ctrl", "alt", "shift", "cmd", "super", "win", "fn", "secondary"];

/** One spelling for each key: the user can write shift-cmd-f. @param {string} keys */
const plain = (keys) => keys.trim().split(/\s+/).map((stroke) => {
  const held = [];
  if (/(?:^|-)[A-Z]$/.test(stroke)) stroke = `shift-${stroke}`; // cmd-T is cmd-shift-t
  stroke = stroke.toLowerCase();
  for (let found; (found = MODIFIERS.find((m) => stroke.startsWith(`${m}-`) && stroke.length > m.length + 1)); stroke = stroke.slice(found.length + 1)) held.push(found);
  return [...[...new Set(held.map((m) => ["super", "win", "secondary"].includes(m) ? "cmd" : m))].sort(), stroke].join("-");
}).join(" ");

/** @param {unknown} action */
const words = (action) => typeof action === "string" ? action : /** @type {{ command?: string } | null} */ (action)?.command ?? "another action";

/** What the keys change in this text of keys.json. @param {string} text @returns {Plan} */
export function planKeys(text) {
  const file = JSON.parse(text);
  if (!file || typeof file !== "object" || Array.isArray(file) || [file.global, file.terminal, file[SECTION]].some((s) => s && typeof s !== "object")) throw Error("keys.json has an unknown form.");
  const next = /** @type {Section} */ ({ ...file[SECTION] });
  // The section of the layout wins over the global one, and the one of the terminal over both.
  const own = new Map([file.global ?? {}, next, file.terminal ?? {}].flatMap((section, i) => Object.entries(section).map(([keys, action]) => [plain(keys), { keys, action, shared: !i }])));
  /** @type {string[]} */
  const added = [], kept = [];
  for (const [keys, action, shipped] of KEYS) {
    // A key that acts at once hides each two-step key that starts with it.
    const first = keys.includes(" ") ? own.get(keys.split(" ")[0]) : undefined, same = own.get(plain(keys));
    if (!first && same?.action === action) continue;
    const longer = [...own].filter(([other]) => other.startsWith(`${plain(keys)} `)).map(([, used]) => used);
    const used = first ? [first] : longer.length || !same || (same.shared && same.action === shipped) ? longer : [same];
    if (!used.length) {
      next[keys] = action;
      added.push(keys);
    }
    for (const line of used.map((one) => `${one.keys}: ${words(one.action)}`)) if (!kept.includes(line)) kept.push(line);
  }
  return { text: `${JSON.stringify({ ...file, [SECTION]: next }, null, 2)}\n`, added, kept };
}

const path = () => `${appHome()}/keys.json`;

async function read() {
  if (window()?.platform !== "macos") throw Error("These keys are for macOS.");
  const text = await readTextFile(path());
  if (text === null) throw Error("There is no keys.json yet.");
  try {
    return { text, plan: planKeys(text) };
  } catch (e) {
    throw Error(`keys.json cannot be read, so nothing changed. ${e instanceof Error ? e.message : ""}`);
  }
}

/** The name of a copy that does not exist yet. */
async function freeCopy() {
  for (let i = 1; ; i++) {
    const name = `keys.json.before-vscode${i > 1 ? `-${i}` : ""}`;
    if (await readTextFile(`${appHome()}/${name}`) === null) return name;
  }
}

const LINES = 6;

/** Asks. The answer runs `useKeys`. */
export async function askKeys() {
  const { plan: { added, kept } } = await read(), copy = await freeCopy();
  if (!added.length) return void notify({ title: "The VS Code keys are on", body: kept.length ? `Yours stay: ${kept.join(", ")}` : undefined });
  const lines = [...kept.slice(0, LINES).map((line) => `Stays yours: ${line}`), ...(kept.length > LINES ? [`and ${kept.length - LINES} more`] : [])];
  openOverlay({
    mod: "workbench-confirm", kind: "dialog", width: 460, height: 230 + 24 * lines.length,
    props: {
      title: `Set ${added.length} VS Code key${added.length === 1 ? "" : "s"}?`, lines, verb: "Set keys", destructive: false,
      detail: `Such as ⌘P for Go to file, ⇧⌘F for text in files and ⇧⌘T to reopen a tab. They work in the layout of Workbench. This edits keys.json. From then on the file is yours: a new Herdr version does not add its new default keys to it. The file as it is now stays in ${copy}.`,
      command: { name: "workbench-tabs.use-keys-now" },
    },
  });
}

export async function useKeys() {
  const { text, plan } = await read();
  if (!plan.added.length) return;
  await writeTextFile(`${appHome()}/${await freeCopy()}`, text, null);
  await writeTextFile(path(), plan.text, text);
  notify({ level: "success", title: `${plan.added.length} VS Code keys are on`, body: "The menus and Help show them." });
}
