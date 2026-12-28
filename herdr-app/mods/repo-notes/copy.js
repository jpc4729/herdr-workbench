// Copies the notes and stickies of earlier versions: each note into a file in
// the app's notes folder, all stacks into one. It only reads the old keys and store.json, and
// first copies the whole data folder. Each start runs it, and what an earlier
// run copied never comes back, also after the person deletes the copy.
import { readFile, exists } from "fs/promises";
import { appHome, exec, notify, readTextFile, writeTextFile } from "herdr";
import { checkNote, makeFolder, notesFolder } from "../repo-editor/notes.js";
import { errorMessage } from "../repo-editor/open.js";
import { addCards, isColor, parse, readStack } from "./stack.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { Sticky } from "./stack.js" */
/** @typedef {{ key: string, text: string, mark: string }} OldNote */

const COPIED_NOTES = "copied-notes";
const DAMAGED = "damaged-data"; // the damaged values that a notice has named
const OLD_STACK = "stickies:";
// The keys of notes: General, a repository or a folder, each with numbered drafts.
const OLD_NOTE = /^(?:draft:(\d+):)?(general$|repo:|(?=\/))(.*)$/s;

// A backup is whole or not there. When another app makes one in the meantime,
// mv fails or puts this folder into that one, so remove it from there.
const BACKUP = `
set -eu
umask 077
root=$2
for path in "$root/data" "$1" "$1/store.json" "$root/notes" "$root/notes-backup"; do
  if [ -L "$path" ]; then
    echo "Workbench cannot use a symbolic link for notes or their backup." >&2
    exit 1
  fi
done
[ ! -d "$root/notes-backup" ] || exit 0
mkdir -p "$root"
copy=$(mktemp -d "$root/notes-backup.XXXXXX")
trap 'rm -rf "$copy"' EXIT
cp -Rp "$1/." "$copy"
chmod 700 "$copy"
error=$(mv "$copy" "$root/notes-backup" 2>&1) || [ -d "$root/notes-backup" ] || { echo "$error" >&2; exit 1; }
rm -rf "$root/notes-backup/\${copy##*/}"
`;

/** Tells a changed note from the copied one. @param {string} text */
function markOf(text) {
  let a = 5381, b = 52711;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a, 33) ^ code;
    b = Math.imul(b, 31) + code | 0;
  }
  return `${text.length}-${a >>> 0}-${b >>> 0}`;
}

/** @returns {Record<string, string>} */
const copiedNotes = () => parse(localStorage.getItem(COPIED_NOTES) ?? "{}");

// The notes were in the store of a view without props, which no view opens now.
/** @param {string} folder @returns {Promise<OldNote[]>} */
async function oldNotes(folder) {
  const path = `${folder}/store.json`;
  if (!await exists(path)) return [];
  /** @type {[string, unknown][]} */
  const entries = Object.entries(parse(await readFile(path, "utf8")) ?? {});
  // Two apps at once must meet each file name in the same order.
  return entries.flatMap(([key, text]) => OLD_NOTE.test(key) && typeof text === "string" && text.trim() ? [{ key, text, mark: markOf(text) }] : [])
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** @param {string} key */
function fileName(key) {
  const [, draft, kind, path] = OLD_NOTE.exec(key);
  const name = kind === "general" ? kind : path.split("/").filter(Boolean).slice(-2).join("-") || "root";
  const safe = name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+/, "").slice(0, 60) || "note";
  return `${safe}${kind === "repo:" ? "-repo" : ""}${draft ? `-draft-${draft}` : ""}`;
}

/** @param {string} folder @param {OldNote} note @param {AsyncContext} cx */
async function copyNote(folder, { key, text }, cx) {
  for (let number = 1; ; number++) {
    const path = `${folder}/${fileName(key)}${number > 1 ? `-${number}` : ""}.md`;
    await checkNote(path);
    const read = async () => {
      try {
        return await readTextFile(path);
      } catch (e) {
        if (/valid UTF-8|exceeds 1 MiB|not a regular file/i.test(String(e))) return undefined; // another kind of file has this name
        throw e;
      }
    };
    let there = await read();
    if (there === null) {
      try {
        await writeTextFile(path, text, null);
        return;
      } catch (e) {
        there = await read(); // another app can be faster
        if (there === null) throw e;
      }
    }
    // A file shows before all its text is in it, so another app can still be writing this note.
    for (let i = 0; i < 20 && there !== text && (there === undefined || text.startsWith(there ?? "")); i++) {
      await cx.sleep(100);
      there = await read();
    }
    if (there === text) return;
  }
}

