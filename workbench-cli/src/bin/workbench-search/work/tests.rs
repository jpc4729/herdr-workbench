use super::record;
use super::shell::{self, Errexit, Reading};
use super::store::Store;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::path::Path;

// All that the store has of a transcript after one more read.
fn saved(db: &Connection, path: &Path) -> Value {
    let store = Store::new(db, "/home/u").unwrap();
    let (row, log) = store.read("claude", path).unwrap();
    let keys = store.keys(row).unwrap().into_iter();
    let steps: Vec<_> = keys
        .map(|key| {
            let step = store.step(row, key.place).unwrap();
            assert_eq!(
                (&key.id, key.at, key.script),
                (&step.id, step.at, step.script)
            );
            json!([key.place, key.fact, step.script, step.record, step])
        })
        .collect();
    json!({"log":log,"steps":steps})
}

#[test]
fn a_saved_log_continues_at_any_line() {
    let at = |second: u32| format!("2026-01-02T03:04:{second:02}.000Z");
    let said = |second, content: Value| json!({"type":"user","timestamp":at(second),"message":{"content":content}});
    let call = |second, id: &str, name: &str, input: Value| {
        json!({"type":"assistant","timestamp":at(second),"message":{"model":"m","content":[
            {"type":"tool_use","id":id,"name":name,"input":input}]}})
    };
    let result = |second, id: &str, extra: Value| {
        json!({"type":"user","timestamp":at(second),"toolUseResult":extra,
            "message":{"content":[{"type":"tool_result","tool_use_id":id,"content":"ok"}]}})
    };
    let start = "herd.py start --run r --name look --template claude-reviewer";
    let lines: Vec<_> = [
        said(0, json!("first")),
        call(1, "c1", "Bash", json!({"command":start})),
        result(2, "c1", json!({"stdout":""})),
        call(3, "c2", "Bash", json!({"command":"cargo test"})),
        result(4, "c2", json!({"backgroundTaskId":"b1"})),
        call(5, "a1", "Agent", json!({"subagent_type":"reviewer"})),
        result(6, "a1", json!({"status":"async_launched","agentId":"x"})),
        call(7, "s1", "TaskStop", json!({"task_id":"b1"})),
        result(8, "s1", json!({})),
        said(9, json!("second")),
    ]
    .iter()
    .map(|line| format!("{line}\n"))
    .collect();
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("log.jsonl");
    let memory = || Connection::open_in_memory().unwrap();
    fs::write(&path, lines.concat()).unwrap();
    let whole = saved(&memory(), &path);
    assert_eq!(whole["steps"].as_array().unwrap().len(), 3);
    for split in 0..lines.len() {
        let db = memory();
        for lines in [&lines[..split], &lines[..]] {
            fs::write(&path, lines.concat()).unwrap();
            saved(&db, &path);
        }
        assert_eq!(saved(&db, &path), whole, "split at {split}");
    }
}

#[test]
fn a_time_is_ms_since_the_epoch() {
    for (text, ms) in [
        ("1970-01-01T00:00:00.000Z", Some(0)),
        ("2026-01-02T03:04:00.050Z", Some(1_767_323_040_050)),
        ("2028-02-29T23:59:59Z", Some(1_835_481_599_000)),
        ("2026-13-02T03:04:00.000Z", None),
        ("yesterday", None),
    ] {
        assert_eq!(record::time(&json!({"timestamp":text})), ms, "{text}");
    }
}

#[test]
fn a_parse_leaves_out_image_data() {
    let line = json!({"type":"user","message":{"content":[
        {"type":"image","source":{"type":"base64","data":"AAAA"}}]}});
    let record = record::parse("claude", line.to_string().as_bytes()).unwrap();
    assert_eq!(
        record["message"]["content"],
        json!([{"type":"image","source":{"type":"base64"}}])
    );
}

fn read(script: &str, errexit: Errexit) -> Reading {
    shell::read(script, "/repo", "/home/u", errexit)
}

