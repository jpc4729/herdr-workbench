#!/usr/bin/env bash
# Prepare a release in a copy of the files with its own origin, and check its tag.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd -P)"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/release.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_{AUTHOR,COMMITTER}_NAME=Test GIT_{AUTHOR,COMMITTER}_EMAIL=test@example.org
git init -q --bare -b main "$tmp/origin"
git init -q -b main "$tmp/work"
cd "$tmp/work"
git remote add origin "$tmp/origin"
mkdir scripts workbench-cli
cp "$repo/scripts/release" scripts/
cp "$repo"/workbench-cli/Cargo.{toml,lock} workbench-cli/
# The test does not depend on the version of the repo.
sed -i.bak 's/^version = .*/version = "0.9.0"/' workbench-cli/Cargo.toml
sed -i.bak '/^name = "workbench"$/{n;s/.*/version = "0.9.0"/;}' workbench-cli/Cargo.lock
rm workbench-cli/*.bak
printf '%s\n' '# Changelog' '' '## Unreleased' '' '- New.' '' '### Details' '' '- More.' '' '## 0.9.0' '' '- Old.' > CHANGELOG.md
git add . && git commit -qm one && git push -q origin main

fail() { echo "$1" >&2 && cat "$tmp/log" >&2 && exit 1; }
# Refuses with this message and changes no file.
reject() {
  local message=$1 before
  shift
  before=$(git status --porcelain && git diff)
  if scripts/release "$@" > "$tmp/log" 2>&1; then fail "accepted $*"; fi
  grep -Fq -- "$message" "$tmp/log" || fail "expected: $message"
  [[ $(git status --porcelain && git diff) == "$before" ]] || fail "changed a file for $*"
}

for bad in v0.10.0 0.10 0.10.0-rc1 00.10.0; do reject usage "$bad"; done
reject 'not later than 0.9.0' 0.9.0
reject 'not later than 0.9.0' 0.8.12
touch new && reject 'commit or remove' 0.10.0 && rm new
git switch -qc other && reject 'not on main' 0.10.0 && git switch -q main
git commit -q --allow-empty -m two && reject 'not equal to origin/main' 0.10.0 && git push -q origin main
# A tag that only origin has.
git push -q origin main:refs/tags/v0.10.0 && reject 'the tag v0.10.0 exists' 0.10.0
git push -q origin :refs/tags/v0.10.0 && git tag -d v0.10.0 > /dev/null
reject 'has 0.9.0, but the tag is v0.10.0' --notes v0.10.0
reject 'starts with Unreleased' --notes v0.9.0

scripts/release 0.10.0 > "$tmp/log" 2>&1 || fail 'could not prepare the release'
[[ $(git diff --numstat) == $'1\t1\tCHANGELOG.md\n1\t1\tworkbench-cli/Cargo.lock\n1\t1\tworkbench-cli/Cargo.toml' ]] || fail 'changed other lines'
grep -Eq '^## 0\.10\.0 - [0-9]{4}-[0-9]{2}-[0-9]{2}$' CHANGELOG.md || fail 'the changelog has no title for the release'
[[ $(scripts/release --notes v0.10.0) == $'- New.\n\n### Details\n\n- More.' ]] || fail 'printed other notes'
git commit -qam three && git push -q origin main
reject 'does not start with an Unreleased section' 0.11.0
# A commit after the release has the same version, but its changelog is newer.
sed -i.bak $'s/^## 0.10.0/## Unreleased\\\n\\\n- Later.\\\n\\\n&/' CHANGELOG.md && rm CHANGELOG.md.bak
reject 'starts with Unreleased' --notes v0.10.0