/** The cards of the old stacks that no earlier run copied. @param {string[]} copied @param {(error: unknown, key: string) => void} fail @returns {Sticky[]} */
function oldCards(copied, fail) {
  const done = new Set(copied);
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key?.startsWith(OLD_STACK)).sort();
  /** @template T @param {string} key @param {() => T[]} find @returns {T[]} */
  const attempt = (key, find) => {
    try {
      return find();
    } catch (e) {
      fail(e, key); // the other cards still copy
      return [];
    }
  };
  return keys.flatMap((key) => attempt(key, () => {
    const path = key.slice(OLD_STACK.length), list = parse(localStorage.getItem(key));
    if (!Array.isArray(list)) throw Error("Invalid sticky list");
    return list.flatMap((item) => attempt(key, () => {
      const id = JSON.stringify([path, item?.id]);
      if (done.has(id)) return [];
      const edited = localStorage.getItem(`sticky:${id}`); // an edit did not change the list
      const card = edited == null ? item : parse(edited);
      if (typeof card?.title !== "string" || typeof card.body !== "string") throw Error("Invalid sticky data");
      done.add(id);
      return [{ id, text: [card.title, card.body].filter(Boolean).join("\n"), color: isColor(card.color) ? card.color : 0 }];
    }));
  }));
}

/** @param {AsyncContext} cx */
export async function copyOld(cx) {
  const folder = `${appHome()}/data/workbench-notes`;
  /** @type {Set<string>} */
  const failures = new Set();
  const fail = (/** @type {unknown} */ e) => { failures.add(errorMessage(e)); };
  /** @type {Map<string, unknown>} */
  const damaged = new Map();
  /** @type {OldNote[]} */
  let notes = [];
  try {
    notes = await oldNotes(folder);
  } catch (e) {
    damaged.set("store.json", e);
  }
  try {
    // Herdr gives this view its own localStorage when a host task resumes.
    await cx.sleep(0);
    const done = copiedNotes(), left = notes.filter(({ key, mark }) => done[key] !== mark);
    const old = oldCards(readStack().copied, (e, key) => { damaged.set(key, e); });
    // Each start tries again, but only the first one says what is damaged.
    const named = parse(localStorage.getItem(DAMAGED) ?? "[]"), unnamed = [...damaged].filter(([key]) => !named.includes(key));
    for (const [, e] of unnamed) fail(e);
    if (unnamed.length) localStorage.setItem(DAMAGED, JSON.stringify([...named, ...unnamed.map(([key]) => key)]));
    if (!left.length && !old.length) return report(failures);
    await localStorage.flush(); // the backup copies files
    const { code, stderr } = await exec("/bin/sh", ["-c", BACKUP, "sh", folder, appHome()]);
    if (code !== 0) {
      notify({ level: "error", title: "Your earlier notes and stickies are not copied yet", body: `Herdr could not back them up first: ${stderr.trim().slice(-200) || `error ${code}`}` });
      return;
    }
    await cx.sleep(0);
    // Another window can have copied them during the backup.
    const stack = readStack(), cards = oldCards(stack.copied, () => {});
    if (cards.length) {
      for (const card of cards) stack.items.set(card.id, card);
      stack.copied.push(...cards.map((card) => card.id));
      addCards(stack, cards);
    }
    if (left.length) {
      const target = notesFolder();
      await makeFolder();
      for (const note of left) {
        try {
          await copyNote(target, note, cx);
          await cx.sleep(0);
          localStorage.setItem(COPIED_NOTES, JSON.stringify({ ...copiedNotes(), [note.key]: note.mark }));
        } catch (e) {
          fail(e);
        }
      }
    }
    await localStorage.flush();
  } catch (e) {
    fail(e);
  }
  report(failures);
}

/** @param {Set<string>} failures */
function report(failures) {
  if (!failures.size) return;
  notify({ level: "error", title: "Some earlier notes or stickies are not copied yet", body: `${[...failures].join("\n")}\nThey are still in ${appHome()}/data/workbench-notes. The next start tries again.` });
}