#[test]
fn a_test_command_runs_a_runner_or_a_task_named_test_or_check() {
    for script in [
        "cargo test --locked",
        "cd app && FOO=1 cargo +nightly nextest run",
        "quiet pnpm --filter web test:unit",
        "npx vitest run",
        "pnpm exec playwright test",
        "uv run --with x pytest -q",
        "uv --directory app run pytest",
        "timeout -k 5 60 python3.13 -m pytest",
        "just full-check",
        "bun test",
        "node --import tsx --test",
        "node scripts/test-app.mjs",
        "python3 -I scripts/test_app.py",
        "scripts/setup/test-apply.sh name",
        "bash -lc 'go test ./...'",
        "bash -euo pipefail -c 'cargo test'",
        "for m in a b; do node test-$m.mjs || exit 1; done",
        "nice -n 10 npm -w web test",
        "make -s -j 4 test",
        "nx run app:test",
        "out=$(cargo test)",
        "case $x in a) cargo test;; esac",
        "bash -c 'case $x in a) cargo test;; esac'",
        "bun scripts/test-app.ts",
        "bun run test:unit",
    ] {
        assert!(read(script, Errexit::On).test, "{script}");
    }
    for script in [
        "",
        "test -f Cargo.toml",
        "/bin/test -f Cargo.toml",
        "[ -f test ]",
        "[[ -f a && -n test ]]",
        "git checkout test",
        "git commit -m 'run cargo test'",
        "git commit -m \"$(cat <<'EOF'\ndon't (cargo test\nEOF\n)\"",
        "echo \"a && pytest\"",
        "cat > note.md <<'EOF'\npytest\nEOF",
        "# cargo test",
        "rg pytest tests/",
        "command -v pytest",
        "cargo check",
        "pnpm add vitest",
        "npm run build > test",
        "bash -c 'cargo build'",
        "make build CHECK=1",
        "gradle build -x test",
        "gradle :test-utils:build",
        "nx build test-utils",
        "mvn package -DskipTests test",
        "bun -e 'console.log(x.tests.length)'",
        "bun --print 'run(test)'",
        "bun run -e 'test'",
        "bun scripts/test-data/gen.ts",
        "pytest --cache-show",
        "task --status test",
    ] {
        assert!(!read(script, Errexit::On).test, "{script}");
    }
}

#[test]
fn a_command_that_only_checks_or_lists_runs_no_test() {
    for script in [
        "cargo test --help",
        "cargo test -h",
        "cargo test --no-run",
        "cargo test -- --list",
        "cargo nextest list",
        "bash -n scripts/test.sh",
        "bash -xn scripts/test.sh",
        "bash -o noexec scripts/test.sh",
        "zsh -n scripts/test.zsh",
        "sh -nc 'cargo test'",
        "node --check scripts/test-x.mjs",
        "node -c scripts/test-x.mjs",
        "node -e 'x' scripts/test-x.mjs",
        "python3 -m py_compile scripts/test_x.py",
        "ruby -wc scripts/test.rb",
        "perl -c scripts/test.pl",
        "make -n test",
        "make -kn test",
        "make -Bnj4 test",
        "make --dry-run test",
        "make --just full-check",
        "make -q test",
        "make -t test",
        "just --show full-check",
        "just -s full-check",
        "just --dry-run full-check",
        "just -n full-check",
        "just --list",
        "scripts/check --fmt",
        "task --dry test",
        "rake -n test",
        "gradle test --dry-run",
        "gradle -m test",
        "turbo run test --dry=json",
        "nx show project test",
        "vitest list",
        "npx vitest --config a.ts list",
        "pytest --co",
        "pytest -q --collect-only",
        "pytest --fixtures",
        "npm test -- --listTests",
        "playwright test --list",
        "bats --count test.bats",
        "bats -c test.bats",
        "ctest -N",
        "tox -l",
        "nox --list",
        "go test -c ./...",
        "go test -list . ./...",
        "go test -run '^$' -bench . ./...",
        "dotnet test -t",
        "swift test list",
        "xcodebuild -dry-run test",
    ] {
        assert!(!read(script, Errexit::On).test, "{script}");
    }
}

