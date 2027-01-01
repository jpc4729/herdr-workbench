// The session of a terminal, as Workbench writes it there: ACCOUNT:ID:PROCESS, with no ID until it is known. Herdr Core
// keeps it, so the session can start again after a loss (see workbench/recovery.py of the Accounts mod).
export const SESSION_LABEL = "workbench.session";

/** @param {Record<string, string> | undefined} labels of the terminal */
export const sessionLabel = (labels) => labels?.[SESSION_LABEL] ?? "";
