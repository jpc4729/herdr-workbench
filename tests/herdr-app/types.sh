#!/usr/bin/env bash
# The types of the mods, as their JSDoc gives them. Herdr writes the types of its own modules beside its app at each
# start, so this needs a computer with Herdr Desktop, started once, and `tsc`. Without them it says so and passes.
set -euo pipefail
cd "$(dirname "$0")/../.."

types=${HERDR_TYPES:-$HOME/.config/herdr-app}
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
    "checkJs": true, "allowJs": true, "strict": true, "strictNullChecks": false, "noEmit": true,
    "noUnusedLocals": true, "noUnusedParameters": true
  },
  "include": ["*.d.ts", "mods/**/*.js", "shared/**/*.js"]
}
JSON
# The types of Herdr have errors of their own, so only the lines about the mods count.
found=$(cd "$dir" && tsc --pretty false --listFiles -p . || true)
grep -q '/mods/.*/main\.js$' <<< "$found" || { printf 'tsc checked nothing:\n%s\n' "$found" >&2 && exit 1; }
errors=$(grep -E '^(mods|shared)/.*error TS' <<< "$found" || true)
if [[ -n $errors ]]; then printf '%s\n' "$errors" >&2 && exit 1; fi
