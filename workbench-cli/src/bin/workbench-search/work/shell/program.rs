//! Which program a command runs, such as a test runner, and on which folders.

use super::lex::assignment;

// One word of a call after its expansions.
#[derive(Clone, Debug, Default)]
pub(super) struct Arg {
    pub(super) text: String,
    // Whether `text` is the value. If not, it has the names of variables.
    pub(super) known: bool,
    // Whether the shell can make more words, no word or an option of it.
    pub(super) loose: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Kind {
    // It runs no command.
    Nothing,
    Other,
    // A shell with a script as text.
    Shell(Options),
    Test,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) struct Options {
    pub(super) errexit: bool,
    pub(super) pipefail: bool,
}

// What the words of a call say about the program that it runs.
#[derive(Debug)]
pub(super) struct Call<'a> {
    pub(super) kind: Kind,
    // The words from the program on, after wrappers such as `npx`.
    pub(super) words: &'a [Arg],
    // Whether exit code 0 means that all of its work passed.
    pub(super) sure: bool,
    // The program takes the place of the shell.
    pub(super) replaces: bool,
    // The folders that it goes to, one from the other. None is not known.
    pub(super) moves: Vec<Option<String>>,
    // The files and folders that it works on, which can be in another checkout.
    pub(super) targets: Vec<Option<String>>,
}

const RUNNERS: [&str; 12] = [
    "ava", "bats", "ctest", "jest", "mocha", "nox", "phpunit", "py.test", "pytest", "rspec", "tox",
    "vitest",
];
// Each of these runs tests with its own `test` command.
const TOOLCHAINS: [&str; 11] = [
    "cargo", "dart", "deno", "dotnet", "flutter", "forge", "go", "mix", "rails", "swift", "zig",
];
const PACKAGE_MANAGERS: [&str; 4] = ["bun", "npm", "pnpm", "yarn"];
const TASK_RUNNERS: [&str; 11] = [
    "gmake",
    "gradle",
    "gradlew",
    "just",
    "make",
    "mvn",
    "nx",
    "rake",
    "task",
    "turbo",
    "xcodebuild",
];
const INTERPRETERS: [&str; 6] = ["node", "perl", "python", "ruby", "ts-node", "tsx"];
const SHELLS: [&str; 3] = ["bash", "sh", "zsh"];
// Words before a command that are not part of it.
const KEYWORDS: [&str; 10] = [
    "!", "{", "do", "elif", "else", "if", "then", "time", "until", "while",
];

// Commands that run the rest of their words as a command. Each has its options,
// and then those whose value is the next word.
const WRAPPERS: [(&str, &[&str], &[&str]); 13] = [
    ("bunx", &["--bun", "-b"], &["--package", "-p"]),
    ("caffeinate", &["-d", "-i", "-m", "-s", "-u"], &["-t", "-w"]),
    ("command", &["-p"], &[]),
    ("env", &["-", "-i"], &["-C", "-u", "--chdir", "--unset"]),
    ("exec", &["-c", "-l"], &["-a"]),
    ("nice", &[], &["-n"]),
    ("nohup", &[], &[]),
    (
        "npx",
        &["--no", "--no-install", "--quiet", "--yes", "-q", "-y"],
        &["--package", "--prefix", "-p"],
    ),
    ("quiet", &[], &[]),
    ("sudo", &["-E", "-H", "-n"], &["-g", "-u"]),
    ("time", &["-h", "-l", "-p"], &["-o"]),
    ("uv run", UV, UV_VALUED),
    (
        "uvx",
        &["--isolated", "--quiet", "--refresh", "-q"],
        &["--from", "--python", "--with", "-p"],
    ),
];
const UV: &[&str] = &[
    "--active",
    "--all-extras",
    "--all-groups",
    "--all-packages",
    "--dev",
    "--exact",
    "--frozen",
    "--isolated",
    "--locked",
    "--no-dev",
    "--no-project",
    "--no-sync",
    "--offline",
    "--quiet",
    "-q",
];
const UV_VALUED: &[&str] = &[
    "--directory",
    "--extra",
    "--group",
    "--index-url",
    "--only-group",
    "--package",
    "--project",
    "--python",
    "--with",
    "--with-editable",
    "--with-requirements",
    "-p",
];

