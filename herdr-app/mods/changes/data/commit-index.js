// Git and its hooks use a private index throughout the commit. Only a successful
// commit or changes staged by a hook need to reach the checkout's index.
import { HOOKS_TIMEOUT } from "../../../shared/git/commit-error.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { APART, HERE, STALE } from "../model/git.js";

/** @import { At } from "./git.js" */

const LIVE = `set -eu
live=$(git ${HERE} rev-parse --path-format=absolute --git-path index)`;

// A copy, not a hard link: a hook can edit its index in place. An unborn
// checkout can have no index at all, or one with intent-to-add entries.
const COPY = `${LIVE}
case "$live" in /*/index) ;; *) exit 1 ;; esac
dir=$(mktemp -d "$live.workbench.XXXXXX")
if [ -f "$live" ]; then
  cp -p "$live" "$dir/before" && cp -p "$dir/before" "$dir/index" || {
    rm -f "$dir/before" "$dir/index"; rmdir "$dir"; exit 1
  }
fi
printf %s "$dir"`;

const CONTEXT = `set -eu
dir=$1 ref=$2 head=$3 root=$4; shift 4`;

// Put the index last so the shell keeps even a final newline in the root.
const CHECK = `live=\${dir%.workbench.*}
paths=$(git ${HERE} rev-parse --show-toplevel --path-format=absolute --git-path index)
[ "$paths" = "$root
$live" ] || exit ${STALE}
now=$(git ${HERE} symbolic-ref -q HEAD || [ $? = 1 ])
[ "$now" = "$ref" ] || exit ${STALE}
tip=$(git ${HERE} rev-parse --verify --quiet 'HEAD^{commit}' || [ $? = 1 ])
same() {
  if [ -f "$dir/before" ]; then cmp -s "$dir/before" "$live"; else [ ! -e "$live" ]; fi
}`;

// At "prepared" Git holds the ref locks and reports the resolved destination.
// Guard updates of HEAD and its branch. Leave unrelated transactions, such
// as copying notes on Amend or a hook updating another ref, to Git.
const GUARD = `check() {
  [ "$1" = prepared ] || return 0
  while read -r old new target; do
    case "$new" in ref:*) continue ;; *[!0]*) ;; *) continue ;; esac
    branch=$(git ${HERE} symbolic-ref -q HEAD || [ $? = 1 ]) || exit 1
    [ "$target" = HEAD ] || [ "$target" = "$branch" ] || continue
    case "$old" in *[!0]*) ;; *) old= ;; esac
    [ "$branch" = "$WB_REF" ] && [ "$old" = "$WB_HEAD" ] || {
      echo "The branch changed. Look at the changes again." >&2; exit 1
    }
  done
}
check`;

// Older Git has only hooks on disk. Forward each executable at its original
// path with the original Git config, arguments and transaction input.
const LEGACY = `path=$(git ${HERE} rev-parse --path-format=absolute --git-path hooks/pre-commit)
export WB_HOOKS="\${path%/*}" WB_PARAMS="\${GIT_CONFIG_PARAMETERS-}"
mkdir "$dir/hooks"
cat > "$dir/forward" <<'SH'
#!/bin/sh
set -eu
export GIT_CONFIG_PARAMETERS="$WB_PARAMS"
name=\${0##*/}
hook="$WB_HOOKS/$name"
if [ "$name" = reference-transaction ] && [ "$1" = prepared ]; then
  updates=$(cat)
  ${GUARD} "$@" <<EOF
$updates
EOF
  if [ -x "$hook" ]; then printf '%s\\n' "$updates" | "$hook" "$@"; fi
elif [ -x "$hook" ]; then exec "$hook" "$@"
fi
SH
chmod 700 "$dir/forward"
test -x "$dir/forward"
ln "$dir/forward" "$dir/hooks/reference-transaction"
for hook in "$WB_HOOKS"/*; do
  [ -f "$hook" ] && [ -x "$hook" ] && [ "\${hook##*/}" != reference-transaction ] || continue
  ln "$dir/forward" "$dir/hooks/\${hook##*/}"
done`;

// Herdr ends only this shell at its time limit, and Git would commit later without its index. So end Git before that.
const LIMIT = HOOKS_TIMEOUT / 1000 - 10;

