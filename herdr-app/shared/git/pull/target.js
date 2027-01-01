// Where the pull request of a checkout is on GitHub, and how often a mod can ask about it.
import { exec } from "herdr";
import { remoteHint } from "../checkout/facts.js";
import { githubRemote } from "./github.js";

/** A branch name is unique only within its head repo. @typedef {{repo: string, head: string}} Target */

export const REFRESH = 60_000;
// A PR can open on GitHub without a local event.
export const DISCOVER = 5 * REFRESH;
export const TIMEOUT = 15_000;

/** @param {ReturnType<typeof import("../checkout/state.js").gitState>} git @param {string} cwd @param {{on: string | null, fresh?: boolean}} [display] @returns {Promise<Target | null>} */
export async function prTarget(git, cwd, display) {
  if (!git?.branch || git.gone || (git.upstream && !git.pushTarget)) return null;
  const remote = git.pushTarget?.remote ?? "origin";
  const repo = display ? await remoteHint(cwd, remote, display.on, display.fresh) : await githubRemote(exec, cwd, remote);
  const head = git.pushTarget?.remoteRef.slice("refs/heads/".length) ?? git.branch;
  return repo ? { repo, head } : null;
}
