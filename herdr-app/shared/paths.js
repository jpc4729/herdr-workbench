// Keep existing saved sets beside the skills that wrote them, also in normal Herdr.
/** @param {string} appDir */
export const dataHome = (appDir) => appDir.replace(/\/\.config\/herdr-app\/?$/, "/.local/share/herdr-workbench/herdr-app");

/** @param {string} appDir */
export const workbenchRoot = (appDir) => dataHome(appDir).replace(/\/[^/]+\/?$/, "");

// A program that a mod starts. It is in the scripts/ folder of the mod that owns it, also for the other mods.
/** @param {string} appDir @param {string} mod @param {string} file */
export const scriptPath = (appDir, mod, file) => `${appDir}/mods/workbench-${mod}/scripts/${file}`;

/** @param {string} appDir */
export const sessionPath = (appDir) => scriptPath(appDir, "accounts", "session.py");

/** @param {string} appDir */
export const foregroundPath = (appDir) => scriptPath(appDir, "accounts", "foreground.zsh");

/** @param {string} appDir @param {...string} args */
export const claudeSession = (appDir, ...args) => ["python3", "-ISB", sessionPath(appDir), ...args];

// install.sh --projects writes the user's own folder here.
const PROJECTS = "";
/** @param {string} appDir */
export const projects = (appDir) => `${PROJECTS || `${workbenchRoot(appDir)}/projects`}/`;
/** @param {string} appDir */
export const workbenchPath = (appDir) => `${workbenchRoot(appDir)}/bin/workbench`;

// A Python helper of Workbench, such as helperPath(appDir, "mcp").
/** @param {string} appDir @param {string} name */
export const helperPath = (appDir, name) => `${workbenchRoot(appDir)}/bin/workbench-${name}.py`;
// The icons of the Spaces mod, which other mods show too. The path is relative to the Herdr home.
/** @param {string} name */
export const spacesIcon = (name) => `mods/workbench-spaces/icons/${name}.svg`;

/** A folder or a file with `~` for the home folder. @param {string} path @param {string} homeDir */
export const tilde = (path, homeDir) => (path === homeDir || path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

// Match the IDs accepted by the Workbench account launcher. Only Claude and
// Codex can have names in addition to the default and numbered accounts.
/** @param {string} tool @param {unknown} id */
export function managedId(tool, id) {
  if (typeof id !== "string" || !id.startsWith(tool + "-")) return false;
  const name = id.slice(tool.length + 1);
  if (tool === "claude" || tool === "codex") return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(name);
  return (tool === "agy" || tool === "grok") && (name === "default" || (/^[1-9]\d{0,9}$/.test(name) && Number(name) <= 0xffffffff));
}

/** @param {string} appDir */
export const logPath = (appDir) => `${appDir}/git.log`;

// The owner/repo of a checkout `path` in <root>/projects/<owner>/<repo>/<folder>,
// the key of its repo row, else null.
/** @param {string} path @param {string} appDir */
export function srcRepo(path, appDir) {
  const src = projects(appDir);
  const parts = path.startsWith(src) ? path.slice(src.length).split("/") : [];
  return parts[0] && parts[1] ? `${parts[0]}/${parts[1]}` : null;
}

// A repo's name in the log and the fetch tooltip: owner/repo for a checkout in
// <root>/projects/<owner>/<repo>/<folder>, else the folder of its git common dir
// `common`, as in the workbench-git dialog.
/** @param {string} path @param {string} common @param {string} appDir */
export function repoLabel(path, common, appDir) {
  const key = srcRepo(path, appDir);
  if (key) return key;
  const dirs = common.replace(/\/+$/, "").split("/");
  const last = dirs.pop();
  return last === ".git" ? dirs.pop() : last.replace(/\.git$/, "");
}

// Workbench maps feat/login and feat-login to the same checkout folder.
/** @param {string} repoDir @param {string} branch */
export const worktreeFolder = (repoDir, branch) => `${repoDir}/${branch.replaceAll("/", "-")}`;
