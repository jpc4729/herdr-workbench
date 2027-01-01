// Why something failed, in words for the user.

/** Keep the full reason for a command or a recovery message. @param {unknown} error */
export const exceptionMessage = (error) => error instanceof Error ? error.message : String(error);

/** Herdr's errors about files that the user can meet, and what to do about them. SSH adds “(publickey)” or “, please try again.” to its own. @type {[RegExp, string][]} */
const FILE_ERRORS = [
  [/valid UTF-8/, "This is not a UTF-8 text file. Open it in another app."],
  [/exceeds 1 MiB/, "Herdr edits text up to 1 MiB. Use another app for this file."],
  [/Permission denied(?!,| \()/, "You do not have permission. Check the permissions of the file and its folder."],
  [/over the \d+-byte limit/, "They are too large to keep. Save the file."],
];

/** The text of an error of a command, such as Git or Workbench, without what only a developer needs. @param {unknown} error */
export function errorText(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error).replace(/^`herdr\.\w+`: /, "").replace(/ \(os error \d+\)$/, "");
}

/** Why a program failed, or `other`: the last line that it said, without the name that a program of Workbench puts first. What it says above that
 * is a warning or a traceback. Git has `gitError`, `gh` has `ghError`, and the first lines of PowerShell say it. @param {{ stderr: string }} result @param {string} other */
export const failureOf = ({ stderr }, other) => stderr.trim().split("\n").at(-1).replace(/^workbench: /, "") || other;

/** The text of an error of a file, with what the user can do. @param {unknown} error */
export function errorMessage(error) {
  const text = errorText(error);
  return FILE_ERRORS.find(([pattern]) => pattern.test(text))?.[1] ?? text;
}
