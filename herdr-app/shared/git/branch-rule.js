// The rule for the name of a new branch, in <root>/setup/branches.json. The start of a session takes it from the profile.
import { appHome, readTextFile } from "herdr";
import { workbenchRoot } from "../paths.js";
import { whole } from "./branch-name.js";

/** @import { BranchRule } from "./branch-name.js" */

const UNREADABLE = "Workbench cannot read the rule for branch names in branches.json. Check that file in your profile, then start a session.";

/** Null if there is none. With an error no branch may start, because the name could break the rule. @returns {Promise<BranchRule | null>} */
export async function branchRule() {
  /** @type {{pattern: string, help: string}} */
  let found;
  try {
    const text = await readTextFile(`${workbenchRoot(appHome())}/setup/branches.json`);
    if (text == null) return null;
    found = JSON.parse(text);
    if (typeof found.pattern !== "string" || typeof found.help !== "string") return { error: UNREADABLE };
  } catch {
    return { error: UNREADABLE };
  }
  try {
    new RegExp(found.pattern, "u"); // alone too, or a pattern such as "a)(b" could close the group of whole()
    whole(found.pattern);
  } catch {
    return { error: "The pattern in branches.json of your profile is not a regular expression that JavaScript can read." };
  }
  return { pattern: found.pattern, help: found.help };
}
