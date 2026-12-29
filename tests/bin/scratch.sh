#!/usr/bin/env bash
# Check the folder that scratch makes.
set -euo pipefail
scratch="$(cd "$(dirname "$0")/../.." && pwd -P)/bin/scratch"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/scratch.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
tmp=$(cd "$tmp" && pwd -P)
git init -q "$tmp/my-app"
cd "$tmp/my-app"
# The TMPDIR of macOS ends with a slash.
[[ $(TMPDIR="$tmp/" "$scratch" one) == "$tmp/agents/local/my-app/one."?????? ]]
git remote add origin git@example.org:team/api.git
made=$("$scratch" two)
[[ -d $made && $made == */agents/team/api/two.?????? ]]
if "$scratch" ../bad 2> /dev/null; then exit 1; fi
rm -rf "$made"
