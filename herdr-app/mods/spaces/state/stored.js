// What the list keeps in its localStorage, which only the list can read. Several windows share it.
import { moveClosed } from "./closed.js";
import { ORDER, rowOrder, saveOrder } from "./order.js";

/** @import { Context } from "gpui-kit" */

/** A set that is saved as a JSON array. @param {string} name @returns {Set<string>} */
export function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

/** Changes only the key that the user clicked. @param {string} name @param {string} key @param {boolean} on */
export function store(name, key, on) {
  const current = stored(name);
  if (on) current.add(key);
  else current.delete(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

/** Shares what an earlier version kept only for the list, outside of a render. @param {Map<string, number>} forgotten when each removed account lost its sessions @param {Context} cx */
export function moveStored(forgotten, cx) {
  cx.spawn(async (cx) => {
    await cx.sleep(0);
    moveClosed(forgotten);
    const old = stored(ORDER);
    if (!old.size) return;
    if (!rowOrder().size) saveOrder([...old]);
    localStorage.removeItem(ORDER);
  });
}
