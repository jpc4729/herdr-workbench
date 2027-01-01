// The palette commands "Use VS Code keys", "Hold ⌃Space to talk" and, for only the
// keys that close, "Ask before ⌘W stops work". Any edit of keys.json makes the
// whole file the user's, and Herdr then adds no new default to it. So this
// asks first, and takes only keys that are free or still as Herdr ships them.
import { checking, keys, notify, setShared, shared, window } from "herdr";
import { askFirst, firstLines } from "../../../shared/window/ask.js";
import { formatShortcut } from "../../../shared/ui/shortcut.js";
import { freeCopy, readKeys, saveKeys } from "../data/keys.js";
import { KEYS, SECTION, plain, planKeys } from "../model/keys.js";

/** @param {typeof KEYS} wanted */
async function read(wanted) {
  if (window()?.platform !== "macos") throw Error("These keys are for macOS.");
  const text = await readKeys();
  try {
    return { text, plan: planKeys(text, wanted) };
  } catch (e) {
    throw Error(`keys.json cannot be read, so nothing changed. ${e instanceof Error ? e.message : ""}`);
  }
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
  await saveKeys(text, plan.text, VSCODE_COPY);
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
  await saveKeys(text, plan.text, CLOSE_COPY);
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
  await saveKeys(text, plan.text, VOICE_COPY);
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
