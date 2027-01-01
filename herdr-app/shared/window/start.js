// The popup that starts a session. The header of mods/start/main.js explains its props.
import { openOverlay } from "herdr";
import { START_SIZE, popupSize } from "../ui/layout/popup.js";

/** For the sidebar, which opens it itself. @param {Record<string, unknown>} props */
export const startPopup = (props) => ({ mod: "workbench-start", kind: /** @type {const} */ ("popup"), ...START_SIZE, props });

/** @param {Record<string, unknown>} props */
export const openStart = (props) => openOverlay({ ...startPopup(props), ...popupSize(START_SIZE.width, START_SIZE.height) });
