// How Workbench asks Git: always in the checkout itself, and a read without a trace.
import { READ as NO_TRACE } from "../../../shared/git/checkout/state.js";

// Never discover a parent when the checkout goes away. A linked checkout
// has a .git file, so let Git locate the index in both cases.
export const HERE = "--git-dir=.git";
/** The exit code of a script here that found another checkout, branch or index than the user saw. */
export const STALE = 9;
// The last option keeps the mark of an empty line, which the reader of a diff counts.
export const READ = [...NO_TRACE, "-c", "diff.suppressBlankEmpty=false"];
