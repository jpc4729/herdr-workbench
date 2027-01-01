/** HERDR_APP_HOME can end in a slash, and a path of a session is compared as text. @param {string} appDir */
const clean = (appDir) => appDir.replace(/\/+$/, "");

/** Workbench saves beside the settings of Herdr and not in them. Another home, such as that of a test, has both. @param {string} appDir */
export const dataHome = (appDir) => clean(appDir).replace(/\/\.config\/herdr-app$/, "/.local/share/herdr-workbench/herdr-app");

/** @param {string} appDir */
export const workbenchRoot = (appDir) => dataHome(appDir).replace(/\/[^/]+$/, "");

/** @param {string} appDir @param {string} file */
export const skillPath = (appDir, file) => `${clean(appDir)}/mods/workbench-sources/skills/${file}`;

/** A program that a mod starts. It is in the scripts/ folder of the mod that owns it, also for the other mods. @param {string} appDir @param {string} mod @param {string} file */
export const scriptPath = (appDir, mod, file) => `${clean(appDir)}/mods/workbench-${mod}/scripts/${file}`;

/** By its path, because another one on the PATH can be a shim. It costs 100 ms at each start, and a version manager can refuse to start it in a project. */
export const PYTHON = "/usr/bin/python3";

/** @param {string} appDir @param {string} mod @param {string} file @param {string[]} args */
export const scriptArgv = (appDir, mod, file, ...args) => [PYTHON, "-ISB", scriptPath(appDir, mod, file), ...args];

// pack-layout writes the user's own folder here.
const PROJECTS = "";
/** @param {string} appDir */
export const projects = (appDir) => `${PROJECTS || `${workbenchRoot(appDir)}/projects`}/`;

/** Where the window finds the copy that storage/pictures.js makes of a picture, from the home of Herdr. @param {string} kind @param {string} id @param {string} file */
export const picturePath = (kind, id, file) => `workbench-previews/${kind}-${id}-${file}`;

/** @param {string} path */
export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

/** Whether a folder is another one or below it. @param {string | null | undefined} dir @param {string | null | undefined} top */
export const within = (dir, top) => Boolean(dir && top) && `${dir}/`.startsWith(top.endsWith("/") ? top : `${top}/`);

/** The other computer of a terminal, from its address, or "" for this one. @param {string} address */
export const machineOf = (address) => address.includes("/") ? address.split("/")[0] : "";

/** A folder or a file with `~` for the home folder. @param {string} path @param {string} homeDir */
export const tilde = (path, homeDir) => (path === homeDir || path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

/** @param {string} appDir */
export const logPath = (appDir) => `${appDir}/git.log`;

/** The owner/repo of a checkout `path` in <root>/projects/<owner>/<repo>/<folder>, the key of its repo row, else null. @param {string} path @param {string} appDir */
export function srcRepo(path, appDir) {
  const src = projects(appDir);
  const parts = path.startsWith(src) ? path.slice(src.length).split("/") : [];
  return parts[0] && parts[1] ? `${parts[0]}/${parts[1]}` : null;
}

/**
 * A repo's name in the log and the fetch tooltip: owner/repo for a checkout in
 * <root>/projects/<owner>/<repo>/<folder>, else the folder of its git common dir
 * `common`, as in the workbench-git dialog.
 * @param {string} path @param {string} common @param {string} appDir
 */
export function repoLabel(path, common, appDir) {
  const key = srcRepo(path, appDir);
  if (key) return key;
  const dirs = common.replace(/\/+$/, "").split("/");
  const last = dirs.pop();
  return last === ".git" ? dirs.pop() : last.replace(/\.git$/, "");
}

/** Workbench maps feat/login and feat-login to the same checkout folder. @param {string} repoDir @param {string} branch */
export const worktreeFolder = (repoDir, branch) => `${repoDir}/${branch.replaceAll("/", "-")}`;
