// The commands that list a folder, what their output says, and the order of its entries.
// Most of it is from Herdr 0.1.21's files mod, under the Apache License 2.0 in LICENSE.

/** What a folder has on disk. `target`: the real path of a link to a file. @typedef {{ name: string, key: string, dir: boolean, repo?: boolean, target?: string }} Entry */
/** `real`: the real path of the folder. @typedef {{ entries: Entry[], real?: string }} Listing */

// Prints the folder's real path, then a kind and a name for each entry: r is a
// folder with a repository and l a link to a file. The links' targets come last.
// macOS asks the person before a look inside the folders that `private` names.
export const LIST = String.raw`
(cd "$1" 2>/dev/null && pwd -P)
printf "\0"
n=0
for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=${"${p##*/}"}
  [ "$name" = .git ] && continue
  case $p in "$HOME"/Desktop | "$HOME"/Documents | "$HOME"/Downloads | /Volumes/*) private=1 ;; *) private= ;; esac
  if [ -d "$p" ]; then
    kind=d
    [ ! "$private" ] && [ ! -L "$p" ] && [ -e "$p/.git" ] && kind=r
  elif [ -L "$p" ] && [ -f "$p" ]; then
    kind=l
    set -- "$@" "$p"
  else kind=f; fi
  printf "%s\0%s\0" "$kind" "$name"
  n=$((n + 1))
  [ "$n" -gt 500 ] && break
done
test -d "$1" || exit 1
shift
[ $# = 0 ] || { printf "\0"; realpath "$@" 2>/dev/null; }
exit 0`;

/** @param {string} stdout of LIST @returns {Listing} */
export function listing(stdout) {
  const fields = stdout.split("\0");
  /** @type {Entry[]} */
  const entries = [], links = [];
  let i = 1;
  for (; fields[i]; i += 2) {
    const kind = fields[i], name = fields[i + 1];
    entries.push({ name, key: sortKey(name), dir: kind === "d" || kind === "r", repo: kind === "r" });
    if (kind === "l") links.push(entries.at(-1));
  }
  const targets = (fields[i + 1] ?? "").split("\n");
  // A line break in a target makes the lines ambiguous.
  if (targets.length === links.length + 1) links.forEach((link, i) => { link.target = targets[i]; });
  return { entries, real: fields[0].replace(/\n$/, "") };
}

// Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
// Links keep directory attributes even when dangling; check their target.
// Other reparse points (OneDrive's folders) have no LinkType and are folders.
// PowerShell reads curly single quotes as quotes too, so they're doubled like '.
/** The arguments of PowerShell. @param {string} path */
export const windowsList = (path) => ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"];

/** @param {string} stdout of windowsList @returns {Listing} */
export function windowsListing(stdout) {
  /** @type {{ name: string, dir: boolean }[]} */
  const entries = [JSON.parse(stdout || "[]")].flat();
  return { entries: entries.map((entry) => ({ ...entry, key: sortKey(entry.name) })) };
}

/** Herdr's localeCompare has no numeric option, so pad the numbers instead. @param {string} name */
export const sortKey = (name) => name.toLowerCase().replace(/\d+/g, (n) => n.replace(/^0+(?=\d)/, "").padStart(24, "0"));

/** Folders first, then by name. @template {{ name: string, key: string, dir: boolean }} T @param {T} a @param {T} b */
export const compareEntries = (a, b) => Number(b.dir) - Number(a.dir) || a.key.localeCompare(b.key) || (a.name < b.name ? -1 : 1);
