#!/usr/bin/env bash
# Check the theme, the layout and the package of the mods, and load each mod in Herdr if it is installed.
set -euo pipefail
cd "$(dirname "$0")/.."

jq -e '.theme == "dark-modern" and .appearance == "dark" and .font_size == 11' herdr-app/settings.example.json > /dev/null
jq -e '(.ansi | length == 16) and
  all(.background, .foreground, .selection, .cursor, .ansi[]; test("^#[0-9a-fA-F]{6}$"))' \
  herdr-app/themes/dark-modern.json > /dev/null

layout=$(cat << 'JSON'
{"custom":true,"children":[
  {"terminal_padding":[8,8],"children":[
    {"id":"sidebar-top","type":"block","content":{"mod":"sheet-side","props":{"part":"top","custom":true}}},
    {"id":"spaces","content":{"mod":"sheet-side","props":{"part":"spaces"}}},
    {"id":"agents","content":{"mod":"sheet-side","props":{"part":"agents","custom":true}}},
    {"id":"sidebar-footer"}
  ]},
  {"id":"tabs","type":"block","size":{"px":32},"content":{"mod":"sheet-tabs","props":{"custom":1}}},
  {"id":"main","type":"block","content":{"tab":"active","pane":{"header":{"content":{"mod":"sheet-pane","props":{"custom":true}}}}},"floating":[{"id":"original"}]},
  {"id":"panel","children":[{"id":"panel-body","type":"stack","active":"files","children":[
    {"id":"files","content":{"mod":"files","props":{"custom":1}}},{"id":"changes","content":{"mod":"changes"}},
    {"id":"other","content":{"mod":"other"}}
  ]}]},
  {"id":"sheet-right-margin","type":"row","size":{"px":8},"children":[]}
]}
JSON
)
transform() { jq -se -f herdr-app/layouts/workbench.jq; }
transform <<< "$layout" | jq -e '
  .custom and .terminal_padding == [4,4] and .children[0].terminal_padding == [4,4] and
  .children[0].children == [
    {"id":"sidebar-top","type":"block","content":{"mod":"workbench-spaces","props":{"part":"top","custom":true}}},
    {"id":"spaces","content":{"mod":"workbench-spaces"}},
    {"id":"agents","content":{"mod":"workbench-agents","props":{"custom":true}}},
    {"id":"workbench-vitals","type":"block","size":{"px":26},"content":{"mod":"workbench-vitals"}},
    {"id":"sidebar-footer"}
  ] and
  .children[1] == {"id":"workbench-tabs","type":"row","resizable":false,"size":{"px":32},"children":[
    {"id":"tabs","type":"block","size":{"weight":1},"content":{"mod":"workbench-tabs","props":{"custom":1,"workbench":true}}},
    {"id":"repo-tools","type":"block","size":{"px":208},"window_drag":true,"content":{"mod":"workbench-notes","props":{"part":"tools"}}}
  ]} and
  .children[2].content.pane.header.content == {"mod":"workbench-pane","props":{"custom":true}} and
  .children[2].floating == [{"id":"original"},{"id":"stickies","edge":"right","align":"start",
    "content":{"mod":"workbench-notes","props":{"part":"stickies"}}}] and
  .children[3].divider == {"width":1,"color":"border"} and
  .children[3].children == [
    {"id":"checks","type":"block","hidden":true,"content":{"mod":"workbench-checks"}},
    {"id":"panel-body","type":"stack","active":"files","children":[
      {"id":"files","content":{"mod":"workbench-files","props":{"custom":1}}},{"id":"changes","content":{"mod":"workbench-changes"}},
      {"id":"other","content":{"mod":"other"}},
      {"id":"sharpen","type":"block","content":{"mod":"workbench-sharpen"}},
      {"id":"visuals","type":"block","content":{"mod":"workbench-visuals"}},
      {"id":"sources","type":"block","content":{"mod":"workbench-sources"}},
      {"id":"connections","type":"block","content":{"mod":"workbench-connections"}}
    ]}
  ] and
  .children[4] == {"id":"rail","type":"block","size":{"px":36},"content":{"mod":"workbench-notes","props":{"part":"rail"}}} and
  .terminal_menu == "workbench-tabs" and .link_handlers == ["workbench-editor"]' > /dev/null
