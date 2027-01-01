"""Which commands prove something with exit code 0."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[6] / "herdr-app/mods/accounts/scripts"))
from session_work.shell import is_masked

CLEAR = r"""
npm test
FOO=1 pnpm test
cd app && cargo test
cargo test -p x && cargo clippy
cargo test 2>&1
cargo test > log 2>&1 && tail -2 log
cargo test >& log
npm test -- --grep "a b"
npm test -- -t "doesn't wait for the user"
rg "a|b; c & d" src && /usr/bin/grep 'a|b; $(c)' log
python3 -c 'import sys; sys.exit()' && node -e 'a(); b()'
cd "a & b" && FOO="a b" npm test
cat My\ File
find . -name '*.js' -exec node --check {} +
source .venv/bin/activate && pytest
$HOME/bin/check && ~/bin/check && ./check && a/b-c.sh
command -v cargo && cargo test
echo "it's \"fine\"; $HOME" && npm test
echo it\'s && npm test
bash -c 'cargo test'
bash scripts/test.sh name
[ -d app ] && npm test
docker exec app npm run lint
git commit -m "fix: a; b"
[ "$x" != y ] && npm test
time cargo test
[[ -d app ]] && cargo test
set -o pipefail; cargo test | tail -5
set -euo pipefail && cd app && cargo test 2>&1 | grep -v "a;b" | tail
set -o pipefail; bash scripts/test.sh | tail
"""
MASKED = r"""
cargo test | tail
cargo test |& tail
set -o pipefail; cargo test || true
set -o pipefail; cargo test | tail; date
set -o pipefail; cargo test | tail &
set -o pipefail; bash -c 'cargo test | tail'
set -o pipefail; bash -c cargo\ test\|tail
set -o pipefail; cargo test | exit 0
set -o pipefail; ! cargo test | tail
set +o pipefail; cargo test | tail
cargo test | tail && set -o pipefail; date
cargo test; date
cargo test || true
cargo test & wait
cargo test&
cargo test 2>&1& true
cargo test && git status | head
cargo test; exit 0
exit 0 && cargo test
A=1 exit 0 && cargo test
exec true && cargo test
set +e && cargo test
set -n && cargo test
trap 'exit 0' EXIT && cargo test
! cargo test
true && ! cargo test
echo $(cargo test)
echo "$(cargo test)"
echo "a `cargo test`"
cat <(cargo test)
(cargo test)
{ cargo test }
if [[ -d nope ]] { cargo test }
repeat 2 cargo test
coproc cargo test
time set -n && cargo test
>&2 set -n && cargo test
bash -c 'cargo test | tail'
bash -c "cargo test; date"
/bin/sh -c 'cargo test; date'
eval 'cargo test; date'
ssh host 'npm test | tail'
docker exec app sh -c 'npm run lint | tail'
find . -name x -exec node --check {} \;
find . -name x -exec node --check {} ';'
npx -c 'npm test; date'
npm exec -c 'npm test | tail'
concurrently 'npm test; date'
npm test -- --grep 'a|b'
git submodule foreach 'npm test; date'
node run.js 'npm test; date'
FOO='a; b' npm test
bash -c '! cargo test'
npx -c 'bash -c "! cargo test"'
zsh -c 'repeat 2 cargo test'
zsh -c 're''peat 2 cargo test'
zsh -c repeat\ 2\ cargo\ test
zsh -c '# cargo test'
zsh -c '{ repeat 2 cargo test }'
eval "$X" && cargo test
trap "cargo clean" 0 && cargo test
npm run lint # && npm test
bash -c 'cat <(cargo test)'
ssh host repeat 2 cargo test
'exit' 0 && npm test
"$TOOL" test
$TOOL test && cargo test
{set,-n} && cargo test
. ./quit.sh && npm test
source ./quit.sh && npm test
source && npm test
eval 'exec true' && cargo test
function f { npm test } && true
set -o pipefail; unsetopt pipefail && cargo test | tail
set -o pipefail; shopt -uo pipefail && cargo test | tail
set -o pipefail; emulate sh && cargo test | tail
command -p set -n && cargo test
builtin exec true && cargo test
- set -n && cargo test
setopt noexec && cargo test
alias cargo=true && cargo test
return 0 && cargo test
if [[ -d nope ]] cargo test
while [[ -d nope ]] cargo test
until [[ -d app ]] cargo test
for x (a) cargo test
foreach x (a) cargo test
logout && cargo test
bye && cargo test
bash -c $'cargo test\ndate'
echo $'\'; false; echo \''
echo "a
echo 'a
echo a \"; false; echo \"
cargo test # don't; date
"""


def main():
    for script in CLEAR.strip().splitlines():
        assert not is_masked(script), script
    for script in MASKED.strip().splitlines():
        assert is_masked(script), script
    assert not is_masked("cargo test \\\n  --locked\n")
    assert not is_masked("git commit -m 'one\ntwo'") and not is_masked("set -o pipefail;\ncargo test | tail")
    for script in ("cargo test\ndate", "ex\\\nit 0 && cargo test", "echo \\\\\ncargo test\ndate",
                   "npm test # don't\ndate # don't", "bash <<'EOF'\nnpm test\ndate\nEOF", "npm test 'a'\ndate 'b'"):
        assert is_masked(script), script
    # A very long command is not slow.
    for part in "(", "$(", '"$(', "'", '"', "\\", "a && ", "a | ", "#":
        is_masked(part * 20_000)


main()