// Options of the package managers, toolchains and task runners whose value is
// the next word.
const VALUED: [&str; 26] = [
    "-C",
    "-F",
    "-configuration",
    "-destination",
    "-f",
    "-p",
    "-pl",
    "-project",
    "-scheme",
    "-sdk",
    "-target",
    "-workspace",
    "--cwd",
    "--dir",
    "--directory",
    "--exclude-task",
    "--filter",
    "--justfile",
    "--manifest-path",
    "--package",
    "--prefix",
    "--project",
    "--project-dir",
    "--projects",
    "--with",
    "--working-directory",
];

// Options with which a program runs no test, without their dashes.
const IDLE: [&str; 44] = [
    "cacheshow",
    "clearcache",
    "co",
    "collectonly",
    "dry",
    "dryrun",
    "dump",
    "evaluate",
    "fixtures",
    "fixturespertest",
    "fmt",
    "graph",
    "help",
    "init",
    "justprint",
    "list",
    "listall",
    "listenvs",
    "listfiles",
    "listgroups",
    "listreporters",
    "listsessions",
    "listsuites",
    "listtestfiles",
    "listtests",
    "markers",
    "norun",
    "notest",
    "printlabels",
    "question",
    "recon",
    "setuponly",
    "setupplan",
    "show",
    "showconfig",
    "showonly",
    "skiptests",
    "status",
    "summary",
    "testnoexec",
    "touch",
    "variables",
    "version",
    "versions",
];
// Short options of a program with which it runs no test, and those that have a
// value in the same word.
const IDLE_SHORT: [(&[&str], &str, &str); 17] = [
    (&["cargo"], "hV", "pjFZ"),
    (&["make", "gmake"], "nqthv", "CfIjloWOE"),
    (&["just"], "nlshVec", "fd"),
    (&["rake"], "nTPDWh", "fIrRN"),
    (&["task"], "nlah", "dtoC"),
    (&["gradle", "gradlew"], "mhv", "pbgIPDx"),
    (&["mvn"], "vh", "plfPDTs"),
    (&["pytest", "py.test"], "hV", "ckmoprnW"),
    (&["jest", "vitest", "ava"], "hv", "tcrw"),
    (&["mocha"], "hV", "gfrtuRC"),
    (&["bats"], "chv", "fjF"),
    (&["ctest"], "Nh", "RELjCOST"),
    (&["nox", "tox"], "lah", "ecfsrkpt"),
    (&["phpunit", "rspec"], "hv", "cdretfIOP"),
    (&["dotnet", "forge", "swift"], "lth", "cvfo"),
    (
        &["playwright", "cypress", "deno", "dart", "flutter"],
        "hVv",
        "cgjsbt",
    ),
    (
        &["bun", "npm", "pnpm", "yarn", "nx", "turbo"],
        "hv",
        "wCFtpc",
    ),
];
// The same for interpreters, which have them before the script.
const NO_SCRIPT: [(&[&str], &str, &str, &[&str]); 4] = [
    (
        &["node", "ts-node", "tsx"],
        "cehipv",
        "rC",
        &["check", "eval", "print"],
    ),
    (&["python"], "chV", "mWX", &[]),
    (&["ruby"], "cehv", "IrEKF", &[]),
    (&["perl"], "ceEhvV", "ImM", &[]),
];
// Commands of the runners that run no test.
const LISTERS: [&str; 12] = [
    "bench", "config", "depends", "devenv", "devenvs", "graph", "help", "init", "l", "list",
    "show", "tasks",
];
// Options with which a program can pass although work failed or did not run.
const LENIENT: [&str; 11] = [
    "changed",
    "changedsince",
    "exitzero",
    "failnever",
    "ifpresent",
    "ignoreerrors",
    "lastcommit",
    "notests",
    "onlychanged",
    "passwithnotests",
    "suppressnotestexitcode",
];
// Programs that run other commands in ways that this reader does not follow.
const UNREAD: [&str; 11] = [
    "concurrently",
    "entr",
    "expect",
    "find",
    "parallel",
    "script",
    "ssh",
    "su",
    "tmux",
    "watch",
    "xargs",
];

