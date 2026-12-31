mod exit;

use super::{Reading, run::Errexit};

fn read(script: &str, errexit: Errexit) -> Reading {
    super::read(script, "/repo", "/home/u", errexit)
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
        "(".repeat(20_000),
        "$(".repeat(20_000),
        "\"$(".repeat(20_000),
        "! ".repeat(20_000),
        "if ".repeat(20_000),
        "a && ".repeat(20_000),
        "a | ".repeat(20_000),
        "a; ".repeat(20_000),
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
fn a_long_pipeline_with_pipestatus_has_an_unknown_result() {
    let script = "a | ".repeat(30) + "cargo test; echo ${pipestatus[1]}";
    assert!(read(&script, Errexit::On).masked);
}

#[test]
fn a_stop_names_each_agent() {
    let names = |script: &str| -> Vec<String> {
        let calls = read(script, Errexit::On).herd_calls.into_iter();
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
