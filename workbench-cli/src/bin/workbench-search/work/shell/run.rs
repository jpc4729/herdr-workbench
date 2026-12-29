//! Follows a script to tell if its exit code proves the result, and where its commands ran.

use super::has_test;
use super::lex::{Part, Token, Word, assignment, lex};
use super::parse::{Mode, Node, Simple, Until, parse};
use super::printed::{LINES, Line, Piece, Proof, line};
use super::program::{Arg, Call, Kind, call, has_short, runs_pytest};
use std::collections::{BTreeMap, BTreeSet};

// Which commands of a script matter for its result: its tests if it has some,
// else its other commands, but not those that only prepare or show something.
#[derive(Clone, Copy, Eq, PartialEq)]
enum Scope {
    Tests,
    Work,
    All,
}

// Where commands run, before a look at the disk. `folder` can have `..`.
#[derive(Clone, Debug, Default, Eq, Hash, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct Place {
    pub folder: String,
    // What the commands work on, which can be in another checkout.
    pub targets: Vec<String>,
}

// What is known about `set -e`. Claude Code runs a script where some shells
// ignore it and others do not.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Errexit {
    #[default]
    Off,
    On,
    Unsure,
}

impl Errexit {
    // The shells differ in this place.
    fn unsure(self) -> Self {
        if self == Self::Off {
            Self::Off
        } else {
            Self::Unsure
        }
    }
}

// Whether the shell looks at a failure here only for the next step, so that
// `set -e` does not end the script.
#[derive(Clone, Copy, Eq, PartialEq)]
enum Failure {
    Ends,
    Handled,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Value {
    Status(bool),
    Text(String),
    Unknown,
}

// One way that a script can go. The reader follows each command both as passed
// and as failed.
#[derive(Clone, Debug, Default, PartialEq)]
struct Way {
    // The last command passed.
    ok: bool,
    // A command that matters failed or did not run.
    bad: bool,
    // The script itself printed the exit code of a failure.
    told: bool,
    exited: bool,
    errexit: Errexit,
    pipefail: bool,
    folder: Option<String>,
    vars: BTreeMap<String, Value>,
    // Whether each part of the last pipe or command passed, if zsh knows it.
    parts: Vec<bool>,
}

pub struct Outcome {
    pub test: bool,
    pub masked: bool,
    pub proof: Option<Proof>,
    pub place: Option<Place>,
}

struct Runner<'a> {
    home: &'a str,
    scope: Scope,
    // What `set -e` does in this shell.
    errexit: Errexit,
    places: Vec<Option<Place>>,
    // The lines with an exit code that the script prints.
    lines: Vec<Line>,
    // How many forms around this command can take its output.
    captures: usize,
    // Whether this shell has `pipestatus` and the script reads it.
    pipestatus: bool,
    // How many commands it still follows.
    left: usize,
}

// Commands that change nothing outside the shell, or that prepare or show the
// work of others.
const SILENT: [&str; 21] = [
    ":", "cd", "chdir", "declare", "dirs", "echo", "exit", "export", "false", "popd", "printf",
    "pushd", "read", "readonly", "set", "true", "typeset", "unset", "wait", "source", ".",
];
const HELPERS: [&str; 29] = [
    "basename", "cat", "chmod", "clear", "command", "cut", "date", "dirname", "head", "jobs",
    "kill", "ls", "mkdir", "mktemp", "nproc", "pkill", "pwd", "rm", "sleep", "sort", "tail", "tee",
    "touch", "tr", "type", "uname", "uniq", "wc", "which",
];
// Commands of the shell that change how it reads or runs what comes after them,
// or that set a variable by its name.
const UNREAD: [&str; 47] = [
    "-",
    "alias",
    "autoload",
    "bg",
    "break",
    "builtin",
    "case",
    "continue",
    "coproc",
    "disown",
    "emulate",
    "enable",
    "eval",
    "fg",
    "float",
    "foreach",
    "function",
    "functions",
    "getln",
    "getopts",
    "hash",
    "integer",
    "let",
    // Bash refuses it here, because the reader follows no functions.
    "local",
    "mapfile",
    "nameref",
    "noglob",
    "nocorrect",
    "readarray",
    "rehash",
    "repeat",
    "return",
    "select",
    "setopt",
    "shift",
    "shopt",
    "suspend",
    "trap",
    "unalias",
    "unfunction",
    "unsetopt",
    "vared",
    "zformat",
    "zmodload",
    "zparseopts",
    "zregexparse",
    "zstyle",
];
// Variables that change what a command does.
const UNSAFE: [&str; 8] = [
    "BASH_ENV",
    "CDPATH",
    "GNUMAKEFLAGS",
    "MAKEFLAGS",
    "MFLAGS",
    "OLDPWD",
    "PWD",
    "ZDOTDIR",
];
// Commands that must run in the shell itself to have an effect.
const STATE: [&str; 13] = [
    ".", "cd", "chdir", "declare", "exit", "export", "popd", "pushd", "read", "readonly", "set",
    "source", "unset",
];

