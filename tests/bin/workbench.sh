#!/usr/bin/env bash
# Check the help of the launcher, its login item and a complete desktop launch with a fake Herdr.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/desktop.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
# The launcher resolves its folder even when TMPDIR is a link or ends in /.
tmp=$(cd "$tmp" && pwd -P)
export HOME="$tmp/home & team"
root="$HOME/work bench"
bin="$root/bin"
app="$root/herdr-app"
mkdir -p "$bin" "$tmp/fakes"

bin/workbench --help > "$tmp/help"
for mode in $(grep -oE '\["--[a-z-]+"' workbench-cli/src/bin/workbench/cli.rs | tr -d '["' | sort -u); do
  # Only other programs of Workbench use these.
  case $mode in --account-helper | --init-root | --sessions-batch | --recovery-accounts | --folder-accounts | --toml) continue ;; esac
  grep -Fq -- "$mode" "$tmp/help" || { echo "--help omits $mode" >&2 && exit 1; }
done

chmod 700 "$root"
cp bin/workbench herdr-app/layouts/workbench.jq "$bin/"
cat > "$bin/workbench-core" << 'BASH'
#!/usr/bin/env bash
set -eu
[[ "$WORKBENCH_ROOT" == "$HOME/work bench" ]] || exit 1
[[ "$HERDR_APP_HOME" == "$WORKBENCH_ROOT/herdr-app" ]] || exit 1
case "$*" in
  --root) echo "$WORKBENCH_ROOT" ;;
  '--list imports') echo claude-team ;;
  *) exit 3 ;;
esac
BASH
cat > "$tmp/fakes/herdr-app" << 'BASH'
#!/usr/bin/env bash
set -eu
[[ "$HERDR_APP_HOME" == "$HOME/work bench/herdr-app" ]] || exit 1
[[ "$XDG_CONFIG_HOME" == "$WORKBENCH_ROOT/config" ]] || exit 1
[[ "$XDG_STATE_HOME" == "$WORKBENCH_ROOT/state" ]] || exit 1
[[ -z ${HC_TERMINAL_ID-}${HERD_TASK-} ]] || exit 1 # of another Herdr
cd "$HERDR_APP_HOME"
case "${1:-start}" in
  start)
    mkdir -p layouts
    cat > layouts/main.json << 'JSON'
{"type":"row","children":[
  {"id":"sidebar","type":"column","children":[
    {"id":"sidebar-top","type":"block","content":{"mod":"sheet-side","props":{"part":"top"}}},
    {"id":"spaces","content":{"mod":"sheet-side","props":{"part":"spaces"}}},
    {"id":"agents","content":{"mod":"sheet-side","props":{"part":"agents"}}},
    {"id":"sidebar-footer"}
  ]},
  {"id":"tabs","type":"block","size":{"px":32},"content":{"mod":"sheet-tabs"}},
  {"id":"main","type":"block","content":{"tab":"active","pane":{"header":{"content":{"mod":"sheet-pane"}}}}},
  {"id":"panel","children":[{"id":"panel-body","type":"stack","children":[
    {"id":"files","content":{"mod":"files"}},{"id":"changes","content":{"mod":"changes"}}
  ]}]},
  {"id":"sheet-right-margin","type":"row","size":{"px":8},"children":[]}
]}
JSON
    ;;
  status) test -f layouts/main.json ;;
  do)
    [[ $2 == layout.switch && $3 == '{"name":"workbench"}' ]] || exit 1
    jq -e '.children[0].children[1].content == {"mod":"workbench-spaces","props":{"part":"bar"}} and (.children[1].children
      | .[0].children[0].content == {"mod":"workbench-spaces","props":{"part":"top"}}
      and .[0].children[1].children[0].content.mod == "workbench-spaces" and .[0].children[2].content.mod == "workbench-agents"
      and .[1].children[0].content.mod == "workbench-tabs"
      and .[2].content.pane.header.content.mod == "workbench-pane"
      and .[2].floating[0].content.mod == "workbench-notes"
      and .[3].children[0].content.mod == "workbench-checks"
      and .[4].id == "rail")' layouts/workbench.json > /dev/null
    touch switched
    ;;
  *) exit 2 ;;