// The options of each program that name its folder, and those that name a file
// in it.
const FOLDERS: [(&[&str], &[&str], &[&str]); 15] = [
    (&["cargo"], &["-C"], &["--manifest-path"]),
    (&["ctest"], &["--test-dir"], &[]),
    (&["env"], &["-C", "--chdir"], &[]),
    (&["forge"], &["--root"], &[]),
    (&["git", "go"], &["-C"], &[]),
    (&["gradle", "gradlew"], &["-p", "--project-dir"], &[]),
    (
        &["just"],
        &["-d", "--working-directory"],
        &["-f", "--justfile"],
    ),
    (&["make", "gmake"], &["-C", "--directory"], &[]),
    (&["mvn"], &[], &["-f", "--file"]),
    (&["npm", "npx"], &["-C", "--prefix"], &[]),
    (&["pnpm"], &["-C", "--dir"], &[]),
    (&["swift"], &["-C", "--package-path"], &[]),
    (&["task"], &["-d", "--dir"], &["-t", "--taskfile"]),
    (&["uv", "uv run"], &["--directory"], &[]),
    (&["bun", "turbo", "yarn"], &["--cwd"], &[]),
];

// The options of a call that a program reads itself.
fn own(args: &[Arg]) -> &[Arg] {
    let end = args.iter().position(|arg| arg.text == "--");
    &args[..end.unwrap_or(args.len())]
}

// Whether pytest still runs its tests with these options.
pub(super) fn runs_pytest(options: &str) -> bool {
    let words = std::iter::once("pytest").chain(options.split_whitespace());
    let words: Vec<_> = words
        .map(|text| Arg {
            text: text.to_owned(),
            ..Arg::default()
        })
        .collect();
    let call = call(&words);
    call.kind == Kind::Test && call.sure
}

fn base(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or_default()
}

// The name of a long option, as in `--list-tests` and `--listTests=x`.
fn long(word: &str) -> Option<String> {
    let name = word.strip_prefix("--")?.split('=').next()?;
    Some(name.replace(['-', '_'], "").to_lowercase())
}

fn has_long(args: &[Arg], names: &[&str]) -> bool {
    args.iter()
        .filter_map(|arg| long(&arg.text))
        .any(|name| names.contains(&name.as_str()))
}

// Whether one of the joined letters of an option is one of `letters`.
pub(super) fn has_short(args: &[Arg], letters: &str, valued: &str) -> bool {
    args.iter()
        .filter(|arg| !arg.text.starts_with("--"))
        .filter_map(|arg| arg.text.strip_prefix('-'))
        .any(|word| {
            word.chars()
                .take_while(|c| !valued.contains(*c))
                .any(|c| letters.contains(c))
        })
}

// The words that are no options and not the value of one.
fn operands<'a>(args: &'a [Arg], valued: &[&str]) -> Vec<&'a [Arg]> {
    let mut found = Vec::new();
    let mut i = 0;
    while let Some(arg) = args.get(i) {
        if arg.text.starts_with('-') {
            i += usize::from(valued.contains(&arg.text.as_str()));
        } else {
            found.push(&args[i..]);
        }
        i += 1;
    }
    found
}

// A name such as `test`, `test:unit` or `full-check`, but not `checkout`.
fn task(name: &str) -> bool {
    name.split(|c: char| !c.is_alphanumeric()).any(|word| {
        ["check", "checks", "test", "tests"]
            .iter()
            .any(|w| word.eq_ignore_ascii_case(w))
    })
}

fn script(path: &str) -> bool {
    task(base(path))
}

