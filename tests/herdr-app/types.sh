#!/usr/bin/env bash
# The types of the mods, as their JSDoc gives them. Herdr writes the types of its own modules beside its app at each
# start, so this needs a computer with Workbench installed, and `tsc`. Without them it says so and passes.
set -euo pipefail
cd "$(dirname "$0")/../.."

# These still have older errors. Take one out when it is clean, and add none.
old='^(mods/(find/(main|model)|git/(main|model)|spaces/(closed|git|main|model)|start/main|tabs/(actions|keys))|shared/(label|removal|runs))\.js\('

types=${HERDR_TYPES:-$HOME/.local/share/herdr-workbench/herdr-app}
if ! command -v tsc > /dev/null; then echo "skipped: no tsc" && exit 0; fi
if [[ ! -f $types/herdr.d.ts || ! -f $types/gpui-kit.d.ts ]]; then echo "skipped: no Herdr types in $types" && exit 0; fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp "$types"/*.d.ts "$dir"
cp -R herdr-app/mods herdr-app/shared "$dir"
cat > "$dir/tsconfig.json" << 'JSON'
{
  "compilerOptions": {
    "target": "ES2022", "module": "ES2022", "moduleResolution": "bundler", "lib": ["ES2023"], "types": [],
    "paths": { "herdr": ["./herdr.d.ts"] },
    "checkJs": true, "allowJs": true, "strict": true, "strictNullChecks": false, "noEmit": true
  },
  "include": ["*.d.ts", "mods/**/*.js", "shared/**/*.js"]
}
JSON
found=$(cd "$dir" && tsc --pretty false -p . || true)
errors=$(grep -E '^(mods|shared)/.*error TS' <<< "$found" || true)
# There are always some of the older errors. Without them, tsc did not read the files.
grep -qE "$old" <<< "$errors" || { printf 'tsc checked nothing:\n%s\n' "$found" >&2 && exit 1; }
new=$(grep -vE "$old" <<< "$errors" || true)
if [[ -n $new ]]; then printf '%s\n' "$new" >&2 && exit 1; fi
