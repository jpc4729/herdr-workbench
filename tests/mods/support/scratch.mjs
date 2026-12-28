// An empty home folder, for this test and each program that it starts. With no other part of the
// user's environment, such as its Git options, nothing reaches the real Workbench. Import it first.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const scratch = realpathSync(mkdtempSync(join(tmpdir(), "workbench-test-")));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

for (const name of Object.keys(process.env)) if (!["PATH", "TMPDIR", "VERBOSE"].includes(name)) delete process.env[name];
Object.assign(process.env, { HOME: scratch, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: scratch });
