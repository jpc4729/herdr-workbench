use super::read;
use crate::work::shell::run::Errexit;

// What exit code 0 of a script says. Each line was compared with bash and zsh,
// with programs that pass or fail.
const PASSED: &str = "passed";
const HIDDEN: &str = "hidden";
const FORMS: &[(&str, &str)] = &[
    ("npm test", PASSED),
    ("FOO=1 pnpm test", PASSED),
    ("cd app && cargo test", PASSED),
    ("cd app\ncargo test", PASSED),
    ("cargo test -p x && cargo clippy", PASSED),
    ("cargo test || exit 1", PASSED),
    ("cargo test || exit", PASSED),
    ("cargo test || exit $?", PASSED),
    ("cargo test || { echo no; exit 1; }", PASSED),
    ("cargo test || { echo no; false; }", PASSED),
    (
        "cargo test > log || { tail log; exit 1; }; tail -2 log",
        PASSED,
    ),
    ("set -euo pipefail\ncargo test", PASSED),
    ("set -e; cd app; cargo test && cargo clippy", PASSED),
    ("set -o pipefail; cargo test 2>&1 | tail -5", PASSED),
    (
        "set -o pipefail; (cargo test && go build) | tail -5",
        PASSED,
    ),
    ("cargo test 2>&1\n", PASSED),
    ("cargo test && git status | head", HIDDEN),
    ("cargo test && ls | head", PASSED),
    ("cargo test > log 2>&1; rc=$?; tail log; exit $rc", PASSED),
    ("cargo test; rc=$?; echo \"$rc\"; (exit \"$rc\")", PASSED),
    ("cargo test; exit", PASSED),
    ("(cd app && cargo test)", PASSED),
    ("{ cargo test; } > log 2>&1", PASSED),
    ("cargo test # ; date", PASSED),
    ("cargo test \\\n  --locked", PASSED),
    ("cargo test > >(tail -5)", PASSED),
    ("bash -c 'cargo test'", PASSED),
    ("bash -ec 'cargo test; date'", PASSED),
    ("sh -c 'cargo test' || exit 1", PASSED),
    ("time cargo test", PASSED),
    ("exec cargo test", PASSED),
    ("false || cargo test", PASSED),
    ("[ -d app ] && npm test", PASSED),
    (
        "if cargo test; then echo ok; else echo bad; exit 1; fi",
        PASSED,
    ),
    ("if ! cargo test; then exit 1; fi; date", PASSED),
    ("for i in 1 2; do cargo test $i || exit 1; done", PASSED),
    ("x=$(cargo test)", PASSED),
    ("x=$(cargo test) && echo \"$x\"", PASSED),
    ("sleep 0 & npm test", PASSED),
    ("until true; do sleep 1; done; npm test", PASSED),
    (
        "cat <<'EOF' > log\ncargo test; date\nEOF\ncargo test",
        PASSED,
    ),
    // A failure of other work before the test counts too.
    ("cargo build; cargo test", HIDDEN),
    ("npx tsc --noEmit; npm test", HIDDEN),
    ("node verify.mjs --orders 12000; npm test", HIDDEN),
    ("npm run lint | tail -3\nnpm test", HIDDEN),
    ("npm run build || true; npm test", HIDDEN),
    ("npm run build && npm test", PASSED),
    ("cargo test | tail", HIDDEN),
    ("cargo test |& tail", HIDDEN),
    ("cargo test; date", HIDDEN),
    ("cargo test\ndate", HIDDEN),
    ("cargo test; cargo test --all", HIDDEN),
    ("cargo test || true", HIDDEN),
    ("cargo test || echo no", HIDDEN),
    ("cargo test || { echo no; }", HIDDEN),
    ("cargo test || { echo no; exit; }", HIDDEN),
    ("cargo test || cargo test --all", HIDDEN),
    ("cargo test & wait", HIDDEN),
    ("cargo test; exit 0", HIDDEN),
    ("exit 0; cargo test", HIDDEN),
    ("(pnpm test && pnpm lint) 2>&1 | tail -5", HIDDEN),
    ("(cd app && cargo test) | tail", HIDDEN),
    ("{ cargo test; } | tail", HIDDEN),
    ("{ cargo test; date; }", HIDDEN),
    ("(cargo test; date)", HIDDEN),
    ("! cargo test", HIDDEN),
    ("true && ! cargo test", HIDDEN),
    ("if cargo test; then echo ok; else echo bad; fi", HIDDEN),
    ("if cargo test; then echo ok; fi", HIDDEN),
    ("if [ -d nope ]; then npm test; fi", HIDDEN),
    ("if [ -d app ]; then true; else npm test; fi", HIDDEN),
    ("[ -d app ] || npm test", HIDDEN),
    ("[ -d nope ] && npm test; date", HIDDEN),
    ("while [ -d nope ]; do npm test; done", HIDDEN),
    ("for i in $(true); do npm test; done", HIDDEN),
    ("for i in 1 2; do cargo test $i; done", HIDDEN),
    ("echo $(cargo test)", HIDDEN),
    ("export x=$(cargo test)", HIDDEN),
    ("x=`cargo test`; echo $x", HIDDEN),
    ("cat <(cargo test)", HIDDEN),
    ("cargo test | tail; exit ${PIPESTATUS[0]}", HIDDEN),
    (
        "set -o pipefail; set +o pipefail; cargo test | tail",
        HIDDEN,
    ),
    ("bash -c 'cargo test | tail'", HIDDEN),
    ("bash -c 'cargo test; date' && date", HIDDEN),
    ("trap 'exit 0' EXIT; cargo test", HIDDEN),
    ("cargo() { true; }; cargo test", HIDDEN),
    ("eval 'true'; cargo test", HIDDEN),
    ("case x in y) cargo test;; esac", HIDDEN),
    ("cargo test $NOPE", HIDDEN),
    ("x=--no-run; cargo test $x", HIDDEN),
    ("x='--all --no-run'; cargo test $x", HIDDEN),
    ("cargo test {--no-run,--all}", HIDDEN),
    ("PYTEST_ADDOPTS=--co pytest", HIDDEN),
    ("MAKEFLAGS=n make test", HIDDEN),
    ("make -i test", HIDDEN),
    ("npm test --if-present", HIDDEN),
    ("jest --passWithNoTests", HIDDEN),
    ("npm test && cat <<EOF\n$(pytest)\nEOF", HIDDEN),
    ("npm test && cat <<EOF\n$x \\$(date)\nEOF", PASSED),
    ("npm test && cat <<'EOF'\n$(pytest)\nEOF", PASSED),
    ("time npm test", PASSED),
    ("time x=$(npm test)", HIDDEN),
    ("time { x=$(npm test); }", HIDDEN),
    ("npm test; exit 256", HIDDEN),
    ("npm test; exit 00", HIDDEN),
    ("npm test; exit ''", HIDDEN),
    ("npm test; exit 1", PASSED),
    ("npm test | cat; exit ${pipestatus[1]}", HIDDEN),
    ("o=--no; o+=-run; cargo test $o", HIDDEN),
    // The code can change after the script keeps it.
    ("npm test; rc=$?; date; exit $rc", PASSED),
    ("npm test; rc=$?; echo $((1 <= 2)); exit $rc", PASSED),
    ("npm test; rc=$?; export A B=1; exit $rc", PASSED),
    ("npm test; rc=$?; printf -v rc 0; exit $rc", HIDDEN),
    ("npm test; rc=$?; print -v rc 0; exit $rc", HIDDEN),
    ("npm test; rc=$?; : $((rc=0)); exit $rc", HIDDEN),
    ("npm test; rc=$?; : $((rc<<=8)); exit $rc", HIDDEN),
    ("npm test; rc=$?; echo ${rc::=0}; exit $rc", HIDDEN),
    ("npm test; rc=$?; integer rc=0; exit $rc", HIDDEN),
    ("npm test; rc=$?; export \"rc=0\"; exit $rc", HIDDEN),
    ("npm test; rc=$?; rc[0]=0; exit $rc", HIDDEN),
    ("npm test; rc=$? > log; exit $rc", HIDDEN),
    ("npm test; rc=$?; typeset -A rc; exit $rc", HIDDEN),
    ("npm test; rc=$?; echo $[rc=0]; exit $rc", HIDDEN),
    ("npm test; rc=$?; [[ rc=0 -eq 0 ]]; exit $rc", HIDDEN),
    ("npm test; rc=$?; [[ $x == a ]]; exit $rc", HIDDEN),
    ("npm test; rc=$?; printf %n rc; exit $rc", HIDDEN),
    // zsh can end these scripts with exit code 0 before the test.
    ("n=3.13.1; [[ $n -ge 3 ]] || exit 1; npm test", HIDDEN),
    ("v=$(node -v); [[ $v -ge 20 ]]; npm test", HIDDEN),
    ("n=3; [[ $n -ge 3 ]] || exit 1; npm test", PASSED),
    ("npm test; rc=$?; [[ $rc -eq 0 ]]; exit $rc", HIDDEN),
    ("typeset -i n=$(date +%H:%M); npm test", HIDDEN),
    ("export x=$((1/0)); npm test", HIDDEN),
    ("time -l npm test a; npm test b", HIDDEN),
    ("time -- npm test a; npm test b", HIDDEN),
    ("npm test a; rc=1; exit $rc >/nope/x || npm test b", HIDDEN),
    ("REPLY=x; read <<< --no-run; cargo test $REPLY", HIDDEN),
    ("npm test; t=$(date) rc=$?; exit $rc", HIDDEN),
    ("npm test; export T=$(date) RC=$?; exit $RC", HIDDEN),
];

