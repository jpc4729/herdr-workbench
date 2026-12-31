// The palette commands "Use VS Code keys", "Hold ⌃Space to talk" and, for only the
// keys that close, "Ask before ⌘W stops work". Any edit of keys.json makes the
// whole file the user's, and Herdr then adds no new default to it. So this
// asks first, and takes only keys that are free or still as Herdr ships them.
// The tab bar answers most of them, so they hold only while the layout of
// Workbench shows. In another layout Herdr's own keys work as before.
import { appHome, checking, keys, notify, readTextFile, setShared, shared, window, writeTextFile } from "herdr";
import { askFirst, firstLines } from "../../shared/window/ask.js";
import { formatShortcut } from "../../shared/window/shortcut.js";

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

/** What the keys change in this text of keys.json. @param {string} text @param {typeof KEYS} [wanted] @returns {Plan} */
export function planKeys(text, wanted = KEYS) {
  const file = JSON.parse(text);
  if (!file || typeof file !== "object" || Array.isArray(file) || [file.global, file.terminal, file[SECTION]].some((s) => s && typeof s !== "object")) throw Error("keys.json has an unknown form.");
  const next = /** @type {Section} */ ({ ...file[SECTION] });
  // The section of the layout wins over the global one, and the one of the terminal over both.
  const own = new Map([file.global ?? {}, next, file.terminal ?? {}].flatMap((section, i) => Object.entries(section).map(([keys, action]) => [plain(keys), { keys, action, shared: !i }])));
  /** @type {{ added: string[], kept: string[] }} */
  const { added, kept } = { added: [], kept: [] };
  for (const [keys, action, shipped] of wanted) {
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

/** @param {typeof KEYS} wanted */
async function read(wanted) {
  if (window()?.platform !== "macos") throw Error("These keys are for macOS.");
  const text = await readTextFile(path());
  if (text === null) throw Error("There is no keys.json yet.");
  try {
    return { text, plan: planKeys(text, wanted) };
  } catch (e) {
    throw Error(`keys.json cannot be read, so nothing changed. ${e instanceof Error ? e.message : ""}`);
  }
}

/** The name of a copy that does not exist yet. @param {string} start */
async function freeCopy(start) {
  for (let i = 1; ; i++) {
    const name = `${start}${i > 1 ? `-${i}` : ""}`;
    if (await readTextFile(`${appHome()}/${name}`) === null) return name;
  }
}

/** Writes the plan, after a copy of the file as it was. @param {string} text @param {Plan} plan @param {string} start the name of the copy */
async function save(text, plan, start) {
  await writeTextFile(`${appHome()}/${await freeCopy(start)}`, text, null);
  await writeTextFile(path(), plan.text, text);
}

/** `opening` runs before the question. @param {{ title: string, detail: string, kept: string[], copy: string, command: string, opening: () => void }} question */
function ask({ title, detail, kept, copy, command, opening }) {
  opening();
  askFirst({
    title, verb: "Set keys", command: { name: command }, lines: firstLines(kept.map((line) => `Stays yours: ${line}`)),
    detail: `${detail} This edits keys.json. From then on the file is yours: a new Herdr version does not add its new default keys to it. The file as it is now stays in ${copy}.`,
  });
}

const VSCODE_COPY = "keys.json.before-vscode";

/** Asks. The answer runs `useKeys`. @param {() => void} opening @returns {Promise<void>} */
export async function askKeys(opening) {
  const { plan: { added, kept } } = await read(KEYS), copy = await freeCopy(VSCODE_COPY);
  if (!added.length) return void notify({ title: "The VS Code keys are on", body: kept.length ? `Yours stay: ${kept.join(", ")}` : undefined });
  ask({
    opening,
    title: `Set ${added.length} VS Code key${added.length === 1 ? "" : "s"}?`, kept, copy, command: "workbench-tabs.use-keys-now",
    detail: "Such as ⌘P for Go to file, ⇧⌘F for text in files and ⇧⌘T to reopen a tab. They work in the layout of Workbench.",
  });
}

export async function useKeys() {
  const { text, plan } = await read(KEYS);
  if (!plan.added.length) return;
  await save(text, plan, VSCODE_COPY);
  notify({ level: "success", title: `${plan.added.length} VS Code keys are on`, body: "The menus and Help show them." });
}

const CLOSING = ["cmd-w", "cmd-shift-w"], REOPEN = "cmd-shift-t";
const CLOSE_KEYS = KEYS.filter(([keys]) => keys === REOPEN || CLOSING.includes(keys));
const CLOSE_COPY = "keys.json.before-ask";
/** The keys that close, such as "⌘W and ⇧⌘W". @param {string[]} keys */
const closers = (keys) => keys.filter((one) => CLOSING.includes(one)).map((one) => formatShortcut(one, true)).join(" and ");

// Shared: how often the offer showed. It stops at OFFERS, and once the question opened.
const OFFERED = "workbench-tabs.close-keys-offers", OFFERS = 3;

/** Asks. The answer runs `useCloseKeys`. @param {() => void} opening @returns {Promise<void>} */
export async function askCloseKeys(opening) {
  setShared(OFFERED, OFFERS);
  const { text, plan: { added, kept } } = await read(CLOSE_KEYS), names = closers(added);
  if (!names) {
    const own = planKeys(text, KEYS.filter(([keys]) => CLOSING.includes(keys))).kept;
    return void notify(own.length ? { title: "Your own keys stay", body: own.join(", ") } : { title: `${closers(CLOSING)} already ask first` });
  }
  const one = !names.includes(" ");
  ask({
    opening,
    title: `Make ${names} ask first?`, kept, copy: await freeCopy(CLOSE_COPY), command: "workbench-tabs.use-close-keys-now",
    detail: `${names} then ${one ? "asks" : "ask"} before ${one ? "it stops" : "they stop"} a program or a working agent, and ${one ? "leaves" : "leave"} a pinned tab open.${added.includes(REOPEN) ? ` ${formatShortcut(REOPEN, true)} reopens a closed tab.` : ""} The keys work in the layout of Workbench.`,
  });
}

export async function useCloseKeys() {
  const { text, plan } = await read(CLOSE_KEYS), names = closers(plan.added);
  if (!names) return;
  await save(text, plan, CLOSE_COPY);
  notify({ level: "success", title: `${names} ${names.includes(" ") ? "ask" : "asks"} first now` });
}

/** @type {typeof KEYS} */
const VOICE_KEYS = [["ctrl-space", "workbench-notes.voice"]];
const VOICE_COPY = "keys.json.before-voice", VOICE = formatShortcut(VOICE_KEYS[0][0], true);

/** Asks. The answer runs `useVoiceKey`. @param {() => void} opening @returns {Promise<void>} */
export async function askVoiceKey(opening) {
  const { plan: { added, kept } } = await read(VOICE_KEYS);
  if (!added.length) return void notify(kept.length ? { title: "Your own key stays", body: kept.join(", ") } : { title: `${VOICE} already talks to the agent` });
  ask({
    opening,
    title: `Hold ${VOICE} to talk?`, kept, copy: await freeCopy(VOICE_COPY), command: "workbench-tabs.use-voice-key-now",
    detail: `Hold it, talk, and release it to paste your words. This needs macOS 27. If macOS changes the keyboard language with ${VOICE}, turn that off in System Settings first. Programs in a terminal no longer get ${VOICE}, such as Emacs.`,
  });
}

export async function useVoiceKey() {
  const { text, plan } = await read(VOICE_KEYS);
  if (!plan.added.length) return;
  await save(text, plan, VOICE_COPY);
  notify({ level: "success", title: `Hold ${VOICE} to talk`, body: "Your words go to the last terminal that you used." });
}

/** Offers the question, unless the person changed ⌘W or had enough offers. False if the window is hidden, to try again later. */
export function offerCloseKeys() {
  if (window()?.visible === false) return false;
  const offers = Number(shared(OFFERED)) || 0;
  // A key of two steps that starts with ⌘W keeps it from changing.
  const bound = keys().filter((one) => ["global", "terminal", SECTION].includes(one.section) && plain(one.keys).split(" ")[0] === "cmd-w");
  if (checking() || window()?.platform !== "macos" || offers >= OFFERS || bound.length !== 1 || bound[0].section !== "global" || bound[0].action !== "tab.close") return true;
  setShared(OFFERED, offers + 1);
  notify({ level: "warning", title: "⌘W closes without asking", body: "Click to make it ask before it stops work.", timeout: 12000, action: { name: "workbench-tabs.use-close-keys" } });
  return true;
}
