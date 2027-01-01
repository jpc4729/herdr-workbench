// The rules for the name of a new branch: what Git and Worktrunk take, then the pattern of the profile, if it has one.

/** The pattern of the profile and the words for a name that does not match it, or why Workbench cannot use it. A dialog gets it as a prop, so it is plain data. @typedef {{pattern: string, help: string, error?: never} | {error: string, pattern?: never, help?: never}} BranchRule */

const MAX = 200;

/** @param {string} pattern */
export const whole = (pattern) => new RegExp(`^(?:${pattern})$`, "u");

// Null for the name of a new branch that Workbench can use, else why not. Git also takes "@", "refs/…", and the
// braces of a Worktrunk template, but other commands then mean something else by the name.
/** @param {unknown} name @param {BranchRule | null} [rule] */
export function branchError(name, rule = null) {
  if (typeof name !== "string" || !name) return "Enter a branch name.";
  const bad = /[\p{Cc}\p{Cs} ~^:?*[\\{}]/u.exec(name)?.[0];
  if (bad) return bad === " " ? "A branch name has no spaces." : /[\p{Cc}\p{Cs}]/u.test(bad) ? "A branch name has no control characters." : `A branch name has no ${bad}`;
  if (name.startsWith("-")) return "A branch name does not start with -";
  if (name === "@" || name === "HEAD" || name.startsWith("refs/")) return `${name} means something else in Git.`;
  if (name.includes("..")) return "A branch name has no two dots in a row.";
  const parts = name.split("/");
  if (parts.includes("")) return "A branch name has text before and after each /";
  if (parts.some((part) => part.startsWith(".") || part.endsWith(".lock")) || name.endsWith(".")) {
    return "No part of a branch name starts with a dot or ends with .lock, and the name does not end with a dot.";
  }
  // The folder of the worktree has this name, and a file system counts bytes.
  if (encodeURIComponent(name).replace(/%../g, "x").length > MAX) return `A branch name has at most ${MAX} letters, and fewer with letters such as é.`;
  if (rule?.error) return rule.error;
  return !rule || whole(rule.pattern).test(name) ? null : rule.help;
}
