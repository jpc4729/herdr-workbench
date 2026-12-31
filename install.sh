#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  echo "install.sh: $1" >&2
  exit 1
}

usage='usage: ./install.sh [-n] [--projects FOLDER] [--profile FOLDER] [--restore-text]'
dry=false
projects=
profile=
restore=false
folder_option() {
  [[ ${2-} == /* && $2 != *[[:cntrl:]]* && -d $2 ]] || fail "$1 takes the absolute path of an existing folder"
  (cd "$2" && pwd -P)
}
# macOS limits the path of a socket to 103 bytes, and Herdr cannot open its window with a longer one.
# The core adds a socket such as hc.holder.9bc75e07.sock beside its own.
check_socket() {
  (($(printf %s "$1/run/hc.holder.00000000.sock" | wc -c) <= 103)) ||
    fail "$1 is too long for the socket of Herdr. Set WORKBENCH_ROOT to a shorter path, such as ~/.herdr-workbench"
}
while (($#)); do
  case "$1" in
    -n) dry=true ;;
    --projects)
      projects=$(folder_option "$@")
      shift
      ;;
    --profile)
      profile=$(folder_option "$@")
      shift
      ;;
    # Opt in, because the text of a terminal can hold a secret.
    --restore-text) restore=true ;;
    *) fail "$usage" ;;
  esac
  shift
done

repo="$(cd "$(dirname "$0")" && pwd -P)"
root='<workbench root>'
host='<host>'
if ! "$dry"; then
  missing=()
  for tool in rustc cargo jq python3 zsh git rg fzf herdr-app hc; do
    command -v "$tool" > /dev/null || missing+=("$tool")
  done
  # Without its developer tools, macOS has a cc that only offers to install them.
  cc --version > /dev/null 2>&1 || missing+=(cc)
  ((${#missing[@]} == 0)) || fail "missing ${missing[*]}. See docs/install.md for the commands that install them."
  python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 9))' || fail "Python 3.9 or later is required"
  fzf --version | awk -F. '$1 > 0 || $2 >= 71 {ok=1} END {exit !ok}' || fail 'fzf 0.71 or later is required'
  # Before the build, which takes a minute, and before the root exists. paths.rs has the same choices.
  if [[ -n ${WORKBENCH_ROOT+set} ]]; then
    planned=$WORKBENCH_ROOT
  elif [[ ${XDG_DATA_HOME-} == /* ]]; then
    planned="${XDG_DATA_HOME%/}/herdr-workbench"
  elif [[ $(uname) == Darwin ]]; then
    planned="$HOME/Library/Application Support/herdr-workbench"
  else
    planned="$HOME/.local/share/herdr-workbench"
  fi
  [[ $planned == /* ]] || fail 'the Workbench root must be an absolute path. Check WORKBENCH_ROOT'
  check_socket "${planned%/}"
  host=$(cd "$repo/workbench-cli" && rustc -vV | sed -n 's/^host: //p')
  [[ -n "$host" ]] || fail 'rustc did not report a host target'
  # For workbench --version, such as v0.2.0, or v0.2.0-3-gb430eee for a later commit. A copy without
  # .git can be inside another repository, so it does not ask Git.
  version=
  if [[ -e "$repo/.git" ]]; then
    version=$(git -C "$repo" describe --tags --match 'v[0-9]*' --always --dirty) || version=
  fi
  # Build artifacts, including Cargo downloads, stay in the source checkout.
  (cd "$repo/workbench-cli" && env -u CARGO_BUILD_TARGET CARGO_HOME="$PWD/target/cargo-home" \
    WORKBENCH_VERSION="$version" \
    cargo build --locked --release --target "$host" --target-dir target)
  root=$("$repo/workbench-cli/target/$host/release/workbench" --init-root)
  [[ "$root" == /* && "$root" != / && -d "$root" && ! -L "$root" ]] || fail 'expected a private Workbench root'
  check_socket "$root"
fi
bin="$root/bin"
setup="$root/setup.json"
receipt="$bin/.workbench-install"
receipt_header='herdr-workbench v1'
sources=()
targets=()

check_path() {
  local dir=${1%/*}
  while [[ "$dir" == "$root/"* ]]; do
    [[ ! -L "$dir" && (! -e "$dir" || -d "$dir") ]] || fail "expected a directory at $dir"
    dir=${dir%/*}
  done
  [[ ! -L "$1" && (! -e "$1" || -f "$1") ]] || fail "expected a regular file at $1"
}

# Only update files whose contents still match the previous installation. So an update
# replaces no edit of the user and keeps no copy.
check_install() {
  local file header sums edited found=() known=/dev/null
  check_path "$receipt"
  if [[ -f "$receipt" ]]; then
    if ! IFS= read -r header < "$receipt" || [[ "$header" != "$receipt_header" ]]; then
      fail "unrecognized record at $receipt. Restore the original record or move this file aside."
    fi
    known=$receipt
  fi
  for file in "${targets[@]}"; do
    check_path "$file"
    if [[ -f "$file" ]]; then found+=("${file#"$root"/}"); fi
  done
  ((${#found[@]})) || return 0
  sums=$(cd "$root" && cksum "${found[@]}") || fail 'cannot read the installed files'
  # Status 1 means that each installed file is in the record.
  edited=$(grep -Fxv -f "$known" <<< "$sums") || (($? == 1)) || fail "cannot read $receipt"
  if [[ -n "$edited" ]]; then
    while read -r _ _ file; do echo "refusing to replace $root/$file" >&2; done <<< "$edited"
    fail 'Move the listed files to a safe location before rerunning install.sh.'
  fi
}

plan_file() {
  sources+=("$1")
  targets+=("$2")
  echo "install $2"
}

release="$repo/workbench-cli/target/$host/release"
plan_file "$release/workbench" "$bin/workbench-core"
plan_file "$release/workbench-search" "$bin/workbench-search"
plan_file "$release/workbench-render" "$bin/workbench-render"
source "$repo/package.sh"
plan_package_file() { plan_file "$repo/$1" "$root/$2"; }
package_files plan_package_file
echo "install $receipt"
for folder in "$projects" "$profile"; do
  if [[ -n "$folder" ]]; then echo "save $folder in $setup"; fi
done
if "$restore"; then echo "save restore_screen in $root/config/herdr-core/config.toml"; fi
echo "build $root/setup"
if "$dry"; then exit 0; fi
check_install
for file in "${sources[@]}"; do
  [[ -f "$file" && ! -L "$file" && -r "$file" ]] || fail "expected a regular file at $file"
done
for file in "$release"/{workbench,workbench-search,workbench-render} "$repo/bin/workbench"; do
  [[ -x "$file" ]] || fail "missing executable $file"
done
tmp=$(mktemp -d "$root/.install.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
# The user's choices stay for later installs. Only a new option changes them.
check_path "$setup"
if [[ -f "$setup" ]]; then cat "$setup" > "$tmp/setup.json"; else echo '{}' > "$tmp/setup.json"; fi
jq --arg projects "$projects" --arg profile "$profile" \
  '. + ({$projects, $profile} | with_entries(select(.value != "")))' "$tmp/setup.json" > "$tmp/new.json" ||
  fail "cannot read $setup"
PROJECTS=$(jq -e '.projects // "" | strings' "$tmp/new.json") || fail "cannot read $setup"
# The default socket of the core is deep in the state folder, where its path is often too long. On Linux
# it is the socket of the user's own core. A line of the user stays.
core="$root/config/herdr-core/config.toml"
check_path "$core"
if ! grep -Eqs '^[[:space:]]*socket[[:space:]]*=' "$core"; then
  {
    printf 'socket = %s\n' "$(jq -n --arg path "$root/run/hc.sock" '$path')"
    if [[ -f "$core" ]]; then cat "$core"; fi
  } > "$tmp/core.toml"
fi
if "$restore"; then
  if grep -Eqs '^[[:space:]]*restore_screen[[:space:]]*=' "$core"; then
    echo "keep the restore_screen line in $core"
  else
    if [[ -f "$tmp/core.toml" ]]; then cat "$tmp/core.toml"; else cat "$core"; fi > "$tmp/core.old"
    # First, because a line after a [table] belongs to that table.
    { echo 'restore_screen = true' && cat "$tmp/core.old"; } > "$tmp/core.toml"
  fi
fi
# Record the same bytes that will be installed, including local imports. Each line has the
# checksum, the size and the path below the root, as cksum prints them.
for i in "${!sources[@]}"; do
  if [[ ${sources[i]} == *.js ]]; then
    package_js "${sources[i]}" > "$tmp/$i.js"
    sources[i]="$tmp/$i.js"
  fi
done
cksum "${sources[@]}" > "$tmp/sums"
{
  echo "$receipt_header"
  for target in "${targets[@]}"; do
    read -r sum size _
    echo "$sum $size ${target#"$root"/}"
  done < "$tmp/sums"
} > "$tmp/receipt"

same_file() {
  [[ -f "$2" && (! -x "$1" || -x "$2") ]] && cmp -s "$1" "$2"
}
install_file() {
  local source=$1 dest=$2 backup=${3-} n=0
  [[ -d "${dest%/*}" ]] || mkdir -p "${dest%/*}"
  # The temporary folder is in the root, so that the move replaces the file in one step.
  cat "$source" > "$tmp/staged"
  if [[ -x "$source" ]]; then chmod u+x "$tmp/staged"; fi
  if [[ -n "$backup" && -e "$dest" ]]; then
    while [[ -e "$backup" || -L "$backup" ]]; do
      n=$((n + 1))
      backup=$3.$n
    done
    # Preserve the old inode without following or overwriting a backup link.
    link "$dest" "$backup"
    echo "backup $backup"
  fi
  mv -f "$tmp/staged" "$dest"
}

# Recheck after preparing the receipt.
check_install
if [[ -f "$receipt" ]]; then cat "$receipt" > "$tmp/before"; else : > "$tmp/before"; fi
# Until the end, the record allows the old and the new version of each file. An
# update that stops halfway can then run again.
if ! cmp -s "$tmp/receipt" "$receipt"; then
  if [[ -f "$receipt" ]]; then cat "$receipt"; else echo "$receipt_header"; fi > "$tmp/both"
  sed 1d "$tmp/receipt" >> "$tmp/both"
  install_file "$tmp/both" "$receipt"
fi
for i in "${!sources[@]}"; do
  same_file "${sources[i]}" "${targets[i]}" || install_file "${sources[i]}" "${targets[i]}"
done
# Remove what an older version installed and this one does not have, such as a skill that would still load. A
# file that the user edited stays, and so does all that is behind a link.
printf '%s\n' "${targets[@]}" > "$tmp/targets"
sed 1d "$tmp/before" | while read -r sum size file; do
  path="$root/$file"
  [[ $file != *..* && -f "$path" ]] || continue
  if grep -Fxiq -- "$path" "$tmp/targets"; then continue; fi # the disk of a Mac ignores the case
  dir=$path
  while [[ "$dir" == "$root/"* && ! -L "$dir" ]]; do dir=${dir%/*}; done
  if [[ "$dir" != "$root" || $(cd "$root" && cksum "$file") != "$sum $size $file" ]]; then
    echo "keep $path, which is edited or behind a link. This version no longer has it"
    continue
  fi
  rm -f "$path"
  echo "remove $path"
  dir=${path%/*}
  while [[ "$dir" == "$root/"* ]] && rmdir "$dir" 2> /dev/null; do dir=${dir%/*}; done
done
mkdir -p "$root/run"
if [[ -f "$tmp/core.toml" ]]; then install_file "$tmp/core.toml" "$core" "$core.bak"; fi
mv -f "$tmp/receipt" "$receipt"
if [[ -n "$projects$profile" ]]; then mv -f "$tmp/new.json" "$setup"; fi
"$bin/workbench" --setup || fail 'the new files are installed, but Workbench keeps the last setup. Fix the cause above, then run the installer again.'
printf 'Start Herdr Workbench with\n  %q --desktop\n' "$bin/workbench"