jq '.terminal_menu = "mine"' <<< "$layout" | transform | jq -e '.terminal_menu == "mine"' > /dev/null
# The user's own handlers stay and go first.
jq '.link_handlers = ["workbench-editor", "mine"]' <<< "$layout" | transform | jq -e '.link_handlers == ["mine", "workbench-editor"]' > /dev/null
for change in empty '., .' 'del(.children[0].children[0])' 'del(.children[0].children[1])' \
  'del(.children[0].children[2])' '.children[0].children[0].content.props.part = "other"' \
  '.children += [{"id":"sidebar-footer"}]' '.children += [.children[1]]' \
  '.children[2].content.tab = "other"' 'del(.children[2].content.pane.header)' \
  'del(.children[3].children[0].children[1])' '.children += [{"id":"panel"}]' \
  '.children[3].children[0].children += [.children[3].children[0].children[0]]' \
  'del(.children[4])' '.children[4].children += [{"id":"keep"}]' '.children += [.children[4]]' \
  '.children += [{"id":"rail"}]' '.children += [{"id":"sharpen"}]' \
  '.children += [{"id":"checks"}]' '.children += [{"id":"visuals"}]' '.children += [{"id":"sources"}]' '.children += [{"id":"connections"}]' \
  '.children += [{"id":"workbench-vitals"}]' '.children += [{"id":"repo-tools"}]' \
  '.children += [{"id":"workbench-tabs"}]' '.children += [{"id":"notes"}]' '.children += [{"id":"stickies"}]'; do
  invalid=$(jq "$change" <<< "$layout")
  if transform <<< "$invalid" > /dev/null 2>&1; then
    echo "accepted invalid layout for $change" >&2
    exit 1
  fi
done

# Check exactly the copies each mod will see, including its local imports.
source herdr-app/package.sh
tmp=$(mktemp -d "${TMPDIR:-/tmp}/check.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
stage_file() {
  local dest="$tmp/$2"
  [[ -f "$1" && ! -L "$1" && ! -e "$dest" ]] || { echo "bad package entry: $1 -> $2" >&2; exit 1; }
  mkdir -p "${dest%/*}"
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
assert files(root / "bin") == files(Path("workbench-cli/helpers")) | {"workbench.jq"}
assert files(root / "skills") == {file for file in files(Path("skills")) if not file.startswith("run-herdr-app/")}
assert files(root / "roles") == files(Path("roles"))
assert files(root / "config/herdr-core/templates") == files(Path("herdr-core/templates"))

mods = root / "herdr-app/mods"
shared = Path("herdr-app/shared").resolve()
used = set()
for manifest in Path("herdr-app/mods").glob("*/mod.json"):
    src = manifest.parent.resolve()
    dest = mods / ("workbench-" + src.name.removeprefix("repo-"))
    # Its own files, and each shared module that they import, also through another one.
    pending = [src / file for file in files(src)]
    needed = {}
    while pending:
        file = pending.pop()
        name = str(file.relative_to(src)) if file.is_relative_to(src) else file.name
        if name in needed:
            assert needed[name] == file, (dest, needed[name], file)
            continue
        needed[name] = file
        if file.suffix != ".js":
            continue
        source = file.read_text()
        for ref in re.findall(r"""["'](\.\.?/[^"']+\.js)["']""", source):
            other = (file.parent / ref).resolve()
            assert other.parent in (src, shared), f"{file} imports {ref}. Move what two mods need to herdr-app/shared."
            pending.append(other)
        for asset in re.findall(r"mods/(workbench-[\w/-]+\.svg)", source):
            assert (mods / asset).is_file(), (file, asset)
        for ref in re.findall(r"""["'](\.\.?/[^"']+\.js)["']""", (dest / name).read_text()):
            assert (dest / ref).is_file() and ref.startswith("./"), (dest / name, ref)
    assert files(dest) - {"LICENSE"} == set(needed) - {"LICENSE"}, (dest, files(dest) ^ set(needed))
    used |= {file.name for file in needed.values() if file.parent == shared}
assert files(shared) - {"LICENSE"} == used, files(shared) ^ used
PY

if ! command -v herdr-app > /dev/null; then
  echo "Skipped mod load checks because herdr-app is unavailable."
  exit 0
fi

for dest in "$tmp"/herdr-app/mods/workbench-*; do
  HOME="$tmp" HERDR_APP_HOME="$tmp/herdr-app" XDG_CONFIG_HOME="$tmp/config" XDG_STATE_HOME="$tmp/state" herdr-app check "$dest"
done
