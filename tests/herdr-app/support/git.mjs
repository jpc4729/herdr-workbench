// Git maintenance can remove objects/maintenance.lock while a test copies the repository.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const fixtureCommit = ["-c", "maintenance.auto=false", "commit", "-qm"];

/** A local remote and its first clone, ready to copy after the push. */
export function seedRemote(git, dir, name, files, message) {
  git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  git(join(dir, "remote.git"), ["config", "receive.autoGC", "false"]);
  git(dir, ["clone", "-q", "remote.git", name]);
  const root = join(dir, name);
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  git(root, ["add", "-A"]);
  git(root, [...fixtureCommit, message]);
  git(root, ["push", "-qu", "origin", "main"]);
}
