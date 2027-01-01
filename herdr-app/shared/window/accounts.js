// The dialog with the accounts of each tool, their usage and limits.
import { openOverlay } from "herdr";
import { DIALOG_SIZE, popupSize } from "../ui/layout/popup.js";

/** For the sidebar, which opens it itself. @param {{ connect: string }} [props] the tool whose login it starts with */
export const accountsPopup = (props) => ({ mod: "workbench-accounts", kind: /** @type {const} */ ("dialog"), ...DIALOG_SIZE, props });

/** @param {{ connect: string }} [props] */
export const openAccounts = (props) => openOverlay({ ...accountsPopup(props), ...popupSize(DIALOG_SIZE.width, DIALOG_SIZE.height) });
