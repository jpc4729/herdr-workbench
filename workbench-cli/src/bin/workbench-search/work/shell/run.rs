//! Follows a script to tell if its exit code proves the result, and where its commands ran.

mod command;

use super::has_test;
use super::lex::{Script, Token, Word, lex};
use super::parse::{Mode, Node, Until, parse};
use super::printed::{LINES, Line, Proof};
use super::program::{Arg, Call, Kind, call};
use command::assigned;
use std::collections::BTreeMap;

// Which commands of a script matter for its result: all that do work, but not
// those that only prepare or show something. With none that does work, all.
#[derive(Clone, Copy, Eq, PartialEq)]
enum Scope {
    Tests,
    Work,
    All,
}

// Where commands run, before a look at the disk. `folder` can have `..`.
#[derive(Clone, Debug, Default, Eq, Hash, PartialEq, serde::Deserialize, serde::Serialize)]
pub(in crate::work) struct Place {
    pub(in crate::work) folder: String,
    // What the commands work on, which can be in another checkout.
    pub(in crate::work) targets: Vec<String>,
}

// What is known about `set -e`. Claude Code runs a script where some shells
// ignore it and others do not.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(in crate::work) enum Errexit {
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

pub(super) struct Outcome {
    pub(super) test: bool,
    pub(super) masked: bool,
    pub(super) proof: Option<Proof>,
    pub(super) place: Option<Place>,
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

pub(super) fn follow(script: &Script, cwd: &str, home: &str, errexit: Errexit) -> Option<Outcome> {
    let node = parse(&script.tokens).filter(|_| script.clear)?;
    let scope = if contains(&node, Scope::Work) {
        Scope::Work
    } else {
        Scope::All
    };
    let mut runner = Runner {
        home,
        scope,
        errexit,
        places: Vec::new(),
        lines: Vec::new(),
        captures: 0,
        pipestatus: script.pipestatus,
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
        test: contains(&node, Scope::Tests),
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