esac
BASH
chmod +x "$bin/workbench-core" "$tmp/fakes/herdr-app"
export PATH="$tmp/fakes:$PATH"
unset WORKBENCH_ROOT
export HC_TERMINAL_ID=t9 HERD_TASK=other
export HERDR_APP_HOME="$HOME/unrelated"
PATH=".:relative:$PATH" "$bin/workbench" --login-plist | python3 -IS -c '
import plistlib, sys
job = plistlib.loads(sys.stdin.buffer.read())
assert job["ProgramArguments"] == [sys.argv[1], "--desktop"]
assert job["LimitLoadToSessionType"] == "Aqua" and job["RunAtLoad"] and job["AbandonProcessGroup"]
paths = job["EnvironmentVariables"]["PATH"].split(":")
assert paths[0] == sys.argv[2] and all(path.startswith("/") for path in paths)
' "$bin/workbench" "$tmp/fakes"
[[ ! -e $app && ! -e "$HOME/Library" ]] || exit 1
if "$bin/workbench" --login-plist extra > "$tmp/output" 2>&1; then exit 1; fi
[[ $("$bin/workbench" --root) == "$root" ]] || exit 1
# The window gets the user's own entries, but not those of another Herdr or a link to nothing.
user="$tmp/user"
mkdir -p "$user"/config/{gh,herdr-core} "$user"/data/{mise,atuin} "$user/state" "$root"/data/atuin "$root/config"
ln -s "$user/gone" "$root/config/gone"
export XDG_CONFIG_HOME="$user/config" XDG_DATA_HOME="$user/data" XDG_STATE_HOME="$user/state"
"$bin/workbench" --desktop > "$tmp/output"
[[ $(readlink "$root/config/gh") == "$user/config/gh" && $(readlink "$root/data/mise") == "$user/data/mise" ]] || exit 1
[[ ! -e "$root/config/herdr-core" && ! -L "$root/config/gone" && ! -L "$root/data/atuin" ]] || exit 1
[[ -f "$app/switched" && $(find "$HOME" -mindepth 1 -maxdepth 1) == "$root" ]] || exit 1
grep -q -- '--import claude-team' "$tmp/output"
mv "$app/settings.json" "$tmp/settings"
mkfifo "$app/settings.json"
if "$bin/workbench" --desktop > "$tmp/output" 2>&1; then exit 1; fi
grep -q 'settings.json' "$tmp/output"
unlink "$app/settings.json"
mv "$tmp/settings" "$app/settings.json"
echo '{"title":"keep"}' > "$app/layouts/workbench.json"
echo 'older' > "$app/layouts/workbench.json.bak"
"$bin/workbench" --desktop > "$tmp/output"
grep -qx 'older' "$app/layouts/workbench.json.bak"
grep -q 'keep' "$app/layouts/workbench.json.bak.1"
cp "$app/layouts/workbench.json" "$tmp/previous"
cp "$app/layouts/main.json" "$tmp/stock"
cat "$tmp/stock" >> "$app/layouts/main.json"
if "$bin/workbench" --desktop > "$tmp/output" 2>&1; then exit 1; fi
cmp "$tmp/previous" "$app/layouts/workbench.json"
echo '{}' > "$app/layouts/main.json"
if "$bin/workbench" --desktop > "$tmp/output" 2>&1; then exit 1; fi
cmp "$tmp/previous" "$app/layouts/workbench.json"
mv "$app/layouts" "$tmp/external"
ln -s "$tmp/external" "$app/layouts"
if "$bin/workbench" --desktop > "$tmp/output" 2>&1; then exit 1; fi
grep -q 'unexpected link' "$tmp/output"
echo 'Desktop uses only the selected root and offers an explicit import.'