pub fn follow(script: &str, cwd: &str, home: &str, errexit: Errexit) -> Option<Outcome> {
    let pipestatus = script.contains("pipestatus");
    let script = lex(script);
    let node = parse(&script.tokens).filter(|_| script.clear)?;
    let scope = [Scope::Tests, Scope::Work]
        .into_iter()
        .find(|scope| contains(&node, *scope))
        .unwrap_or(Scope::All);
    let mut runner = Runner {
        home,
        scope,
        errexit,
        places: Vec::new(),
        lines: Vec::new(),
        captures: 0,
        pipestatus,
        left: 2000,
    };
    let start = Way {
        ok: true,
        folder: Some(cwd.to_owned()).filter(|cwd| cwd.starts_with('/')),
        ..Way::default()
    };
    let here = start.folder.clone();
    let ways = runner.run(&node, vec![start], Failure::Ends);
    let masked = ways
        .as_ref()
        .is_none_or(|ways| ways.iter().any(|way| way.ok && way.bad));
    let told = ways
        .as_ref()
        .is_some_and(|ways| !ways.iter().any(|way| way.ok && way.bad && !way.told));
    let proof = (masked && told && runner.lines.len() <= LINES).then_some(Proof(runner.lines));
    let followed = ways.is_some();
    let mut places = runner.places.into_iter().filter(|_| followed);
    let first = places.next().unwrap_or_else(|| {
        ways.and(here).map(|folder| Place {
            folder,
            ..Place::default()
        })
    });
    let place = first.and_then(|first| {
        places.try_fold(first, |mut all, place| {
            let place = place.filter(|place| place.folder == all.folder)?;
            for target in place.targets {
                if !all.targets.contains(&target) {
                    all.targets.push(target);
                }
            }
            Some(all)
        })
    });
    Some(Outcome {
        test: scope == Scope::Tests,
        masked,
        proof,
        place,
    })
}

// The words of a call with the names of its variables.
fn raw(words: &[Word]) -> Vec<Arg> {
    let arg = |word: &Word| Arg {
        text: word.raw(),
        ..Arg::default()
    };
    words.iter().map(arg).collect()
}

fn matters(call: &Call, scope: Scope) -> bool {
    let name = call.words.first().map_or("", |arg| arg.text.as_str());
    match (scope, call.kind) {
        (_, Kind::Nothing) => false,
        (Scope::Tests, kind) => kind == Kind::Test,
        (Scope::All, _) => !SILENT.contains(&name),
        (Scope::Work, _) => !SILENT.contains(&name) && !HELPERS.contains(&name),
    }
}

fn within(tokens: &[Token], scope: Scope) -> bool {
    match parse(tokens) {
        Some(node) => contains(&node, scope),
        // The reader does not follow it, but the words still name the commands.
        None => scope != Scope::Tests || has_test(tokens),
    }
}

// Whether a command that matters is somewhere in a form.
fn contains(node: &Node, scope: Scope) -> bool {
    let has = |node: &Node| contains(node, scope);
    let inner = |words: &[Word]| {
        words
            .iter()
            .flat_map(Word::runs)
            .any(|tokens| within(tokens, scope))
    };
    match node {
        Node::And(a, b) | Node::Or(a, b) | Node::Loop(_, a, b) => has(a) || has(b),
        Node::For(_, words, body) => inner(words) || has(body),
        Node::Group(node) | Node::Not(node) | Node::Subshell(node) => has(node),
        Node::If(branches, other) => {
            branches.iter().any(|(a, b)| has(a) || has(b))
                || other.as_ref().is_some_and(|node| has(node))
        }
        Node::List(nodes) => nodes.iter().any(|(node, _)| has(node)),
        Node::Pipe(nodes) => nodes.iter().any(has),
        Node::Redirected(node, words) => has(node) || inner(words),
        Node::Simple(simple) => {
            let words = raw(&simple.words);
            let call = call(&words);
            inner(&simple.words)
                || inner(&simple.redirects)
                || match call.kind {
                    Kind::Shell(_) => within(&lex(&call.words[0].text).tokens, scope),
                    _ => matters(&call, scope),
                }
        }
    }
}

fn add(ways: &mut Vec<Way>, new: impl IntoIterator<Item = Way>) {
    for way in new {
        if !ways.contains(&way) {
            ways.push(way);
        }
    }
}

fn join(folder: &str, path: &str) -> String {
    match path {
        "" | "." => folder.to_owned(),
        path if path.starts_with('/') => path.to_owned(),
        path => format!("{}/{path}", folder.trim_end_matches('/')),
    }
}

type Ways = Option<Vec<Way>>;

