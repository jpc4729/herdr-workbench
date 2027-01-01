// A table in the shared memory of Herdr, which the mods of all windows see: something about each file, tab or space, by its key or ID.
import { setShared, shared } from "herdr";

/** @param {string} name @returns {Record<string, any>} */
export const tableOf = (name) => /** @type {Record<string, any> | null} */ (shared(name)) ?? {};

/** Changes one entry, or takes it out with null. One that was there keeps its place. @param {string} name @param {string} key @param {unknown} value */
export function setEntry(name, key, value) {
  const all = tableOf(name), { [key]: old = null, ...others } = all;
  if (old !== value) setShared(name, value === null ? others : { ...all, [key]: value });
}
