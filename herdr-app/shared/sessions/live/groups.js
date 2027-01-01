// How Sessions and Agents order their rows: the pinned first, then one group for each state or for each checkout.
import { openOverlay, setShared, shared } from "herdr";
import { statusOrder, topStatus } from "./agents.js";
import { stateWords } from "../../status.js";
import { ICON, chromeIcon } from "../../ui/icon.js";
import { menuSize } from "../../ui/layout/menu.js";

/** @import { Status } from "herdr" */
/** @import { Item } from "../../ui/layout/menu.js" */
/** `state` is undefined for a group of another kind. @template T @typedef {{ id: string, label: string, members: T[], state?: Status }} Group */
/** @template T @typedef {{ pinned: (item: T) => boolean, state: (item: T) => Status | null, checkout: (item: T) => { key: string, label: string } }} Facts */

// Herdr's own sidebar reads this key and its value "grouped", so the choice holds in each layout.
const ORDER = "agents.sort", BY_CHECKOUT = "grouped", BY_STATE = "priority";
export const byCheckout = () => shared(ORDER) === BY_CHECKOUT;

/** The menu that chooses between them. @returns {Item[][]} */
export const orderMenu = () => [[["By priority", chromeIcon("clock"), BY_STATE], ["By checkout", ICON.checkout, BY_CHECKOUT]]
  .map(([label, icon, value]) => ({ label, icon, chosen: byCheckout() === (value === BY_CHECKOUT), run: () => { setShared(ORDER, value); } }))];
export const ORDER_CAPTION = "Order agents";
/** Opens that menu as a popup of workbench-agents. */
export const openOrderMenu = () => openOverlay({ mod: "workbench-agents", kind: "popup", ...menuSize(orderMenu(), ORDER_CAPTION), props: { orderMenu: true } });
/** What a button for it says. */
export const orderLabel = () => `Order agents: ${byCheckout() ? "by checkout" : "by priority"}`;

/** The most urgent state in a group, and how many have it. @param {(Status | null)[]} states of its members */
export function topState(states) {
  const status = topStatus(states.map((one) => ({ status: one })));
  return { status, count: states.filter((one) => (one ?? null) === status).length };
}

/**
 * The groups that have an item. Those of the states go from the most urgent one down, with an agent that reports none under Idle. Those of the checkouts come in the
 * order of their first item. @template T @param {T[]} items @param {Facts<T>} facts @returns {Group<T>[]}
 */
export function sessionGroups(items, { pinned, state, checkout }) {
  /** @type {Map<string, Group<T>>} */
  const groups = new Map([["pinned", { id: "pinned", label: "Pinned", members: [] }]]), checkouts = byCheckout();
  if (!checkouts) for (const status of statusOrder) if (status) groups.set(`status-${status}`, { id: `status-${status}`, label: stateWords(status), members: [], state: status });
  for (const item of items) {
    if (pinned(item)) groups.get("pinned").members.push(item);
    else if (!checkouts) groups.get(`status-${state(item) ?? "idle"}`).members.push(item);
    else {
      const { key, label } = checkout(item), id = `checkout-${key}`;
      if (!groups.has(id)) groups.set(id, { id, label, members: [] });
      groups.get(id).members.push(item);
    }
  }
  return [...groups.values()].filter(({ members }) => members.length);
}