pub(super) fn call(words: &[Arg]) -> Call<'_> {
    let mut call = Call {
        kind: Kind::Nothing,
        words,
        sure: true,
        replaces: false,
        moves: Vec::new(),
        targets: Vec::new(),
    };
    call.unwrap();
    let Some((program, args)) = call.words.split_first() else {
        return call;
    };
    // The name of the program can be anything, but its exit code is its own.
    let tool = tool(&program.text);
    call.sure &= !UNREAD.contains(&tool)
        && (SHELLS.contains(&tool)
            || INTERPRETERS.contains(&tool)
            || script(&program.text)
            || !has_long(args, &LENIENT))
        && !runs_shell(args);
    call.kind = if SHELLS.contains(&tool) {
        call.shell(args)
    } else {
        call.targets.extend(paths(args));
        match test(tool, program, args, &mut call.targets) {
            Some(sure) => {
                // One of them can be an option with which no test runs.
                let args = before_script(tool, program, args);
                call.sure &= sure && !args.iter().any(|arg| arg.loose);
                Kind::Test
            }
            None => Kind::Other,
        }
    };
    call.moves.extend(folders(tool, own(args)));
    call
}

// The words that a program reads itself, and not its script or recipe.
fn before_script<'a>(tool: &str, program: &Arg, args: &'a [Arg]) -> &'a [Arg] {
    let end = if runs_module(tool, args) {
        None
    } else if INTERPRETERS.contains(&tool) || tool == "just" {
        operands(args, &VALUED)
            .first()
            .map(|rest| args.len() - rest.len() + 1)
    } else {
        script(&program.text).then_some(0)
    };
    &args[..end.unwrap_or(args.len())]
}

// Whether Python runs a module, as in `python3 -m pytest`, which reads the
// words after its name itself.
fn runs_module(tool: &str, args: &[Arg]) -> bool {
    let options = args.iter().take_while(|arg| arg.text.starts_with('-'));
    tool == "python" && options.last().is_some_and(|arg| arg.text.ends_with('m'))
}

// The name without its folder and version, as in python3.13.
fn tool(path: &str) -> &str {
    base(path).trim_end_matches(|c: char| c.is_ascii_digit() || c == '.')
}

impl Call<'_> {
    // Drop the assignments and wrappers before the program.
    fn unwrap(&mut self) {
        while let Some((first, rest)) = self.words.split_first() {
            let name = base(&first.text);
            let second = rest.first().map_or("", |arg| arg.text.as_str());
            if KEYWORDS.contains(&first.text.as_str()) || assignment(&first.text).is_some() {
                self.words = rest;
            } else if matches!(name, "timeout" | "gtimeout") {
                self.options(
                    rest,
                    &["--foreground", "--preserve-status", "-v"],
                    &["--kill-after", "--signal", "-k", "-s"],
                );
                self.words = self.words.get(1..).unwrap_or_default();
            } else if let Some(run) = uv_run(name, rest) {
                let before = &rest[..rest.len() - run.len()];
                self.moves.extend(folders("uv", before));
                self.wrapped("uv run", run);
            } else if matches!(
                (name, second),
                ("poetry", "run") | ("bundle" | "mise", "exec")
            ) || PACKAGE_MANAGERS.contains(&name)
                && matches!(second, "exec" | "dlx" | "x")
            {
                self.options(&rest[1..], &["--yes", "-y"], &["--package"]);
            } else if name == "command" && matches!(second, "-v" | "-V") {
                // It only looks for a program.
                self.words = &[];
            } else if WRAPPERS.iter().any(|(wrapper, ..)| *wrapper == name) {
                self.replaces |= name == "exec" && !rest.is_empty();
                self.wrapped(name, rest);
            } else {
                return;
            }
        }
    }
}

impl<'a> Call<'a> {
    fn wrapped(&mut self, name: &str, rest: &'a [Arg]) {
        let found = WRAPPERS.iter().find(|(wrapper, ..)| *wrapper == name);
        let (_, flags, valued) = found.unwrap_or(&("", &[], &[]));
        self.options(rest, flags, valued);
        let used = rest.len() - self.words.len();
        self.moves.extend(folders(name, &rest[..used]));
    }

    // Skip the options of a wrapper.
    fn options(&mut self, mut rest: &'a [Arg], flags: &[&str], valued: &[&str]) {
        while let Some((first, next)) = rest.split_first()
            && first.text.starts_with('-')
        {
            rest = next;
            let text = first.text.as_str();
            if text == "--" {
                break;
            }
            let name = text.split('=').next().unwrap_or_default();
            if valued.contains(&text) {
                rest = rest.get(1..).unwrap_or_default();
            } else {
                self.sure &= flags.contains(&text) || valued.contains(&name);
            }
        }
        self.words = rest;
    }

