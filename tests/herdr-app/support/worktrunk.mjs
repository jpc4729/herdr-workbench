// The worktree tests use a real Worktrunk, including behind a stand-in on PATH.
import { execFileSync } from "node:child_process";

function findWorktrunk() {
  try {
    execFileSync("wt", ["--version"], { stdio: "ignore" });
    return execFileSync("sh", ["-c", "command -v wt"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

export const realWt = findWorktrunk();