// Compare in the process that starts Git. Even a later edit cannot enter
// the commit, since Git never reads the live index for it. The same process
// gives the checkout its new index, because the window can close meanwhile.
// Git prints to a file, because a write to a pipe of a Herdr that quit ends it.
const RUN = `${CONTEXT}
result=$1 from=$2 apply=$3 close=$4; shift 4
${CHECK}
export GIT_INDEX_FILE="$dir/index" WB_REF="$ref" WB_HEAD="$head"
name=workbench-\${dir##*.}
event=hook.$name.event=reference-transaction
if hooks=$(git ${HERE} -c "$event" -c "hook.$name.command=:" hook list reference-transaction 2>/dev/null); then
  printf '%s\\n' "$hooks" | grep -Fxq "$name" || { echo "Git needs reference-transaction hooks enabled to check the branch." >&2; exit 1; }
  set -- -c "$event" -c "hook.$name.command="'${GUARD}' "$@"
else
${LEGACY}
  set -- -c core.hooksPath="$dir/hooks" "$@"
fi
[ "$tip" = "$head" ] && [ ! -e "$live.lock" ] && [ ! -L "$live.lock" ] && same || exit ${STALE}
(trap 'kill $!' TERM; sleep ${LIMIT} & wait $! && kill -9 "$(cat "$dir/git")") > /dev/null 2>&1 &
code=0
sh -c 'echo $$ > "$0"; exec git ${HERE} "$@"' "$dir/git" "$@" > "$dir/out" 2>&1 || code=$?
kill $! 2> /dev/null || :
[ $code = 0 ] || { cat "$dir/out" >&2; exit $code; }
unset GIT_INDEX_FILE
sh -c "$apply" changes "$dir" "$ref" "$head" "$root" "$result" "$from" yes > /dev/null 2>&1 || exit ${APART}
sh -c "$close" changes "$dir" || :`;

const CLOSE = `set -eu
[ ! -e "$1/index.lock" ]
if [ -d "$1/hooks" ]; then
  for hook in "$1/hooks/"*; do if [ "$hook" -ef "$1/forward" ]; then rm "$hook"; fi; done
  rmdir "$1/hooks"
fi
rm -f "$1/forward" "$1/before" "$1/index" "$1/git" "$1/out"
rmdir "$1"`;

// Hold the real index lock only for the compare and rename, never during
// hooks. If someone staged meanwhile, let Git merge only the delta under
// its own lock. A conflict leaves their index and the private copy intact.
const APPLY = `${CONTEXT}
[ -d "$dir" ] || exit 0 # RUN did this already
result=$1 from=$2 install=$3
# Validate the hook's index before installing it, even without a merge.
to=$(GIT_INDEX_FILE="$dir/index" git ${HERE} write-tree)
# write-tree leaves out intent to add. A tree merge would silently lose it.
matchesTree() {
  GIT_INDEX_FILE="$dir/index" git ${HERE} diff --cached --quiet --no-ext-diff --ita-visible-in-index "$to" --
}
if [ "$result" = failed ] && [ "$from" = "$to" ] && matchesTree; then exit 0; fi
${CHECK}
if [ "$result" = failed ]; then
  [ "$tip" = "$head" ] || exit ${STALE}
else
  parents=$(git ${HERE} show -s --no-show-signature --format=%P "$tip")
  if [ "$result" = amend ]; then
    [ "$parents" = "$(git ${HERE} show -s --no-show-signature --format=%P "$head")" ] || exit ${STALE}
  else
    [ "${"${parents%% *}"}" = "$head" ] || exit ${STALE}
  fi
fi
if [ "$install" = yes ]; then
  [ ! -e "$live.lock" ] && [ ! -L "$live.lock" ] || exit ${STALE}
  ln "$dir/index" "$live.lock"
  trap 'if [ "$dir/index" -ef "$live.lock" ]; then rm -f "$live.lock"; fi' EXIT
  if same; then mv -f "$live.lock" "$live"; exit; fi
  rm -f "$live.lock"
  trap - EXIT
fi
matchesTree
[ "$from" != "$to" ] || exit 0
git ${HERE} read-tree -i -m "$from" "$to"`;

/** @param {At} at @param {string} ref @param {string} head */
export async function copyIndex({ root, on, exec }, ref, head) {
  /** @param {string} script @param {string[]} [args] @param {number} [timeout] */
  const shell = (script, args = [], timeout = 60000) => exec("sh", ["-c", script, "changes", ...args], { cwd: root, on, timeout });
  const made = await shell(COPY), dir = made.stdout;
  if (made.code || !/^\/.*\/index\.workbench\.[a-zA-Z0-9]{6}$/s.test(dir)) throw Error(gitError(made, "copy index"));
  const context = [dir, ref, head, root];
  /** @type {At} */
  const at = { root, on, exec: (command, args, options) => exec("env", [`GIT_INDEX_FILE=${dir}/index`, command, ...args], options) };
  return {
    at, dir,
    /** A commit that Git made has its index in the checkout at the end. @param {"made" | "amend"} result @param {string} from @param {string[]} args */
    run: (result, from, args) => shell(RUN, [...context, result, from, APPLY, CLOSE, ...args], HOOKS_TIMEOUT),
    /** @param {"failed" | "made" | "amend"} result @param {string} from @param {boolean} install */
    async apply(result, from, install) {
      const r = await shell(APPLY, [...context, result, from, install ? "yes" : "no"]);
      if (r.code) throw Error(gitError(r, "read-tree"));
    },
    close: () => shell(CLOSE, [dir]),
  };
}