    fn shell(&mut self, args: &'a [Arg]) -> Kind {
        let mut options = Options::default();
        let mut command = false;
        let mut idle = false;
        let mut at = 0;
        while let Some(arg) = args.get(at).filter(|arg| arg.text.starts_with(['-', '+'])) {
            at += 1;
            if arg.text.starts_with("--") {
                idle |= matches!(arg.text.as_str(), "--help" | "--version");
                continue;
            }
            for c in arg.text.chars().skip(1) {
                match c {
                    'c' => command = true,
                    'e' => options.errexit = true,
                    'n' | 'D' => idle = true,
                    'o' => {
                        match args.get(at).map_or("", |arg| arg.text.as_str()) {
                            "errexit" => options.errexit = true,
                            "pipefail" => options.pipefail = true,
                            "noexec" => idle = true,
                            "nounset" | "xtrace" => {}
                            _ => self.sure = false,
                        }
                        at += 1;
                    }
                    'f' | 'i' | 'l' | 'u' | 'v' | 'x' => {}
                    _ => self.sure = false,
                }
            }
            self.sure &= arg.text.starts_with('-');
        }
        let Some(target) = args.get(at) else {
            // It reads its script from a file that this reader does not see.
            self.sure &= idle;
            return Kind::Other;
        };
        if idle {
            return Kind::Other;
        }
        if command {
            self.words = &args[at..];
            return Kind::Shell(options);
        }
        self.targets.push(target.known.then(|| target.text.clone()));
        self.targets.extend(paths(&args[at + 1..]));
        if script(&target.text) && !has_long(&args[at..], &IDLE) {
            Kind::Test
        } else {
            Kind::Other
        }
    }
}

// The words after `uv run`, also with options before `run`.
fn uv_run<'a>(name: &str, rest: &'a [Arg]) -> Option<&'a [Arg]> {
    if name != "uv" {
        return None;
    }
    let run = *operands(rest, UV_VALUED).first()?;
    (run[0].text == "run").then(|| &run[1..])
}

// Whether a program gets a script for another shell, as `docker exec x sh -c`.
fn runs_shell(args: &[Arg]) -> bool {
    args.windows(2).any(|pair| {
        SHELLS.contains(&base(&pair[0].text))
            && pair[1].text.starts_with('-')
            && pair[1].text.ends_with('c')
    })
}

// The values of the options in `names`, as `-C x`, `-Cx` or `--dir=x`.
fn values<'a>(args: &'a [Arg], names: &[&str]) -> Vec<(&'a str, bool)> {
    let mut found = Vec::new();
    for (i, arg) in args.iter().enumerate() {
        for name in names {
            if arg.text == *name {
                found.extend(args.get(i + 1).map(|next| (next.text.as_str(), next.known)));
            } else if let Some(value) = arg.text.strip_prefix(name)
                && let Some(value) = value.strip_prefix('=').or((*name == "-C").then_some(value))
            {
                found.push((value, arg.known));
            }
        }
    }
    found
}

fn folders(tool: &str, args: &[Arg]) -> Vec<Option<String>> {
    let Some((_, folders, files)) = FOLDERS.iter().find(|(tools, ..)| tools.contains(&tool)) else {
        return Vec::new();
    };
    let found = values(args, folders);
    if !found.is_empty() {
        return found
            .into_iter()
            .map(|(value, known)| known.then(|| value.to_owned()))
            .collect();
    }
    let parent = |value: &str| match value.rsplit_once('/') {
        Some(("", _)) => "/".to_owned(),
        Some((folder, _)) => folder.to_owned(),
        None => ".".to_owned(),
    };
    values(args, files)
        .into_iter()
        .map(|(value, known)| known.then(|| parent(value)))
        .collect()
}

