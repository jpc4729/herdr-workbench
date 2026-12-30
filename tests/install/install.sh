#!/usr/bin/env bash
# Install into a temporary folder with fake build tools: a new install, an update and each refusal.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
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
cp "$repo"/{install.sh,package.sh,LICENSE} "$fixture/"
mkdir -p "$fixture/workbench-cli/assets"
cp "$repo/workbench-cli/assets/LICENSE-LobeHub.txt" "$fixture/workbench-cli/assets/"
cp -R "$repo/herdr-app" "$repo/herdr-core" "$repo/bin" "$repo/skills" "$repo/roles" "$repo/rules" "$fixture/"
cp -R "$repo"/workbench-cli/{helpers,themes} "$fixture/workbench-cli/"
touch "$fixture/herdr-app/mods/vitals/private" "$fixture/workbench-cli/helpers/private" \
  "$fixture/herdr-app/mods/files/icons/private.svg" "$fixture/skills/artifact/private"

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
echo "$WORKBENCH_VERSION" > "$release/version"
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
sed -n 's@^install <workbench root>/@@p' "$tmp/log" | sort > "$tmp/preview"
reject normal --unknown
long="$tmp/$(printf 'x%.0s' {1..80})"
WORKBENCH_ROOT=$long reject normal
grep -Fq 'is too long for the socket' "$tmp/log" || fail 'accepted a root that is too long for a socket'
for bad in '' relative; do
  WORKBENCH_ROOT=$bad reject normal
  grep -Fq 'must be an absolute path' "$tmp/log" || fail "accepted the root '$bad'"
done
if env -u WORKBENCH_ROOT XDG_DATA_HOME="$long" BUILD=normal "$fixture/install.sh" > "$tmp/log" 2>&1; then fail 'accepted a long data folder'; fi
grep -Fq "$long/herdr-workbench is too long" "$tmp/log" || fail 'did not check the default root'
[[ ! -e "$long" && ! -e "$fixture/workbench-cli/target" ]] || fail 'built or made a folder before it checked the root'
mv "$tmp/bin/herdr-app" "$tmp/bin/hc" "$tmp/"
PATH="$tmp/bin:/usr/bin:/bin" reject normal
grep -Fq 'missing herdr-app hc.' "$tmp/log" || fail 'did not name all missing tools at once'
mv "$tmp/herdr-app" "$tmp/hc" "$tmp/bin/"
ln -s /usr/bin/false "$tmp/bin/cc"
reject normal
grep -Fq 'missing cc.' "$tmp/log" || fail 'accepted a compiler that does not run'
rm "$tmp/bin/cc"
for build in no-host build-fail incomplete missing-search nonexec-search; do reject "$build"; done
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
for exe in workbench workbench-{core,search,render,editor,statusline}; do [[ -x "$bin/$exe" ]] || fail "$exe is not executable"; done
core="$root/config/herdr-core/config.toml"
[[ -d "$root/run" && $(< "$core") == "socket = \"$root/run/hc.sock\"" ]] || fail 'the core has no short socket'
for name in core search render; do
  cmp "$bin/workbench-$name" "$fixture/workbench-cli/target/aarch64-apple-darwin/release/workbench$([[ $name == core ]] || echo "-$name")"
done
# The preview, the record and the installed files agree, and nothing else came from the checkout.
{ sed 1d "$bin/.workbench-install" | cut -d' ' -f3- && echo bin/.workbench-install; } | sort | cmp - "$tmp/preview"
source "$fixture/package.sh"
compare() {
  if [[ $1 == *.js ]]; then package_js "$fixture/$1" | cmp - "$root/$2"; else cmp "$fixture/$1" "$root/$2"; fi
}
package_files compare
[[ -z $(find "$root" -name 'private*') ]] || fail 'installed a file that is not in the list'
[[ -f "$root/setup/claude.json" && -f "$root/setup/claude/skills/workbench/SKILL.md" ]] || fail 'the install built no setup'
built="$fixture/workbench-cli/target/aarch64-apple-darwin/release/version"
[[ -z $(< "$built") ]] || fail 'gave a version to a copy without Git'
echo other > "$bin/cs"
# With Git, the build gets the tag and commit.
mkdir "$fixture/.git"
rm "$tmp/bin/git"
printf '%s\n' '#!/bin/sh' '[ "$3" = describe ] && echo v9.8.7-1-gabc' > "$tmp/bin/git"
chmod +x "$tmp/bin/git"
apply normal || fail 'repeat install failed'
[[ $(< "$built") == v9.8.7-1-gabc ]] || fail 'the build got no version'
[[ $(< "$bin/cs") == other && ! -e "$bin/workbench.bak" ]] || fail 'repeat install changed files'

