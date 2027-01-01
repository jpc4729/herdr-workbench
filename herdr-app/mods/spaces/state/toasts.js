// The toasts of Spaces. Herdr draws a warning with the gray dot of a session that works, so each one gets an icon.
import { notify } from "herdr";
import { spacesIcon } from "../../../shared/ui/icon.js";

/** @import { Toast } from "../model/toasts.js" */

/** @param {Toast} toast */
export const showToast = (toast) => notify(toast.level === "warning" ? { ...toast, icon: spacesIcon("toast-warning") } : toast);

/** @param {string} title @param {string} [body] @param {Toast["action"]} [action] */
export const warnToast = (title, body, action) => showToast({ title, body, level: "warning", ...(action ? { action } : {}) });