// Each function gives None for a form that this reader does not follow.
impl Runner<'_> {
    fn run(&mut self, node: &Node, ways: Vec<Way>, failure: Failure) -> Ways {
        let mut all = Vec::new();
        for way in ways {
            if way.exited {
                add(&mut all, [self.skip(way, [node])]);
            } else {
                let mut ways = self.step(node, way, failure)?;
                // After the others zsh does not always have the codes of the pipe.
                if !matches!(
                    node,
                    Node::And(..) | Node::List(_) | Node::Or(..) | Node::Pipe(_) | Node::Simple(_)
                ) {
                    ways.iter_mut().for_each(|way| way.parts.clear());
                }
                add(&mut all, ways);
            }
        }
        Some(all)
    }

    // Follow commands whose output does not go to the output of the script.
    fn captured(&mut self, run: impl FnOnce(&mut Self) -> Ways) -> Ways {
        self.captures += 1;
        let ways = run(self);
        self.captures -= 1;
        ways
    }

    fn step(&mut self, node: &Node, way: Way, failure: Failure) -> Ways {
        match node {
            Node::And(first, second) => {
                let ways = self.run(first, vec![way], Failure::Handled)?;
                self.after(ways.into_iter().partition(|way| way.ok), second, failure)
            }
            Node::Or(first, second) => {
                let ways = self.run(first, vec![way], Failure::Handled)?;
                self.after(ways.into_iter().partition(|way| !way.ok), second, failure)
            }
            Node::For(name, words, body) => self.each(name, words, body, way, failure),
            Node::Group(node) => self.run(node, vec![way], failure),
            Node::If(branches, other) => self.branch(branches, other.as_deref(), way, failure),
            Node::List(nodes) => {
                let mut ways = vec![way];
                for (node, mode) in nodes {
                    ways = if *mode == Mode::Wait {
                        self.run(node, ways, failure)?
                    } else {
                        self.background(node, ways)?
                    };
                }
                Some(ways)
            }
            Node::Loop(until, condition, body) => {
                self.cycle(Some((*until, condition)), body, way, failure)
            }
            Node::Not(node) => {
                let mut ways = self.run(node, vec![way], Failure::Handled)?;
                for way in ways.iter_mut().filter(|way| !way.exited) {
                    way.ok = !way.ok;
                }
                Some(ways)
            }
            Node::Pipe(nodes) => self.pipe(nodes, way, failure),
            Node::Redirected(node, words) => {
                let mut all = Vec::new();
                for way in self.expansions(words, way)? {
                    let start = vec![way.clone()];
                    add(&mut all, self.captured(|s| s.run(node, start, failure))?);
                    // The shell cannot open the file, so nothing runs.
                    let failed = Way {
                        ok: false,
                        ..self.skip(way, [&**node])
                    };
                    add(&mut all, ends(failed.clone(), failure));
                    add(&mut all, [failed]);
                }
                Some(all)
            }
            Node::Simple(simple) => self.simple(simple, way, failure),
            Node::Subshell(node) => {
                let mut all = Vec::new();
                for inner in self.inner(node, &way, failure)? {
                    let after = Way {
                        ok: inner.ok,
                        bad: inner.bad,
                        told: inner.told,
                        ..way.clone()
                    };
                    if inner.ok {
                        add(&mut all, [after]);
                    } else {
                        add(&mut all, ends(after, failure));
                    }
                }
                Some(all)
            }
        }
    }

    // A command that matters does not run.
    fn skip<'n>(&self, way: Way, nodes: impl IntoIterator<Item = &'n Node>) -> Way {
        let skipped = nodes.into_iter().any(|node| contains(node, self.scope));
        Way {
            bad: way.bad || skipped,
            ..way
        }
    }

    // A shell of its own. Its changes do not reach the outer one.
    fn inner(&mut self, node: &Node, way: &Way, failure: Failure) -> Ways {
        let mut ways = self.run(node, vec![way.clone()], failure)?;
        for way in &mut ways {
            way.exited = false;
        }
        Some(ways)
    }

    // Run a command in the first ways, but not in the others.
    fn after(
        &mut self,
        (goes, stays): (Vec<Way>, Vec<Way>),
        node: &Node,
        failure: Failure,
    ) -> Ways {
        let mut all = self.run(node, goes, failure)?;
        for way in stays {
            add(&mut all, [self.skip(way, [node])]);
        }
        Some(all)
    }

    fn branch(
        &mut self,
        branches: &[(Node, Node)],
        other: Option<&Node>,
        way: Way,
        failure: Failure,
    ) -> Ways {
        let mut all = Vec::new();
        let mut ways = vec![way];
        for (i, (condition, node)) in branches.iter().enumerate() {
            let mut next = Vec::new();
            for way in self.run(condition, ways, Failure::Handled)? {
                let rest = branches[i + 1..].iter().flat_map(|(a, b)| [a, b]);
                let rest = rest.chain(other);
                if way.exited {
                    add(&mut all, [self.skip(way, rest.chain([node]))]);
                } else if way.ok {
                    let way = self.skip(way, rest);
                    add(&mut all, self.step(node, way, failure)?);
                } else {
                    add(&mut next, [self.skip(way, [node])]);
                }
            }
            ways = next;
        }
        match other {
            Some(node) => add(&mut all, self.run(node, ways, failure)?),
            None => add(
                &mut all,
                ways.into_iter().map(|way| Way { ok: true, ..way }),
            ),
        }
        Some(all)
    }

    fn background(&mut self, node: &Node, ways: Vec<Way>) -> Ways {
        let mut all = Vec::new();
        for way in ways {
            if !way.exited {
                self.captured(|s| s.inner(node, &way, Failure::Handled))?;
            }
            // Nothing tells this shell that it failed.
            let ok = way.ok || !way.exited;
            let parts = Vec::new();
            add(&mut all, [self.skip(Way { ok, parts, ..way }, [node])]);
        }
        Some(all)
    }

    // Each part of a pipe is a shell of its own, but zsh runs the last part in
    // the outer one. So the reader follows it only if that makes no difference.
    fn pipe(&mut self, nodes: &[Node], way: Way, failure: Failure) -> Ways {
        // After an assignment here, zsh can lose the exit code.
        if let Some(Node::Simple(last)) = nodes.last()
            && last.words.iter().all(|word| assigned(word).is_some())
        {
            return None;
        }
        // Whether a part failed, all parts passed and the last one passed, and
        // then each part.
        let mut ends_of = vec![(way.bad, true, true, Vec::new())];
        let mut vars = way.vars.clone();
        for (i, node) in nodes.iter().enumerate() {
            let start = vec![way.clone()];
            let ways = self.captured(|s| s.run(node, start, failure))?;
            if i + 1 == nodes.len() {
                for end in &ways {
                    // With `set -e` a failure of the last part ends the script
                    // in each shell.
                    let ends = end.exited && (end.ok || way.errexit == Errexit::Off);
                    if ends
                        || (&end.folder, end.pipefail, end.errexit)
                            != (&way.folder, way.pipefail, way.errexit)
                    {
                        return None;
                    }
                    for (name, value) in &end.vars {
                        if way.vars.get(name) != Some(value) {
                            vars.insert(name.clone(), Value::Unknown);
                        }
                    }
                }
            }
            let mut next = Vec::new();
            for (bad, all, _, parts) in ends_of {
                for way in &ways {
                    let mut parts = parts.clone();
                    parts.extend(self.pipestatus.then_some(way.ok));
                    let end = (bad || way.bad, all && way.ok, way.ok, parts);
                    if !next.contains(&end) {
                        next.push(end);
                    }
                }
            }
            // Each part can double them.
            self.left = self.left.checked_sub(next.len())?;
            ends_of = next;
        }
        let mut all = Vec::new();
        for (bad, every, last, parts) in ends_of {
            let after = Way {
                ok: if way.pipefail { every } else { last },
                bad,
                parts,
                vars: vars.clone(),
                ..way.clone()
            };
            if after.ok {
                add(&mut all, [after]);
            } else {
                add(&mut all, ends(after, failure));
            }
        }
        Some(all)
    }

    fn each(
        &mut self,
        name: &str,
        words: &[Word],
        body: &Node,
        way: Way,
        failure: Failure,
    ) -> Ways {
        let values: Vec<_> = words.iter().map(|word| self.value(word, &way)).collect();
        let mut ways = self.expansions(words, way)?;
        if values.iter().any(|value| !value.known || value.loose) {
            // It can also have no value, and then nothing runs.
            for way in &mut ways {
                way.vars.insert(name.to_owned(), Value::Unknown);
            }
            let mut all = Vec::new();
            for way in ways {
                add(&mut all, self.cycle(None, body, way, failure)?);
            }
            return Some(all);
        }
        if values.is_empty() {
            return Some(
                ways.into_iter()
                    .map(|way| Way {
                        ok: true,
                        ..self.skip(way, [body])
                    })
                    .collect(),
            );
        }
        for value in values {
            for way in ways.iter_mut().filter(|way| !way.exited) {
                let value = Value::Text(value.text.clone());
                way.vars.insert(name.to_owned(), value);
            }
            ways = self.run(body, ways, failure)?;
        }
        Some(ways)
    }

    // A loop that ends after any number of turns, also none.
    fn cycle(
        &mut self,
        condition: Option<(Until, &Node)>,
        body: &Node,
        way: Way,
        failure: Failure,
    ) -> Ways {
        let mut all = Vec::new();
        let mut seen: Vec<Way> = Vec::new();
        let mut ways = vec![way];
        let mut first = true;
        while !ways.is_empty() {
            let mut turns = Vec::new();
            for way in ways {
                if way.exited {
                    add(&mut all, [way]);
                } else if !seen.contains(&way) {
                    seen.push(way.clone());
                    turns.push(way);
                }
            }
            let mut starts = Vec::new();
            let (goes, ends) = match condition {
                Some((until, node)) => {
                    let ways = self.run(node, turns, Failure::Handled)?;
                    let (exited, ways): (Vec<_>, Vec<_>) = ways.into_iter().partition(|w| w.exited);
                    for way in exited {
                        add(&mut all, [if first { self.skip(way, [body]) } else { way }]);
                    }
                    ways.into_iter()
                        .partition(|way| way.ok == (until == Until::Fails))
                }
                None => (turns.clone(), turns),
            };
            starts.extend(goes);
            for way in ends {
                let way = if first { self.skip(way, [body]) } else { way };
                add(&mut all, [true, false].map(|ok| Way { ok, ..way.clone() }));
            }
            first = false;
            ways = self.run(body, starts, failure)?;
        }
        Some(all)
    }

    // Run the commands whose output is in the words. `ok` is the end of the
    // last one, which counts only for an assignment.
    fn expansions(&mut self, words: &[Word], way: Way) -> Ways {
        let mut ways = vec![Way { ok: true, ..way }];
        for tokens in words.iter().flat_map(Word::runs) {
            let node = parse(tokens)?;
            let mut all = Vec::new();
            for way in ways {
                let start = Way {
                    errexit: way.errexit.unsure(),
                    ..way.clone()
                };
                let inner = self.captured(|s| s.inner(&node, &start, Failure::Ends))?;
                add(
                    &mut all,
                    inner.into_iter().map(|inner| Way {
                        ok: inner.ok,
                        bad: inner.bad,
                        ..way.clone()
                    }),
                );
            }
            ways = all;
        }
        Some(ways)
    }

    fn simple(&mut self, simple: &Simple, way: Way, failure: Failure) -> Ways {
        self.left = self.left.checked_sub(1)?;
        let mut before = way.clone();
        let all = simple.words.iter().chain(&simple.redirects);
        if all.flat_map(Word::runs).next().is_some() {
            // A command in its words can change them before the shell reads them.
            before.vars.insert("?".to_owned(), Value::Unknown);
            before.parts.clear();
        }
        let mut words = simple.words.iter();
        // An assignment and `[[` leave `pipestatus` as it was.
        let program = words.find(|word| assigned(word).is_none());
        let sets = self.pipestatus && program.is_some_and(|word| word.bare() != Some("[["));
        let mut all = Vec::new();
        for way in self.expansions(&simple.redirects, way)? {
            for way in self.expansions(&simple.words, way)? {
                let ways = if simple.redirects.is_empty() {
                    self.command(simple, &before, way)?
                } else {
                    self.captured(|s| s.command(simple, &before, way))?
                };
                for mut way in ways {
                    way.parts.clear();
                    way.parts.extend(sets.then_some(way.ok));
                    add(&mut all, ends(way, failure));
                }
            }
        }
        Some(all)
    }

    // `before` has the values of the variables, of `$?` and of `pipestatus`.
    fn command(&mut self, simple: &Simple, before: &Way, mut way: Way) -> Ways {
        let args: Vec<_> = simple
            .words
            .iter()
            .map(|word| self.value(word, before))
            .collect();
        let unsafe_value = |arg: &Arg| {
            assignment(&arg.text).is_some_and(|(name, value)| match name {
                "PYTEST_ADDOPTS" => !(arg.known && runs_pytest(value)),
                name => UNSAFE.contains(&name),
            })
        };
        if args.iter().any(unsafe_value) {
            return None;
        }
        let first = simple
            .words
            .iter()
            .position(|word| assigned(word).is_none());
        let Some(first) = first else {
            // The shells differ in `x=1 > file`.
            if !simple.words.is_empty() && !simple.redirects.is_empty() {
                return None;
            }
            for (name, value) in simple.words.iter().filter_map(assigned) {
                let value = self.kept(&value, before);
                way.vars.insert(name, value);
            }
            return Some(vec![way]);
        };
        // The commands in its words do not count for its exit code.
        way.ok = true;
        let program = &args[first];
        // Bash makes more words of it, and zsh does not.
        if program.loose && program.known {
            return None;
        }
        let runs = call(&args);
        let name = program.text.as_str();
        let inner = runs.words.first().map_or("", |arg| arg.text.as_str());
        // Such as `x[0]=1` or `x+=1`.
        if name.contains('=')
            || UNREAD.contains(&name)
            || inner != name && (STATE.contains(&inner) || UNREAD.contains(&inner))
        {
            return None;
        }
        let (words, rest) = (&simple.words[first + 1..], &args[first + 1..]);
        // It has another home folder.
        let shell = matches!(runs.kind, Kind::Shell(_));
        let home = args[..args.len() - runs.words.len()]
            .iter()
            .any(|arg| arg.text.starts_with("HOME="));
        if home && (shell || matches!(name, "cd" | "chdir" | "pushd"))
            || shell && before.vars.contains_key("HOME")
        {
            return None;
        }
        let failed = Way {
            ok: false,
            ..way.clone()
        };
        let both = |way: Way| Some(vec![way.clone(), Way { ok: false, ..way }]);
        match name {
            "true" | ":" if simple.redirects.is_empty() => Some(vec![way]),
            "false" => Some(vec![failed]),
            // If the file of a redirect fails, the shell does not exit.
            "exit" if !simple.redirects.is_empty() => None,
            "exit" => self.exit(words, before, way),
            "cd" | "chdir" | "pushd" => {
                way.folder = self.goes(rest, &way);
                Some(vec![way, failed])
            }
            "popd" => both(Way {
                folder: None,
                ..way
            }),
            "set" => {
                self.set(rest, &mut way)?;
                Some(vec![way])
            }
            // After an error in arithmetic, zsh ends the script with exit code 0.
            "declare" | "export" | "readonly" | "typeset" if words.iter().any(calculates) => None,
            "[[" if !self.compares(words, before) => None,
            "declare" | "export" | "readonly" | "typeset" => {
                for (word, arg) in words.iter().zip(rest) {
                    if let Some((name, value)) = assigned(word) {
                        let value = self.kept(&value, before);
                        way.vars.insert(name, value);
                    } else if !declares(arg) {
                        return None;
                    }
                }
                both(way)
            }
            "read" | "unset" => {
                // `read` with no name sets this one.
                let reply = "REPLY".to_owned();
                for name in rest.iter().map(|arg| arg.text.clone()).chain([reply]) {
                    way.vars.insert(name, Value::Unknown);
                }
                both(way)
            }
            // The scripts that prepare Python, Rust or Node.
            "." | "source" => rest
                .first()
                .and_then(|arg| arg.text.rsplit('/').next())
                .is_some_and(|name| matches!(name, "activate" | "env" | "nvm.sh"))
                .then(|| vec![way, failed]),
            // They set a variable.
            "print" | "printf"
                if has_short(rest, "v", "") || rest.iter().any(|arg| arg.text.contains("%n")) =>
            {
                None
            }
            // A number in it is an expression, such as `x=0`.
            "[[" if rest
                .iter()
                .any(|arg| arg.text.trim_matches(['=', '!', '~']).contains('=')) =>
            {
                None
            }
            "wait" if has_short(rest, "p", "") => None,
            "echo" | "printf" => {
                let line = self.printed(name, words, before);
                let told = way.told || line == Some(false);
                // If it fails, the line is not in the output.
                both(Way { told, ..way })
            }
            _ => {
                if name == "exec" && runs.words.is_empty() {
                    // It can move all later output to a file.
                    self.captures += 1;
                }
                self.program(simple, &runs, way)
            }
        }
    }

    // Whether each comparison of numbers has a whole number on both sides.
    fn compares(&self, words: &[Word], way: &Way) -> bool {
        let number = |word: Option<&Word>| match word.map(|word| self.kept(word, way)) {
            Some(Value::Status(_)) => true,
            Some(Value::Text(text)) => text.parse::<i64>().is_ok(),
            _ => false,
        };
        words.iter().enumerate().all(|(i, word)| {
            !matches!(
                word.bare(),
                Some("-eq" | "-ne" | "-lt" | "-le" | "-gt" | "-ge")
            ) || i > 0 && number(words.get(i - 1)) && number(words.get(i + 1))
        })
    }

    fn exit(&self, words: &[Word], before: &Way, way: Way) -> Ways {
        let code = match words {
            [] => self.variable("?", before),
            [word] => self.kept(word, before),
            _ => return None,
        };
        let known = match code {
            // With no `pipestatus` it can be empty.
            Value::Status(ok) => (!self.pipestatus).then_some(ok),
            // The shell keeps the last byte of a number, and shells differ in
            // what they do with other text.
            Value::Text(text) => text.parse::<u32>().ok().map(|code| code % 256 == 0),
            Value::Unknown => None,
        };
        let exited = |ok| Way {
            ok,
            exited: true,
            ..way.clone()
        };
        Some(match known {
            Some(ok) => vec![exited(ok)],
            None => vec![exited(true), exited(false)],
        })
    }

    // Whether the exit code is 0 that a command prints on a line of its own.
    fn printed(&mut self, program: &str, words: &[Word], way: &Way) -> Option<bool> {
        if self.captures > 0 {
            return None;
        }
        let words: Option<Vec<_>> = words.iter().map(|word| self.pieces(word, way)).collect();
        let (line, ok) = line(program, &words?)?;
        // A shell with no `pipestatus` prints an empty line, which can be lost.
        if self.pipestatus && line.bare() {
            return None;
        }
        if !self.lines.contains(&line) {
            self.lines.push(line);
        }
        Some(ok)
    }

    fn pieces(&self, word: &Word, way: &Way) -> Option<Vec<Piece>> {
        // zsh looks for a program with the name after it.
        if matches!(word.0.first(), Some(Part::Text(text)) if text.starts_with('=')) {
            return None;
        }
        let piece = |part: &Part| match self.status(part, way) {
            Some(ok) => Some(Piece::Status(ok)),
            None => Some(self.value(&Word(vec![part.clone()]), way))
                .filter(|arg| arg.known && !arg.loose)
                .map(|arg| Piece::Text(arg.text)),
        };
        word.0.iter().map(piece).collect()
    }

    fn program(&mut self, simple: &Simple, runs: &Call, way: Way) -> Ways {
        let mut folder = way.folder.clone();
        for to in &runs.moves {
            folder = folder
                .zip(to.as_ref())
                .map(|(folder, to)| join(&folder, &self.tilde(to)));
        }
        let exited = runs.replaces;
        if let Kind::Shell(options) = runs.kind {
            let script = Some(&runs.words[0]).filter(|arg| arg.known && runs.sure)?;
            let script = lex(&script.text);
            let node = parse(&script.tokens).filter(|_| script.clear)?;
            let start = Way {
                ok: true,
                errexit: if options.errexit {
                    Errexit::On
                } else {
                    Errexit::Off
                },
                pipefail: options.pipefail,
                folder,
                bad: way.bad,
                told: way.told,
                ..Way::default()
            };
            // It is a new process, so nothing outside changes its `set -e`. It
            // can be a shell that has no `pipestatus`.
            let errexit = std::mem::replace(&mut self.errexit, Errexit::On);
            let pipestatus = std::mem::replace(&mut self.pipestatus, false);
            let ways = self.inner(&node, &start, Failure::Ends);
            self.errexit = errexit;
            self.pipestatus = pipestatus;
            let mut all = vec![Way {
                ok: false,
                exited,
                ..self.skip(way.clone(), [&node])
            }];
            add(
                &mut all,
                ways?.into_iter().map(|inner| Way {
                    ok: inner.ok,
                    bad: inner.bad,
                    told: inner.told,
                    exited,
                    ..way.clone()
                }),
            );
            return Some(all);
        }
        let mut counts = matters(runs, self.scope);
        let mut sure = runs.sure;
        if !counts && self.scope == Scope::Tests {
            // The value of a variable can be an option with which no test runs.
            counts = matters(&call(&raw(&simple.words)), self.scope);
            sure = false;
        }
        if counts {
            let targets: Option<Vec<_>> = runs.targets.iter().cloned().collect();
            let place = folder.zip(targets).map(|(folder, targets)| Place {
                folder,
                targets: targets
                    .iter()
                    .map(|target| self.tilde(target))
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect(),
            });
            if !self.places.contains(&place) {
                self.places.push(place);
            }
        }
        Some(vec![
            Way {
                ok: true,
                bad: way.bad || counts && !sure,
                exited,
                ..way.clone()
            },
            Way {
                ok: false,
                bad: way.bad || counts,
                exited,
                ..way
            },
        ])
    }

    // The folder after `cd`.
    fn goes(&self, args: &[Arg], way: &Way) -> Option<String> {
        let args = match args {
            [option, rest @ ..] if matches!(option.text.as_str(), "--" | "-L" | "-P" | "-q") => {
                rest
            }
            args => args,
        };
        match args {
            [] => match self.variable("HOME", way) {
                Value::Text(home) if home.starts_with('/') => Some(home),
                _ => None,
            },
            [to] if to.known
                && !to.loose
                && !to.text.is_empty()
                && !to.text.starts_with(['-', '+']) =>
            {
                if to.text.starts_with('/') {
                    Some(to.text.clone())
                } else {
                    Some(join(way.folder.as_deref()?, &to.text))
                }
            }
            _ => None,
        }
    }

    fn set(&self, args: &[Arg], way: &mut Way) -> Option<()> {
        let mut args = args.iter().map(|arg| arg.text.as_str());
        while let Some(arg) = args.next() {
            let on = arg.starts_with('-');
            if arg == "--" || !on && !arg.starts_with('+') {
                // The rest are the words of `$@`.
                return Some(());
            }
            for c in arg.chars().skip(1) {
                let name = match c {
                    'e' => "errexit",
                    'o' => args.next()?,
                    'C' | 'E' | 'a' | 'u' | 'v' | 'x' => "",
                    _ => return None,
                };
                match name {
                    "errexit" => way.errexit = if on { self.errexit } else { Errexit::Off },
                    "pipefail" => way.pipefail = on,
                    "" | "nounset" | "xtrace" => {}
                    _ => return None,
                }
            }
        }
        Some(())
    }

    fn tilde(&self, path: &str) -> String {
        match path.strip_prefix('~') {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => {
                format!("{}{rest}", self.home)
            }
            _ => path.to_owned(),
        }
    }

    fn variable(&self, name: &str, way: &Way) -> Value {
        let value = way.vars.get(name).cloned();
        value.unwrap_or_else(|| match (name, &way.folder) {
            ("?", _) => Value::Status(way.ok),
            ("HOME", _) => Value::Text(self.home.to_owned()),
            ("PWD", Some(folder)) => Value::Text(folder.clone()),
            _ => Value::Unknown,
        })
    }

    // Whether the exit code is 0 that a part of a word has.
    fn status(&self, part: &Part, way: &Way) -> Option<bool> {
        match part {
            Part::Var(var) => match self.variable(&var.name, way) {
                Value::Status(ok) => Some(ok),
                _ => None,
            },
            Part::Other(text) => {
                let place = text.strip_prefix("${pipestatus[")?.strip_suffix("]}")?;
                way.parts
                    .get(place.parse::<usize>().ok()?.checked_sub(1)?)
                    .copied()
            }
            _ => None,
        }
    }

    // The value that a variable gets.
    fn kept(&self, word: &Word, way: &Way) -> Value {
        // A word in double quotes has empty text around the variable.
        let empty = |part: &&Part| !matches!(part, Part::Quoted(text) if text.is_empty());
        let mut parts = word.0.iter().filter(empty);
        if let (Some(part), None) = (parts.next(), parts.next())
            && let Some(ok) = self.status(part, way)
        {
            return Value::Status(ok);
        }
        let value = self.value(word, way);
        if value.known {
            Value::Text(value.text)
        } else {
            Value::Unknown
        }
    }

    fn value(&self, word: &Word, way: &Way) -> Arg {
        let mut arg = Arg {
            known: true,
            ..Arg::default()
        };
        for (i, part) in word.0.iter().enumerate() {
            let start = arg.text.is_empty();
            match part {
                Part::Quoted(text) => arg.text.push_str(text),
                Part::Text(text) => {
                    let braces = text.contains('{') && (text.contains(',') || text.contains(".."));
                    arg.known &= !braces && !text.contains(['*', '?', '[']);
                    arg.loose |= braces && text.starts_with(['-', '{']);
                    if i > 0 || !text.starts_with('~') {
                        arg.text.push_str(text);
                    } else if let Value::Text(home) = self.variable("HOME", way)
                        && matches!(text.as_bytes().get(1), None | Some(b'/'))
                    {
                        arg.text.push_str(&home);
                        arg.text.push_str(&text[1..]);
                    } else {
                        arg.known = false;
                        arg.text.push_str(text);
                    }
                }
                Part::Var(var) => match self.variable(&var.name, way) {
                    Value::Text(text) => {
                        arg.loose |= !var.quoted
                            && (text.is_empty() || text.contains([' ', '\t', '\n', '*', '?', '[']));
                        arg.text.push_str(&text);
                    }
                    _ => {
                        arg.known = false;
                        arg.loose |= start;
                        arg.text.push('$');
                        arg.text.push_str(&var.name);
                    }
                },
                Part::Other(text) => {
                    arg.known = false;
                    arg.loose |= start;
                    arg.text.push_str(text);
                }
                Part::Run(_) => {
                    arg.known = false;
                    arg.loose |= start;
                    arg.text.push_str("$()");
                }
            }
        }
        arg
    }
}

