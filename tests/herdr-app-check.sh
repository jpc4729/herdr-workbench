#!/usr/bin/env bash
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
      {"id":"sources","type":"block","content":{"mod":"workbench-sources"}}
    ]}
  ] and
  .children[4] == {"id":"rail","type":"block","size":{"px":36},"content":{"mod":"workbench-notes","props":{"part":"rail"}}}' > /dev/null
for change in empty '., .' 'del(.children[0].children[0])' 'del(.children[0].children[1])' \
  'del(.children[0].children[2])' '.children[0].children[0].content.props.part = "other"' \
  '.children += [{"id":"sidebar-footer"}]' '.children += [.children[1]]' \
  '.children[2].content.tab = "other"' 'del(.children[2].content.pane.header)' \
  'del(.children[3].children[0].children[1])' '.children += [{"id":"panel"}]' \
  '.children[3].children[0].children += [.children[3].children[0].children[0]]' \
  'del(.children[4])' '.children[4].children += [{"id":"keep"}]' '.children += [.children[4]]' \
  '.children += [{"id":"rail"}]' '.children += [{"id":"sharpen"}]' \
  '.children += [{"id":"checks"}]' '.children += [{"id":"visuals"}]' '.children += [{"id":"sources"}]' \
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
cmp herdr-app/layouts/workbench.jq "$tmp/bin/workbench.jq"
python3 -IS - "$tmp" << 'PY'
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
for helper in ("agent-stats.py", *(f"workbench-{name}.py" for name in ("agy", "codex", "insights", "limits", "recovery", "setup", "sharpen", "sources")),
               *(f"workbench-{name}.zsh" for name in ("accounts", "data", "discovery", "keys", "render", "sessions", "shell", "usage"))):
    assert (root / "bin" / helper).read_bytes() == (Path("workbench-cli/helpers") / helper).read_bytes()
for skill in ("demo", "plan-work", "sharpen-prompt", "ship-check", "triage", "verify-app", "verify-recipe", "workbench"):
    files = ["SKILL.md", "agents/openai.yaml"]
    if skill == "plan-work":
        files.extend(["scripts/plan.py", "references/epic.md"])
    if skill == "demo":
        files.append("scripts/visuals.py")
    if skill == "verify-recipe":
        files.append("scripts/recipe.py")
    if skill == "sharpen-prompt":
        files.extend(["scripts/session.py", "references/session.md"])
    if skill == "workbench":
        files.extend(["scripts/herd.py", "references/recovery.md"])
    for file in files:
        assert (root / "skills" / skill / file).read_bytes() == (Path("skills/my-skills") / skill / file).read_bytes()
for file in Path("roles").glob("*.md"):
    assert (root / "roles" / file.name).read_bytes() == file.read_bytes()
for file in Path("herdr-core/templates").glob("*.md"):
    assert (root / "config/herdr-core/templates" / file.name).read_bytes() == file.read_bytes()

mods = root / "herdr-app/mods"
for manifest in Path("herdr-app/mods").glob("*/mod.json"):
    src = manifest.parent.resolve()
    dest = mods / ("workbench-" + src.name.removeprefix("repo-"))
    for pattern in ("mod.json", "*.svg", "LICENSE", "icons/*.svg", "icons/LICENSE"):
        for file in src.glob(pattern):
            copy = dest / file.relative_to(src)
            assert copy.read_bytes() == file.read_bytes(), copy
    # Resolve each import from its original folder, including imports of shared files.
    pending = list(src.glob("*.js"))
    seen = {}
    while pending:
        file = pending.pop()
        if file.name in seen:
            assert seen[file.name] == file, (dest, seen[file.name], file)
            continue
        seen[file.name] = file
        data = file.read_bytes()
        for ref in re.findall(rb"""["'](\.\.?/[^"']+\.js)["']""", data):
            dependency = (file.parent / ref.decode()).resolve()
            pending.append(dependency)
            data = data.replace(ref, b"./" + dependency.name.encode())
        copy = dest / file.name
        assert copy.read_bytes() == data, copy
        for asset in re.findall(rb"mods/(workbench-[\w/-]+\.svg)", data):
            assert (mods / asset.decode()).is_file(), (copy, asset)
    assert {file.name for file in dest.glob("*.js")} == set(seen), dest
PY
if [[ ${1-} == --unit ]]; then exit 0; fi

for script in tests/herdr-app-*.mjs; do
  node "$script"
done

if ! command -v herdr-app > /dev/null; then
  echo "Skipped mod load checks because herdr-app is unavailable."
  exit 0
fi

for dest in "$tmp"/herdr-app/mods/workbench-*; do
  HOME="$tmp" HERDR_APP_HOME="$tmp/herdr-app" XDG_CONFIG_HOME="$tmp/config" XDG_STATE_HOME="$tmp/state" herdr-app check "$dest"
done