# The rest does not depend on the number of files, so it goes on with a few.
cat >> "$fixture/herdr-app/package.sh" << 'BASH'
package_app() {
  "$1" herdr-app/layouts/workbench.jq bin/workbench.jq
  package_mod "$1" agents model.js
  package_mod "$1" spaces icons/users.svg shared/paths.js
  package_mod "$1" vitals
}
BASH

# The user's own projects folder stays the choice for later installs.
reject normal --projects relative
reject normal --projects "$tmp/missing"
code="$tmp/my \"code\" & more"
mkdir "$code"
code=$(cd "$code" && pwd -P)
apply normal --projects "$code" || fail 'install with a projects folder failed'
for _ in 1 2; do
  [[ $(jq -r .projects "$root/setup.json") == "$code" && -z $(find "$root/setup.json" ! -perm 600) ]] || fail 'lost the projects folder'
  grep -Fxq "const PROJECTS = $(jq .projects "$root/setup.json");" "$app/mods/workbench-spaces/shared/paths.js" || fail 'the mods read another folder'
  apply normal || fail 'repeat install with a projects folder failed'
done
mkdir -p "$tmp/profile"
echo 'My rule.' > "$tmp/profile/rules.md"
apply normal --profile "$tmp/profile" || fail 'install with a profile failed'
[[ $(jq -r .projects "$root/setup.json") == "$code" ]] || fail 'the profile replaced the projects folder'
grep -Fxq 'My rule.' "$root/setup/claude/rules.md" || fail 'the setup has no rules'
grep -Fxq '# The flow' "$root/setup/claude/rules.md" || fail 'the setup has no flow'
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

# An update removes what the new version does not have, but no file that the user edited or added.
mkdir -p "$root/skills/gone/scripts" "$root/skills/kept"
echo old | tee "$root/skills/gone/SKILL.md" "$root/skills/gone/scripts/gone.py" "$root/skills/kept/SKILL.md" "$root/skills/kept/more.md" > /dev/null
mkdir "$tmp/mine"
echo old > "$tmp/mine/SKILL.md"
ln -s "$tmp/mine" "$root/linked"
(cd "$root" && cksum skills/gone/SKILL.md skills/gone/scripts/gone.py skills/kept/SKILL.md linked/SKILL.md; cksum skills/artifact/SKILL.md | sed s,artifact,Artifact,) >> "$bin/.workbench-install"
printf '%s\n' --- 'name: kept' 'description: "Edited."' --- > "$root/skills/kept/SKILL.md"
apply update || fail 'update that removes files failed'
[[ ! -e "$root/skills/gone" ]] || fail 'an update left a skill that is gone'
[[ -f "$root/skills/kept/SKILL.md" && -f "$root/skills/kept/more.md" ]] || fail 'an update removed a file of the user'
[[ -f "$tmp/mine/SKILL.md" ]] || fail 'an update removed a file behind a link'
rm "$root/linked"
[[ -f "$root/skills/artifact/SKILL.md" && -f "$bin/workbench-sets.py" ]] || fail 'an update removed a file that it has'
if grep -q '\(skills/gone\|skills/kept\|linked\)' "$bin/.workbench-install"; then fail 'the record has files that are gone'; fi
rm -r "$root/skills/kept"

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
