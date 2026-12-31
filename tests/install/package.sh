#!/usr/bin/env bash
# Check that the install list has each source file and what each mod imports, and load each mod in Herdr if it is installed.
set -euo pipefail
cd "$(dirname "$0")/../.."

# Check exactly the copies each mod will see, including its local imports.
source ./package.sh
tmp=$(mktemp -d "${TMPDIR:-/tmp}/check.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
stage_file() {
  local dest="$tmp/$2"
  [[ -f "$1" && ! -L "$1" && ! -e "$dest" ]] || { echo "bad package entry: $1 -> $2" >&2; exit 1; }
  [[ -d "${dest%/*}" ]] || mkdir -p "${dest%/*}"
  if [[ "$1" == *.js ]]; then package_js "$1" > "$dest"; else cp "$1" "$dest"; fi
}
package_files stage_file
python3 -IS - "$tmp" << 'PY'
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])


def files(folder, pattern="*"):
    # Finder and Python leave files that are no part of the source.
    return {str(path.relative_to(folder)) for path in folder.rglob(pattern) if path.is_file() and path.name != ".DS_Store" and "__pycache__" not in path.parts}


# Each source file is in the package. The preview skill is only for this checkout.
helpers = files(Path("workbench-cli/helpers"))
commands = {Path(file).name for file in helpers}
assert len(commands) == len(helpers), "helpers share an installed name"
assert files(root / "bin") == commands | files(Path("bin")) | {"workbench.jq"}
assert files(root / "skills") == {file for file in files(Path("skills")) if not file.startswith("run-herdr-app/")}
assert files(root / "roles") == files(Path("roles"))
assert files(root / "rules") == files(Path("rules"))
assert files(root / "themes") == files(Path("workbench-cli/themes"))
assert files(root / "config/herdr-core/templates") == files(Path("herdr-core/templates"))

mods = root / "herdr-app/mods"
shared = Path("herdr-app/shared").resolve()
used = set()
for manifest in Path("herdr-app/mods").glob("*/mod.json"):
    src = manifest.parent.resolve()
    dest = mods / f"workbench-{src.name}"
    # Its own files, and each shared module that they import, also through another one.
    pending = [src / file for file in files(src)]
    needed = {}
    while pending:
        file = pending.pop()
        name = str(file.relative_to(src) if file.is_relative_to(src) else Path("shared") / file.relative_to(shared))
        if name in needed:
            assert needed[name] == file, (dest, needed[name], file)
            continue
        needed[name] = file
        if file.suffix != ".js":
            continue
        source = file.read_text()
        for ref in re.findall(r"""["'](\.\.?/[^"']+\.js)["']""", source):
            other = (file.parent / ref).resolve()
            assert other.is_relative_to(src) or other.is_relative_to(shared), f"{file} imports {ref}. Move what two mods need to herdr-app/shared."
            pending.append(other)
        for asset in re.findall(r"mods/(workbench-[\w/-]+\.svg)", source):
            assert (mods / asset).is_file(), (file, asset)
        for icon in re.findall(r"""spacesIcon\(["']([\w-]+)["']\)""", source):
            assert (mods / f"workbench-spaces/icons/{icon}.svg").is_file(), (file, icon)
        for ref in re.findall(r"""["'](\.\.?/[^"']+\.js)["']""", (dest / name).read_text()):
            other = ((dest / name).parent / ref).resolve()
            assert other.is_file() and other.is_relative_to(dest.resolve()), (dest / name, ref)
    licenses = {"LICENSE", "shared/LICENSE"}
    assert files(dest) - licenses == set(needed) - licenses, (dest, files(dest) ^ set(needed))
    used |= {str(file.relative_to(shared)) for file in needed.values() if file.is_relative_to(shared)}
assert files(shared) - {"LICENSE"} == used, files(shared) ^ used
PY

if ! command -v herdr-app > /dev/null; then
  echo "Skipped mod load checks because herdr-app is unavailable."
  exit 0
fi

for dest in "$tmp"/herdr-app/mods/workbench-*; do
  HOME="$tmp" HERDR_APP_HOME="$tmp/herdr-app" XDG_CONFIG_HOME="$tmp/config" XDG_STATE_HOME="$tmp/state" herdr-app check "$dest"
done