// What exit code 0 of a script says. Each line was compared with bash and zsh,
// with programs that pass or fail.
const PASSED: &str = "passed";
const HIDDEN: &str = "hidden";
const FORMS: [(&str, &str); 131] = [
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
    ("cargo build; cargo test 2>&1\n", PASSED),
    ("cargo test && git status | head", PASSED),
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
    ("npm test; rc=$?; [[ $x == a ]]; exit $rc", PASSED),
    ("npm test; rc=$?; printf %n rc; exit $rc", HIDDEN),
    // zsh can end these scripts with exit code 0 before the test.
    ("n=3.13.1; [[ $n -ge 3 ]] || exit 1; npm test", HIDDEN),
    ("v=$(node -v); [[ $v -ge 20 ]]; npm test", HIDDEN),
    ("n=3; [[ $n -ge 3 ]] || exit 1; npm test", PASSED),
    ("npm test; rc=$?; [[ $rc -eq 0 ]]; exit $rc", PASSED),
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
        for (script, expected) in FORMS {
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
const PRINTED: [(&str, &str, Option<i64>); 77] = [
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
        "cd app && npm test | rg x | head; echo e ${pipestatus[1]}",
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
        for (script, output, exit) in PRINTED {
            let reading = read(script, errexit);
            assert!(reading.masked, "{script}");
            let found = reading.proof.and_then(|proof| proof.exit(output));
            assert_eq!(found, exit, "{script}: {output}");
        }
    }
}

#[test]
fn a_command_tells_its_folder_or_nothing() {
    for (script, folder) in [
        ("cargo test", Some("/repo")),
        ("cd app && cargo test", Some("/repo/app")),
        ("cd ../copy && cargo test", Some("/repo/../copy")),
        ("cd /tmp/copy && cargo test; cd /repo", Some("/tmp/copy")),
        ("cd /tmp/copy || exit 1; cargo test", Some("/tmp/copy")),
        ("cd /repo; cargo test", Some("/repo")),
        ("S=/tmp/copy; cd $S && cargo test", Some("/tmp/copy")),
        (
            "S=\"$HOME/x\"; cd \"$S/a\" && cargo test",
            Some("/home/u/x/a"),
        ),
        ("cd ~/x && cargo test", Some("/home/u/x")),
        ("cd && cargo test", Some("/home/u")),
        ("(cd /tmp/copy && cargo test)", Some("/tmp/copy")),
        ("(cd /tmp/copy && date); cargo test", Some("/repo")),
        (
            "mkdir -p /tmp/copy && cd /tmp/copy && cargo test",
            Some("/tmp/copy"),
        ),
        ("pushd /tmp/copy && cargo test", Some("/tmp/copy")),
        ("bash -c 'cd /tmp/copy && cargo test'", Some("/tmp/copy")),
        (
            "cargo test --manifest-path /tmp/copy/Cargo.toml",
            Some("/tmp/copy"),
        ),
        ("make -C /tmp/copy test", Some("/tmp/copy")),
        ("make -C/tmp/copy test", Some("/tmp/copy")),
        ("make --directory=/tmp/copy test", Some("/tmp/copy")),
        ("npm --prefix /tmp/copy test", Some("/tmp/copy")),
        ("pnpm -C app test", Some("/repo/app")),
        ("yarn --cwd app test", Some("/repo/app")),
        ("just -f /tmp/copy/justfile full-check", Some("/tmp/copy")),
        ("uv run --directory /tmp/copy pytest", Some("/tmp/copy")),
        ("env -C /tmp/copy cargo test", Some("/tmp/copy")),
        ("git -C /tmp/copy status", Some("/tmp/copy")),
        ("echo a; cd app && npm run lint", Some("/repo/app")),
        ("chdir app && cargo test", Some("/repo/app")),
        ("HOME=/tmp/copy; cd && cargo test", Some("/tmp/copy")),
        ("pytest -k \"$NAME\" tests/*.py", Some("/repo")),
        ("make -j \"$(nproc)\" test", Some("/repo")),
        ("npx vitest run --outputFile=$OUT", Some("/repo")),
        ("HOME=/tmp/copy cd && cargo test", None),
        ("HOME=/tmp/copy bash -c 'cd && cargo test'", None),
        ("HOME=/tmp/copy; bash -c 'cd && cargo test'", None),
        ("env HOME=/tmp/copy bash -c 'cd && cargo test'", None),
        ("HOME=/tmp/copy cargo test", Some("/repo")),
        ("make -j$(nproc) test", Some("/repo")),
        ("mvn -f$COPY/pom.xml test", None),
        ("python3 -m unittest discover -s$COPY", None),
        ("python3 -m pytest \"$COPY\"", None),
        ("python3 -m unittest discover -s \"$COPY\"", None),
        ("npx jest --rootDir=$COPY", None),
        ("bash check.sh \"$COPY\"", None),
        ("make test DIR=$COPY", None),
        ("x=app; x+=/..; cd $x && cargo test", None),
        // The shell can also stay where it was.
        ("cd /tmp/copy; cargo test", None),
        ("cd \"$NOPE\" && cargo test", None),
        ("cd /tmp/co* && cargo test", None),
        ("cd - && cargo test", None),
        ("pushd app && popd && cargo test", None),
        ("CDPATH=/tmp cd copy && cargo test", None),
        ("cd a && cargo test && cd ../b && cargo test", None),
        ("make -C \"$NOPE\" test", None),
        ("eval 'cd /tmp'; cargo test", None),
    ] {
        let place = read(script, Errexit::On).place;
        let found = place.as_ref().map(|place| place.folder.as_str());
        assert_eq!(found, folder, "{script}");
    }
}

#[test]
fn a_test_names_the_places_outside_its_folder() {
    for (script, targets) in [
        (
            "npm test -- --reporter=dot ../other/a.test.js",
            &["../other/a.test.js"][..],
        ),
        ("npx jest --no-cache /other/x", &["/other/x"]),
        ("make test DIR=../other", &["../other"]),
        ("make test LOG=/tmp/x.log", &[]),
    ] {
        let place = read(script, Errexit::On).place.unwrap();
        assert_eq!(place.targets, targets, "{script}");
    }
}

#[test]
fn a_very_deep_or_long_script_is_not_followed() {
    for script in [
        "(".repeat(100_000),
        "$(".repeat(100_000),
        "\"$(".repeat(100_000),
        "! ".repeat(100_000),
        "if ".repeat(100_000),
        "a && ".repeat(100_000),
        "a | ".repeat(100_000),
        "a; ".repeat(100_000),
    ] {
        let reading = read(&(script.clone() + "cargo test"), Errexit::On);
        assert!(
            reading.masked && reading.place.is_none(),
            "{}",
            &script[..5]
        );
    }
}

#[test]
fn a_long_pipe_takes_no_long_time() {
    let script = "a | ".repeat(30) + "cargo test; echo ${pipestatus[1]}";
    assert!(read(&script, Errexit::On).masked);
}

#[test]
fn a_stop_names_each_agent() {
    let names = |script: &str| -> Vec<String> {
        let calls = read(script, Errexit::On).workbench.into_iter();
        calls.map(|call| call.name).collect()
    };
    assert_eq!(
        names("herd.py stop one --force --run r two"),
        ["one", "two"]
    );
    assert_eq!(names("herd.py stop --run r"), [""]);
    assert_eq!(names("herd.py send --run r one 'the text'"), ["one"]);
    assert_eq!(
        names("for w in a b; do herd.py ack --run r $w; done"),
        ["a", "b"]
    );
}