// The words that name a place outside the folder of the call, or None for one
// that can. The places for output do not count.
fn paths(args: &[Arg]) -> Vec<Option<String>> {
    let mut option = "";
    let mut found = Vec::new();
    for arg in args {
        let text = arg.text.as_str();
        let short = text.starts_with('-') && !text.starts_with("--");
        let (name, value) = match text.split_once('=') {
            Some((name, value)) if name.starts_with('-') => (name, value),
            // Such as `-f/copy/pom.xml`.
            _ if short && text.len() > 2 && text.is_char_boundary(2) => text.split_at(2),
            // Such as `DIR=../copy` for make.
            _ => assignment(text).unwrap_or((option, text)),
        };
        // The next word can be the value of this option.
        let takes = text.starts_with('-') && !text.contains('=') && !text.starts_with("--no-");
        option = if takes { text } else { "" };
        // A place for output, a number of jobs or a filter by name.
        let other = matches!(name, "-j" | "-k" | "-o")
            || [
                "cache", "data", "log", "out", "report", "target", "temp", "tmp", "xml",
            ]
            .iter()
            .any(|word| name.to_lowercase().contains(word));
        let outside = value.starts_with('/') || value.split('/').any(|part| part == "..");
        if other || value.starts_with("/dev/") {
            continue;
        }
        if !arg.known && (outside || value.starts_with(['$', '~'])) {
            found.push(None);
        } else if arg.known && outside {
            // Such as a test in a file for pytest.
            found.push(value.split("::").next().map(str::to_owned));
        }
    }
    found
}

// A test command runs a test runner or a task named test or check. The value
// says whether exit code 0 means that the tests ran and passed.
fn test(
    tool: &str,
    program: &Arg,
    args: &[Arg],
    targets: &mut Vec<Option<String>>,
) -> Option<bool> {
    let path = program.text.as_str();
    if has_long(args, &IDLE) || tool == "bats" && has_long(args, &["count"]) {
        return None;
    }
    let short = IDLE_SHORT.iter().find(|(tools, ..)| tools.contains(&tool));
    if short.is_some_and(|(_, letters, valued)| has_short(own(args), letters, valued)) {
        return None;
    }
    let more: &[&str] = match tool {
        "gradle" | "gradlew" => &["-x"],
        "npm" => &["-w", "--workspace"],
        _ => &[],
    };
    let words = operands(own(args), &[&VALUED, more].concat());
    let mut names = words
        .iter()
        .map(|w| w[0].text.as_str())
        // As in `cargo +nightly` or `make CHECK=1`.
        .filter(|w| !w.starts_with('+') && assignment(w).is_none());
    if INTERPRETERS.contains(&tool) {
        return interpreter(tool, args, targets);
    }
    if TOOLCHAINS.contains(&tool) {
        return match (names.next()?, names.next()) {
            ("nextest", Some("r" | "run")) => Some(true),
            ("test", next) => (!(tool == "swift" && next == Some("list")
                || tool == "go" && go_idle(args)))
            .then_some(true),
            _ => None,
        };
    }
    if PACKAGE_MANAGERS.contains(&tool) {
        let first = words
            .iter()
            .find(|w| !matches!(w[0].text.as_str(), "run" | "run-script"))?;
        let name = first[0].text.as_str();
        if tool == "bun" {
            let options = &args[..args.len() - first.len()];
            if has_short(options, "ep", "") || has_long(options, &["eval", "print"]) {
                return None;
            }
            if name.contains('/') {
                targets.push(first[0].known.then(|| name.to_owned()));
                return script(name).then_some(true);
            }
        }
        if task(name) {
            return Some(true);
        }
        let inner = call(first);
        return (inner.kind == Kind::Test).then_some(inner.sure);
    }
    if TASK_RUNNERS.contains(&tool) {
        return tasks(tool, args, &names.collect::<Vec<_>>());
    }
    if RUNNERS.contains(&base(path)) {
        targets.extend(words.iter().map(|w| Some(w[0].text.clone())).filter(
            // A place in the folder can be another checkout.
            |w| w.as_ref().is_some_and(|w| w.contains('/')),
        ));
        let command = names.find(|w| {
            matches!(*w, "dev" | "r" | "related" | "run" | "watch") || LISTERS.contains(w)
        });
        if matches!(tool, "tox" | "vitest") && command.is_some_and(|w| LISTERS.contains(&w)) {
            return None;
        }
        return Some(!(tool == "jest" && has_short(args, "o", "tcrw")));
    }
    if matches!(
        (tool, names.next()),
        ("playwright", Some("test")) | ("cypress", Some("run"))
    ) {
        return Some(true);
    }
    let own_script =
        path.contains('/') && script(path) && !matches!(path, "/bin/test" | "/usr/bin/test");
    if own_script {
        targets.push(program.known.then(|| path.to_owned()));
    }
    own_script.then_some(true)
}

