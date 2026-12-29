#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
# The default TMPDIR of macOS is too long for the socket of Herdr.
tmp=$(mktemp -d /tmp/install.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home & team" PATH="$tmp/bin:$PATH" TMPDIR="$tmp"
export WORKBENCH_ROOT="$HOME/work bench" CARGO_BUILD_TARGET=other
root=$WORKBENCH_ROOT
bin="$root/bin"
app="$root/herdr-app"
fixture="$tmp/checkout"
mkdir -p "$HOME" "$tmp/bin" "$fixture/workbench-cli"
cp "$repo/install.sh" "$fixture/"
cp "$repo/LICENSE" "$fixture/"
mkdir -p "$fixture/workbench-cli/assets"
cp "$repo/workbench-cli/assets/LICENSE-LobeHub.txt" "$fixture/workbench-cli/assets/"
cp -R "$repo/herdr-app" "$repo/herdr-core" "$repo/bin" "$repo/skills" "$repo/roles" "$fixture/"
cp -R "$repo/workbench-cli/helpers" "$fixture/workbench-cli/"
touch "$fixture/herdr-app/mods/vitals/private" "$fixture/workbench-cli/helpers/private" \
  "$fixture/herdr-app/mods/repo-files/icons/private.svg" "$fixture/skills/demo/private"

# Never use a real build, desktop or provider in this fixture.
for tool in hc herdr-app rg zsh git; do ln -s /usr/bin/false "$tmp/bin/$tool"; done
printf '%s\n' '#!/bin/sh' 'echo 0.71.0' > "$tmp/bin/fzf"
chmod +x "$tmp/bin/fzf"
# With build.target configured, Cargo leaves the old target/release untouched.
cat > "$tmp/bin/rustc" << 'BASH'
#!/usr/bin/env bash
set -eu
[[ $1 == -vV ]]
[[ $BUILD != no-host ]] || exit 0
echo 'host: aarch64-apple-darwin'
BASH
cat > "$tmp/bin/cargo" << 'BASH'
#!/usr/bin/env bash
set -eu
[[ ${CARGO_BUILD_TARGET-unset} == unset && $PWD == */checkout/workbench-cli ]]
[[ " $* " == *" --locked "* && " $* " == *" --release "* && " $* " == *" --target-dir target "* ]]
[[ $BUILD != build-fail ]] || exit 1
release=target/configured/release
if [[ " $* " == *" --target aarch64-apple-darwin "* ]]; then release=target/aarch64-apple-darwin/release; fi
mkdir -p "$release"
cat > "$release/workbench" << 'SH'
#!/usr/bin/env bash
set -eu
[[ $1 == --init-root && ! -L $WORKBENCH_ROOT ]]
mkdir -p "$WORKBENCH_ROOT"
echo "$WORKBENCH_ROOT"
SH
chmod +x "$release/workbench"
[[ $BUILD != incomplete ]] || exit 0
echo "$BUILD" > "$release/workbench-render"
chmod +x "$release/workbench-render"
[[ $BUILD != missing-search ]] || exit 0
echo search > "$release/workbench-search"
[[ $BUILD != nonexec-search ]] || exit 0
chmod +x "$release/workbench-search"
if [[ $BUILD == conflict ]]; then echo edited > "$WORKBENCH_ROOT/bin/workbench.jq"; fi
BASH
chmod +x "$tmp/bin"/{cargo,rustc}

apply() {
  local build=$1
  shift
  BUILD="$build" "$fixture/install.sh" "$@" > "$tmp/log" 2>&1
}

fail() {
  echo "$1" >&2
  cat "$tmp/log" >&2
  exit 1
}

reject() {
  if apply "$@"; then fail "unexpected success for $*"; fi
}

apply no-host -n || fail 'preview needed Rust'
[[ ! -e "$fixture/workbench-cli/target" ]] || fail 'preview ran cargo'
for file in bin/{scratch,workbench-setup.py,workbench,workbench-core,workbench-search,workbench-render,.workbench-install,workbench.jq,workbench-shell.zsh} \
  bin/{agent-stats,workbench-handoff,workbench-insights,workbench-recovery,workbench-sharpen}.py \
  skills/{demo,plan-work,sharpen-prompt,ship-check,triage,verify-app,verify-recipe}/{SKILL.md,agents/openai.yaml} \
  skills/sharpen-prompt/{references/session.md,scripts/session.py} skills/{demo/scripts/visuals,verify-recipe/scripts/recipe}.py \
  skills/plan-work/{references/epic.md,scripts/plan.py} skills/workbench/{SKILL.md,references/recovery.md,scripts/herd.py} \
  roles/{worker,reviewer,limits}.md config/herdr-core/templates/{claude,codex,agy,grok}-{worker,reviewer}.md \
  herdr-app/mods/workbench-{spaces,start,finish,confirm,git,notes,agents,vitals,accounts}/main.js \
  herdr-app/mods/workbench-{changes,checks,editor,files,menu,pane,prompt-insights,sharpen,tabs,visuals}/main.js \
  herdr-app/mods/workbench-spaces/{git.js,icons/users.svg,icons/LICENSE} \
  herdr-app/mods/workbench-files/icons/{LICENSE,rust.svg} \
  herdr-app/mods/workbench-{agents,changes,confirm,editor,files,menu,pane,tabs}/LICENSE \
  herdr-app/mods/workbench-notes/sticky-note.svg; do
  grep -Fxq "install <workbench root>/$file" "$tmp/log" || fail "preview omitted $file"
done
reject normal --unknown
long="$tmp/$(printf 'x%.0s' {1..80})"
WORKBENCH_ROOT=$long reject normal
grep -Fq 'is too long for the socket' "$tmp/log" || fail 'accepted a root that is too long for a socket'
rm -rf "$long" "$fixture/workbench-cli/target"
reject no-host
reject build-fail
reject incomplete
reject missing-search
reject nonexec-search
[[ ! -e "$bin" && ! -e "$app" ]] || fail 'failed build installed files'
mkdir -p "$fixture/workbench-cli/target/release"
echo stale > "$fixture/workbench-cli/target/release/workbench-render"
mkdir -p "$bin"
echo original > "$bin/workbench"
reject normal
[[ $(< "$bin/workbench") == original ]] || fail 'overwrote an unmanaged command'
mv "$bin" "$tmp/other"
mv "$root" "$tmp/empty"
ln -s "$tmp/empty" "$root"
reject normal
unlink "$root"
mkdir -m 700 "$root"
mkdir -p "$app/mods/workbench-start"
echo original > "$app/mods/workbench-start/main.js"
reject normal
[[ $(< "$app/mods/workbench-start/main.js") == original && ! -e "$bin" ]] || fail 'overwrote an unmanaged mod'
mv "$app" "$tmp/unmanaged-mod"

apply normal || fail 'initial install failed'
[[ -z $(find "$root" ! -type l ! -perm 700 ! -perm 600) ]] || fail 'new Workbench files are not private'
for exe in workbench workbench-{core,search,render,editor}; do [[ -x "$bin/$exe" ]] || fail "$exe is not executable"; done
cmp "$bin/workbench" "$repo/bin/workbench"
core="$root/config/herdr-core/config.toml"
[[ -d "$root/run" && $(< "$core") == "socket = \"$root/run/hc.sock\"" ]] || fail 'the core has no short socket'
cmp "$bin/workbench-core" "$fixture/workbench-cli/target/aarch64-apple-darwin/release/workbench"
cmp "$bin/workbench-search" "$fixture/workbench-cli/target/aarch64-apple-darwin/release/workbench-search"
cmp "$bin/workbench-render" "$fixture/workbench-cli/target/aarch64-apple-darwin/release/workbench-render"
cmp "$bin/workbench.jq" "$repo/herdr-app/layouts/workbench.jq"
cmp "$root/LICENSE" "$repo/LICENSE"
cmp "$root/LICENSE-LobeHub.txt" "$repo/workbench-cli/assets/LICENSE-LobeHub.txt"
for source in "$repo"/workbench-cli/helpers/workbench-{accounts,data,discovery,keys,render,sessions,shell,usage}.zsh \
  "$repo"/workbench-cli/helpers/{agent-stats,workbench-{agy,codex,insights,limits,recovery,sharpen}}.py; do
  cmp "$source" "$bin/${source##*/}"
done
for file in {demo,plan-work,sharpen-prompt,ship-check,triage,verify-app,verify-recipe}/{SKILL.md,agents/openai.yaml} \
  sharpen-prompt/{references/session.md,scripts/session.py} demo/scripts/visuals.py verify-recipe/scripts/recipe.py \
  plan-work/{references/epic.md,scripts/plan.py}; do
  cmp "$repo/skills/$file" "$root/skills/$file"
done
cmp "$repo/skills/workbench/scripts/herd.py" "$root/skills/workbench/scripts/herd.py"
cmp "$repo/bin/scratch" "$bin/scratch"
made="$(TMPDIR="$tmp/" "$bin/scratch" slash)"
[[ -d "$made" && "$made" != *//* ]] || fail "scratch keeps a double slash: $made"
cmp "$repo/roles/worker.md" "$root/roles/worker.md"
cmp "$repo/herdr-core/templates/agy-worker.md" "$root/config/herdr-core/templates/agy-worker.md"
[[ -f "$root/setup/claude.json" && -f "$root/setup/claude/skills/workbench/SKILL.md" ]] || fail 'the install built no setup'
for mod in repo-{spaces,start,finish,confirm,git,notes,agents,changes,checks,editor,files,menu,pane,sharpen,tabs,visuals} \
  vitals accounts prompt-insights; do
  dest="$app/mods/workbench-${mod#repo-}"
  cmp "$repo/herdr-app/mods/$mod/mod.json" "$dest/mod.json"
  for source in "$repo/herdr-app/mods/$mod/"*.js; do
    sed -E 's@\.\./\.\./shared/@./@g' "$source" | cmp - "$dest/${source##*/}"
  done
done
for mod in spaces files; do
  for source in "$repo"/herdr-app/mods/repo-"$mod"/icons/{LICENSE,*.svg}; do
    cmp "$source" "$app/mods/workbench-$mod/icons/${source##*/}"
  done
done
cmp "$repo/herdr-app/shared/paths.js" "$app/mods/workbench-agents/paths.js"
cmp "$repo/herdr-app/mods/repo-notes/sticky-note.svg" "$app/mods/workbench-notes/sticky-note.svg"
cmp "$repo/herdr-app/shared/accounts.js" "$app/mods/workbench-prompt-insights/accounts.js"
cmp "$repo/herdr-app/shared/icons-data.js" "$app/mods/workbench-pane/icons-data.js"
for mod in agents changes confirm editor files menu pane tabs; do
  cmp "$repo/herdr-app/mods/repo-$mod/LICENSE" "$app/mods/workbench-$mod/LICENSE"
done
for path in "$bin/private" "$app"/{settings.json,layouts,mods/workbench-vitals/private,mods/workbench-files/icons/private.svg} \
  "$root"/skills/{demo/private,run-herdr-app}; do
  [[ ! -e "$path" && ! -L "$path" ]] || fail "unexpected install at $path"
done
echo other > "$bin/cs"
apply normal || fail 'repeat install failed'
[[ $(< "$bin/cs") == other && ! -e "$bin/workbench.bak" ]] || fail 'repeat install changed files'

# The user's own projects folder stays the choice for later installs.
reject normal --projects relative
reject normal --projects "$tmp/missing"
code="$tmp/my \"code\" & more"
mkdir "$code"
code=$(cd "$code" && pwd -P)
apply normal --projects "$code" || fail 'install with a projects folder failed'
for _ in 1 2; do
  [[ $(jq -r .projects "$root/setup.json") == "$code" && -z $(find "$root/setup.json" ! -perm 600) ]] || fail 'lost the projects folder'
  grep -Fxq "const PROJECTS = $(jq .projects "$root/setup.json");" "$app/mods/workbench-spaces/paths.js" || fail 'the mods read another folder'
  apply normal || fail 'repeat install with a projects folder failed'
done
mkdir -p "$tmp/profile"
echo 'My rule.' > "$tmp/profile/rules.md"
apply normal --profile "$tmp/profile" || fail 'install with a profile failed'
[[ $(jq -r .projects "$root/setup.json") == "$code" ]] || fail 'the profile replaced the projects folder'
grep -Fxq 'My rule.' "$root/setup/claude/rules.md" || fail 'the setup has no rules'
[[ $(ls "$tmp/profile") == rules.md ]] || fail 'the install wrote in the profile'
[[ -z $(ls -A "$code") ]] || fail 'the install wrote in the projects folder'
echo '{"projects": 1}' > "$root/setup.json"
reject normal
rm "$root/setup.json"
echo 'detach_key = "ctrl+]"' > "$core"
apply normal || fail 'install without a projects folder failed'
[[ $(< "$core") == "socket = \"$root/run/hc.sock\""$'\n''detach_key = "ctrl+]"' ]] || fail 'lost the core config of the user'
echo 'socket = "/tmp/own.sock"' > "$core"
apply normal || fail 'install with an own socket failed'
[[ $(< "$core") == 'socket = "/tmp/own.sock"' ]] || fail 'replaced the socket of the user'
cmp "$repo/herdr-app/shared/paths.js" "$app/mods/workbench-agents/paths.js"
[[ $(< "$core.bak") == 'detach_key = "ctrl+]"' ]] || fail 'kept no copy of the core config'

# The text of a terminal comes back after a restart only on request.
! grep -q restore_screen "$core" || fail 'turned on the text of terminals without the option'
printf '%s\n' '[table]' 'a = 1' > "$core"
apply normal --restore-text || fail 'install with the text of terminals failed'
[[ $(< "$core") == $'restore_screen = true\n'"socket = \"$root/run/hc.sock\""$'\n[table]\na = 1' ]] || fail 'did not turn on the text of terminals'
apply normal --restore-text || fail 'a second install with the text of terminals failed'
[[ $(grep -c restore_screen "$core") == 1 ]] || fail 'repeated the line for the text of terminals'
# This second change of the core config keeps its own copy, which is not part of the update below.
rm "$core.bak.1"

# An update that stops halfway can run again.
cp "$bin/.workbench-install" "$tmp/finished"
chmod a-w "$root/roles"
echo '# half' >> "$fixture/workbench-cli/helpers/workbench-setup.py"
echo '# half' >> "$fixture/roles/worker.md"
if [[ $(id -u) != 0 ]]; then reject normal; fi
chmod u+w "$root/roles"
apply normal || fail 'could not finish an update that stopped halfway'
[[ $(sort -u "$bin/.workbench-install" | wc -l) == "$(sort -u "$tmp/finished" | wc -l)" ]] || fail 'the record kept old entries'

cp "$bin/workbench.jq" "$tmp/good"
mv "$app/mods/workbench-vitals" "$tmp/vitals"
ln -s "$tmp/vitals" "$app/mods/workbench-vitals"
reject update
unlink "$app/mods/workbench-vitals"
mv "$tmp/vitals" "$app/mods/workbench-vitals"
mv "$app/mods/workbench-spaces/icons" "$tmp/icons"
ln -s "$tmp/icons" "$app/mods/workbench-spaces/icons"
reject update
unlink "$app/mods/workbench-spaces/icons"
mv "$tmp/icons" "$app/mods/workbench-spaces/icons"
cp "$app/mods/workbench-agents/model.js" "$tmp/model.js"
echo edited > "$app/mods/workbench-agents/model.js"
reject update
[[ $(< "$app/mods/workbench-agents/model.js") == edited ]] || fail 'overwrote an edited module'
mv "$tmp/model.js" "$app/mods/workbench-agents/model.js"
reject conflict
[[ $(< "$bin/workbench.jq") == edited && $(< "$bin/workbench-render") == normal ]] || fail 'missed a conflict during the build'
reject update
[[ $(< "$bin/workbench.jq") == edited && $(< "$bin/workbench-render") == normal ]] || fail 'overwrote a local edit'
cp "$tmp/good" "$bin/workbench.jq"
mv "$bin/workbench.jq" "$tmp/original"
ln -s "$tmp/original" "$bin/workbench.jq"
reject update
[[ -L "$bin/workbench.jq" && $(< "$bin/workbench-render") == normal ]] || fail 'failed update changed the install'
cmp "$tmp/good" "$bin/workbench.jq"
unlink "$bin/workbench.jq"
mv "$tmp/original" "$bin/workbench.jq"
echo '# updated' >> "$fixture/herdr-app/layouts/workbench.jq"
cp "$bin/.workbench-install" "$tmp/previous"
apply update || fail 'update failed'
cmp "$bin/workbench.jq" "$fixture/herdr-app/layouts/workbench.jq"
[[ $(< "$bin/workbench-render") == update ]] || fail 'failed to update the command'
[[ -z $(find "$root" -name '*.bak*' ! -path "$core.bak") ]] || fail 'an update left old versions'

# An interrupted update can leave several files ahead of the installation record.
mv "$bin/.workbench-install" "$tmp/record"
ln -s "$tmp/record" "$bin/.workbench-install"
reject normal
unlink "$bin/.workbench-install"
echo personal > "$bin/.workbench-install"
reject normal
mv "$bin/.workbench-install" "$tmp/unknown"
cp "$tmp/previous" "$bin/.workbench-install"
reject normal
for file in "$bin/workbench-render" "$bin/workbench.jq"; do
  grep -Fq "refusing to replace $file" "$tmp/log" || fail "did not identify $file for recovery"
  mv "$file" "$tmp/${file##*/}"
done
grep -Fq 'Move' "$tmp/log" || fail 'missing recovery instructions'
apply update || fail 'failed to recover from an interrupted install'
cmp "$bin/workbench-render" "$tmp/workbench-render"
cmp "$bin/workbench.jq" "$tmp/workbench.jq"
[[ $(find "$HOME" -mindepth 1 -maxdepth 1) == "$root" ]] || fail 'wrote outside Workbench'

"$bin/workbench" --help > "$tmp/help"
for mode in $(grep -oE '\["--[a-z-]+"' "$repo/workbench-cli/src/bin/workbench/cli.rs" | tr -d '["' | sort -u); do
  case $mode in --account-helper | --sessions-batch | --recovery-accounts | --toml) continue ;; esac
  grep -Fq -- "$mode" "$tmp/help" || fail "--help omits $mode"
done