#[test]
fn exit_code_0_counts_only_if_each_way_to_it_passes_the_test() {
    for errexit in [Errexit::On, Errexit::Unsure] {
        for &(script, expected) in FORMS {
            let reading = read(script, errexit);
            assert!(reading.test, "{script}");
            assert_eq!(reading.masked, expected == HIDDEN, "{script}");
        }
    }
}

// Claude Code runs a script as `eval '…' && pwd`, where `set -e` does nothing in
// zsh.
#[test]
fn set_e_ends_a_script_only_in_a_shell_of_its_own() {
    for (script, codex) in [
        ("set -e; cargo test; date", PASSED),
        ("set -euo pipefail\ncargo test\ncargo clippy", PASSED),
        ("set -eo pipefail; cargo test | tail; date", PASSED),
        (
            "set -eo pipefail; { cargo test; date; } | tail; date",
            PASSED,
        ),
        ("set -e; (cargo test); date", PASSED),
        ("set -e; if true; then cargo test; fi; date", PASSED),
        ("set -e; for i in 1 2; do cargo test $i; done; date", PASSED),
        ("set -e; { cargo test; } | tail", HIDDEN),
        (
            "set -e; if cargo test; then echo ok; else echo bad; fi",
            HIDDEN,
        ),
        ("set -e; [ -d nope ] && npm test; date", HIDDEN),
        ("set -e; cargo test && true; date", HIDDEN),
        ("set -e; set +e; cargo test; date", HIDDEN),
        ("set -e; { cargo test; date; } || exit 1", HIDDEN),
        ("set -e; ! cargo test; date", HIDDEN),
        ("set -e; x=$(cargo test; date); date", HIDDEN),
    ] {
        let hidden = |errexit| read(script, errexit).masked;
        assert_eq!(hidden(Errexit::On), codex == HIDDEN, "{script}");
        assert!(hidden(Errexit::Unsure), "{script}");
    }
}

