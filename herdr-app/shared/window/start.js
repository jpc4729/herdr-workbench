// The popup that starts a session. The header of mods/start/main.js explains its props.
import { knownAgents, openOverlay } from "herdr";
import { START_SIZE, popupSize } from "../ui/layout/popup.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>} KnownAgents */

/** The popup and the sidebar can show the accounts before the logos arrive.
 * @param {{ agents: KnownAgents }} view @param {Context} cx */
export function loadAgentLogos(view, cx) {
  cx.spawn(async (cx) => {
    try { view.agents = await knownAgents(); } catch { view.agents = []; }
    cx.notify();
  });
}

/** For the sidebar, which opens it itself. @param {Record<string, unknown>} props */
export const startPopup = (props) => ({ mod: "workbench-start", kind: /** @type {const} */ ("popup"), ...START_SIZE, props });

/** @param {Record<string, unknown>} props */
export const openStart = (props) => openOverlay({ ...startPopup(props), ...popupSize(START_SIZE.width, START_SIZE.height) });
