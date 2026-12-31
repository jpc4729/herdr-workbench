//! Follow one simple command, including its variable expansions and shell builtins.

use super::{Errexit, Failure, Place, Runner, Scope, Value, Way, Ways, add, ends, matters, raw};
use crate::work::shell::lex::{Part, Word, assignment, lex};
use crate::work::shell::parse::{Simple, parse};
use crate::work::shell::printed::{Piece, line};
use crate::work::shell::program::{Arg, Call, Kind, call, has_short, runs_pytest};
use std::collections::BTreeSet;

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

impl Runner<'_> {
    pub(super) fn simple(&mut self, simple: &Simple, way: Way, failure: Failure) -> Ways {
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
        if !matters(runs, Scope::Tests) && matters(&call(&raw(&simple.words)), Scope::Tests) {
            // The value of a variable can be an option with which no test runs.
            counts = true;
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

    pub(super) fn value(&self, word: &Word, way: &Way) -> Arg {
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
pub(super) fn assigned(word: &Word) -> Option<(String, Word)> {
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

fn join(folder: &str, path: &str) -> String {
    match path {
        "" | "." => folder.to_owned(),
        path if path.starts_with('/') => path.to_owned(),
        path => format!("{}/{path}", folder.trim_end_matches('/')),
    }
}