// Go has long options with one dash.
fn go_idle(args: &[Arg]) -> bool {
    args.iter().enumerate().any(|(i, arg)| {
        let option = arg.text.trim_start_matches('-');
        let (name, value) = option.split_once('=').unwrap_or_else(|| {
            let next = args.get(i + 1).map_or("", |arg| arg.text.as_str());
            (option, next)
        });
        arg.text.starts_with('-')
            && (matches!(name, "c" | "h" | "list" | "n")
                || name == "run" && matches!(value, "^$" | "$^" | "NONE" | "XXX" | "none" | "xxx"))
    })
}

fn tasks(tool: &str, args: &[Arg], names: &[&str]) -> Option<bool> {
    let property = |text: &str| {
        args.iter()
            .any(|arg| arg.text.starts_with("-D") && arg.text.contains(text))
    };
    if names.first().is_some_and(|w| LISTERS.contains(w))
        || property("skipTests")
        || property("test.skip")
        || tool == "xcodebuild" && args.iter().any(|arg| arg.text.starts_with("-list") || arg.text.starts_with("-show") || matches!(arg.text.as_str(), "-dry-run" | "-n"))
        // Make takes the start of a long option for the whole.
        || matches!(tool, "make" | "gmake")
            && args.iter().filter_map(|arg| long(&arg.text)).any(|name| {
                name.len() > 1
                    && ["dryrun", "justprint", "question", "recon", "touch"]
                        .iter()
                        .any(|option| option.starts_with(&name))
            })
    {
        return None;
    }
    let sure = match tool {
        "make" | "gmake" => !has_short(args, "i", "CfIjloWOE"),
        "mvn" => !args.iter().any(|arg| arg.text == "-fn") && !property("failure.ignore"),
        "nx" => names.first() != Some(&"affected"),
        _ => true,
    };
    // `nx test app` and `nx run app:test` have one task, and Gradle has the
    // project before its task.
    let last = |name: &str| task(name.rsplit(':').next().unwrap_or_default());
    match tool {
        "gradle" | "gradlew" => names.iter().any(|w| last(w)),
        "nx" => {
            let name = names
                .iter()
                .find(|w| !matches!(**w, "affected" | "run" | "run-many"));
            name.is_some_and(|w| {
                let mut parts = w.split(':');
                let first = parts.next().unwrap_or_default();
                task(parts.next().unwrap_or(first))
            })
        }
        // A later word can be a value for the first recipe.
        "just" => {
            return names.iter().position(|w| task(w)).map(|at| sure && at == 0);
        }
        _ => names.iter().any(|w| task(w)),
    }
    .then_some(sure)
}

fn interpreter(tool: &str, args: &[Arg], targets: &mut Vec<Option<String>>) -> Option<bool> {
    // Many options of an interpreter have no value, so take the first word that
    // is not an option.
    let at = args.iter().position(|arg| !arg.text.starts_with('-'));
    let options = &args[..at.unwrap_or(args.len())];
    let (_, letters, valued, names) = NO_SCRIPT.iter().find(|(tools, ..)| tools.contains(&tool))?;
    if has_short(options, letters, valued) || has_long(options, names) {
        return None;
    }
    let runs_tests = args.iter().any(|arg| arg.text == "--test");
    let Some(at) = at else {
        return runs_tests.then_some(true);
    };
    let target = &args[at];
    if runs_module(tool, args) {
        let rest = &args[at + 1..];
        return match target.text.as_str() {
            "pytest" => test("pytest", target, rest, targets),
            "unittest" => (!has_short(rest, "h", "k")).then_some(true),
            _ => None,
        };
    }
    targets.push(target.known.then(|| target.text.clone()));
    (runs_tests || script(&target.text)).then_some(true)
}