#[test]
fn the_exit_code_of_each_command_can_be_hidden() {
    for (script, masked) in [
        ("npx tsc --noEmit", false),
        ("cd app && npm run lint", false),
        ("echo start; npm run build", false),
        ("rm -rf dist; npm run build", false),
        ("npm run build && ls dist | head", false),
        ("git commit -m \"$(cat log)\"", false),
        ("rg -n x src", false),
        ("docker exec app npm run lint", false),
        ("npx tsc --noEmit 2>&1 | tail -5", true),
        ("npm run lint | tail", true),
        ("npm run build; echo built", true),
        ("cargo fmt; cargo clippy", true),
        ("npm run lint || true", true),
        ("git diff | head", true),
        ("ls | head", true),
        ("find . -name x -exec node --check {} \\;", true),
        ("ls | xargs node --check", true),
        ("docker exec app sh -c 'npm run lint | tail'", true),
        ("ruff check --exit-zero", true),
        ("bash <<'EOF'\nnpm run lint\ndate\nEOF", true),
        ("eval 'npm run lint'", true),
    ] {
        let reading = read(script, Errexit::On);
        assert_eq!((reading.test, reading.masked), (false, masked), "{script}");
    }
}

// A script that hides its exit code, its output, and the code that it printed.
const PRINTED: &[(&str, &str, Option<i64>)] = &[
    ("npm test; echo \"exit=$?\"", "ok\nexit=0", Some(0)),
    ("npm test; echo \"exit=$?\"", "bad\nexit=101\n", Some(101)),
    ("npm test\necho exit=$?", "exit=1", Some(1)),
    ("npm test; echo $?", "0", Some(0)),
    (
        "npm test > log; echo \"== $? ==\"; tail log",
        "== 2 ==\nx",
        Some(2),
    ),
    ("cd app && npm test; echo \"exit $?\"", "exit 0", Some(0)),
    (
        "cd app; npm test && npm run lint; echo \"a: $?.\"",
        "a: 0.",
        Some(0),
    ),
    ("npm test; rc=$?; echo \"rc $rc\"", "rc 3", Some(3)),
    (
        "npm test; rc=$?; date; echo \"rc ${rc} end\"; ls",
        "rc 0 end\nx",
        Some(0),
    ),
    (
        "npm test | tail -5; echo \"exit=${pipestatus[1]}\"",
        "exit=1",
        Some(1),
    ),
    (
        "npm test | tail -5; rc=${pipestatus[1]}; echo \"rc $rc\"",
        "rc 0",
        Some(0),
    ),
    (
        "cd app && npm test | sort | head; echo e ${pipestatus[1]}",
        "e 0",
        Some(0),
    ),
    (
        "date | npm test | cat; echo \"e ${pipestatus[2]}\"",
        "e 0",
        Some(0),
    ),
    (
        "set -o pipefail; npm test | tail; echo \"exit=$?\"",
        "exit=1",
        Some(1),
    ),
    ("npm test; printf 'exit=%s\\n' $?", "exit=0", Some(0)),
    (
        "npm test; printf '\\nexit=%d of %s\\n' \"$?\" all",
        "exit=0 of all",
        Some(0),
    ),
    ("npm test; printf \"exit=$?\\n\"", "exit=0", Some(0)),
    ("(cd app; npm test; echo \"exit=$?\")", "exit=0", Some(0)),
    ("bash -c 'npm test; echo \"exit=$?\"'", "exit=0", Some(0)),
    (
        "npm test; echo \"a=$?\"; go test; echo \"b=$?\"",
        "a=0\nb=0",
        Some(0),
    ),
    (
        "npm test; echo \"a=$?\"; go test; echo \"b=$?\"",
        "a=2\nb=1",
        Some(2),
    ),
    (
        "for i in a b; do npm test $i; echo \"$i=$?\"; done",
        "a=1\nb=0",
        Some(1),
    ),
    (
        "npx tsc > log; echo \"tsc=$?\"; head log",
        "tsc=2\nx",
        Some(2),
    ),
    ("npm test; echo \"exit=$?\"; exit 0", "exit=1", Some(1)),
    // The output does not have the line once.
    ("npm test; echo \"exit=$?\"", "", None),
    ("npm test; echo \"exit=$?\"", "exit=0\nexit=1", None),
    ("npm test; echo \"exit=$?\"", "exit=0\nexit=0", None),
    ("npm test; echo \"exit=$?\"", "exit=0\n9 passedexit=1", None),
    ("npm test; echo \"exit=$?\"", "9 passedexit=0", None),
    ("npm test; echo \"exit=$?\"", "exit=0 (see log)", None),
    ("npm test; echo \"exit=$?\"", "exit=0\nexit=", None),
    ("npm test; echo \"exit=$?\"", "exit=0\nexit=1234", None),
    ("npm test; echo $?", "0\ntook 12", None),
    (
        "npm test; echo \"a=$?\"; go test; echo \"b=$?\"",
        "a=0",
        None,
    ),
    (
        "npm test; echo \"x=$?\"; go test; echo \"x=$?\"",
        "x=0\nx=0",
        None,
    ),
    ("npm test; echo \"exit=0\"", "exit=0", None),
    // The code is of another command.
    ("npm test; date; echo \"exit=$?\"", "exit=0", None),
    ("npm test; true \"$?\"; echo \"exit=$?\"", "exit=0", None),
    ("npm test; echo ok; echo \"exit=$?\"", "ok\nexit=0", None),
    (
        "npm test; t=$(date) rc=$?; echo \"exit=$rc\"",
        "exit=0",
        None,
    ),
    (
        "npm test; rc=$?; t=$(date); echo \"exit=$rc\"",
        "exit=1",
        Some(1),
    ),
    ("npm test | tail; echo \"exit=$?\"", "exit=0", None),
    ("npm test || true; echo \"exit=$?\"", "exit=0", None),
    ("npm test & echo \"exit=$?\"", "exit=0", None),
    ("! npm test; echo \"exit=$?\"", "exit=0", None),
    ("npm test | tail; go test; echo \"exit=$?\"", "exit=0", None),
    (
        "[ -d app ] && npm test; date; echo \"exit=$?\"",
        "exit=0",
        None,
    ),
    (
        "if [ -d app ]; then npm test; fi; echo \"exit=$?\"",
        "exit=0",
        None,
    ),
    ("npm test; rc=$?; rc=0; echo \"exit=$rc\"", "exit=0", None),
    ("npm test | tail; rc=$?; echo \"exit=$rc\"", "exit=0", None),
    // The wrong part of the pipe, or not in this shell.
    (
        "npm test | tail; echo \"exit=${pipestatus[2]}\"",
        "exit=0",
        None,
    ),
    (
        "npm test | tail; echo \"exit=${pipestatus[0]}\"",
        "exit=0",
        None,
    ),
    (
        "npm test | tail; echo \"exit=${pipestatus[3]}\"",
        "exit=0",
        None,
    ),
    (
        "npm test | tail; echo \"exit=${pipestatus[-1]}\"",
        "exit=0",
        None,
    ),
    (
        "npm test | tail; echo \"exit=${PIPESTATUS[0]}\"",
        "exit=0",
        None,
    ),
    (
        "npm test | tail; date; echo e ${pipestatus[1]}",
        "e 0",
        None,
    ),
    ("{ npm test | tail; }; echo e ${pipestatus[1]}", "e 0", None),
    (
        "bash -c 'npm test | tail; echo e ${pipestatus[1]}'",
        "e 0",
        None,
    ),
    ("time npm test | tail; echo e ${pipestatus[1]}", "e 0", None),
    ("rc=0; npm test; local rc=$?; echo e $rc", "e 0", None),
    ("npm test | head -1; echo e ${pipestatus[1]}", "e 141", None),
    ("npm test | tail; echo ${pipestatus[1]}", "0", None),
    // The line does not go to the output, or the text of it is not known.
    ("npm test; echo \"exit=$?\" > log", "exit=0", None),
    ("npm test; echo \"exit=$?\" | cat", "exit=0", None),
    ("npm test; x=$(echo \"exit=$?\")", "exit=0", None),
    ("npm test; { echo \"exit=$?\"; } > log", "exit=0", None),
    ("exec > log; npm test; echo \"exit=$?\"", "exit=0", None),
    ("npm test; echo \"$NAME=$?\"", "exit=0", None),
    ("npm test; echo \"$(date) exit=$?\"", "exit=0", None),
    ("npm test; echo -n \"exit=$?\"", "exit=0", None),
    ("npm test; printf 'exit=%s' $?", "exit=0", None),
    ("npm test; echo \"\\nexit=$?\"", "exit=0", None),
    ("npm test; echo === exit=$?", "exit=0", None),
    ("npm test; echo 'exit=$?'", "exit=0", None),
    ("npm test; echo \"exit=$? and $?\"", "exit=0 and 0", None),
    ("npm test; echo \"exit=1$?\"", "exit=10", None),
    // The reader does not follow it.
    ("t() { npm test; }; t; echo \"exit=$?\"", "exit=0", None),
];

#[test]
fn a_script_can_print_the_exit_code_that_it_hides() {
    for errexit in [Errexit::On, Errexit::Unsure] {
        for &(script, output, exit) in PRINTED {
            let reading = read(script, errexit);
            assert!(reading.masked, "{script}");
            let found = reading.proof.and_then(|proof| proof.exit(output));
            assert_eq!(found, exit, "{script}: {output}");
        }
    }
}
