// The settings of Git that a pull, a push and a fetch depend on.

/** @typedef {ReturnType<typeof repoConfig>} Config */

// The arguments of git that print a repo's ssh command and pull
// keys, each "name\nvalue\0" (git lowers the names), or "name\0" for a bare
// boolean. It exits 1 when none is set.
export const CONFIG_ARGS = ["config", "-z", "--get-regexp", "^(core\\.sshcommand|pull\\.rebase|pull\\.ff)$"];

/** @param {string} value */
const gitFalse = (value) => value != null && ["false", "no", "off", "0", ""].includes(value.trim().toLowerCase());

// The output of CONFIG_ARGS: `ssh` whether core.sshCommand is set, `rebase`
// whether pull rebases (pull.rebase set to anything but false), and `ffOnly`
// whether pull only fast-forwards (pull.ff=only, also with rebase). The last value
// of a key wins, as in git.
/** @param {string} out */
export function repoConfig(out) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const item of (out ?? "").split("\0")) {
    if (!item) continue;
    const nl = item.indexOf("\n");
    values[nl < 0 ? item : item.slice(0, nl)] = nl < 0 ? null : item.slice(nl + 1);
  }
  const rebase = "pull.rebase" in values && !gitFalse(values["pull.rebase"]);
  return {
    ssh: "core.sshcommand" in values,
    rebase,
    ffOnly: values["pull.ff"]?.trim().toLowerCase() === "only",
  };
}