// Whether a word has `$((…))`.
fn calculates(word: &Word) -> bool {
    word.0
        .iter()
        .any(|part| matches!(part, Part::Other(text) if text.starts_with("$((")))
}

// Whether a word of `declare` is a name with no value, or an option that does
// not change or calculate the value of a variable.
fn declares(arg: &Arg) -> bool {
    let option = arg.text.strip_prefix('-');
    arg.known
        && option.map_or_else(
            || !arg.text.contains(['=', '+']),
            |letters| letters.chars().all(|c| "grx".contains(c)),
        )
}

// The name and the value of a word such as `name=value`.
fn assigned(word: &Word) -> Option<(String, Word)> {
    let (Part::Text(text), rest) = word.0.split_first()? else {
        return None;
    };
    let (name, value) = assignment(text)?;
    let mut parts = Vec::new();
    if !value.is_empty() {
        parts.push(Part::Text(value.to_owned()));
    }
    parts.extend_from_slice(rest);
    Some((name.to_owned(), Word(parts)))
}

// What `set -e` does after a command.
fn ends(way: Way, failure: Failure) -> Vec<Way> {
    if way.ok || way.exited || failure == Failure::Handled {
        return vec![way];
    }
    let exited = Way {
        exited: true,
        ..way.clone()
    };
    match way.errexit {
        Errexit::Off => vec![way],
        Errexit::On => vec![exited],
        Errexit::Unsure => vec![exited, way],
    }
}
