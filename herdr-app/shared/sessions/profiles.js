// The old launcher still owns all other tools and project preferences.
import { exists } from "fs/promises";
import { appHome, exec } from "herdr";
import { claudeSession, foregroundPath, sessionPath, workbenchPath } from "../paths.js";

/** A popup may have received a cached list from before a mod was removed.
 * @param {string} id @param {string} [resume] */
export async function claudeCommand(id, resume) {
  const home = appHome();
  if (!await exists(sessionPath(home))) throw Error("Install the Workbench Accounts mod to start Claude.");
  if (resume) return claudeSession(home, "resume", id, resume);
  const foreground = foregroundPath(home);
  if (!await exists(workbenchPath(home)) && await exists(foreground)) return ["/bin/zsh", "-dfim", foreground, "python3", "start", id];
  return claudeSession(home, "start", id);
}

export async function standalone() {
  const home = appHome();
  return !await exists(workbenchPath(home)) && await exists(sessionPath(home));
}

/** @param {string} cwd @param {boolean} [accountsOnly] */
export async function profileList(cwd, accountsOnly) {
  if (!(accountsOnly ?? await standalone())) return exec(workbenchPath(appHome()), ["--list", "profiles"], { cwd });
  const [python, ...args] = claudeSession(appHome(), "profiles");
  return exec(python, args, { cwd });
}
