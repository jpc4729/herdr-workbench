//! What the text of a shell command says about the work it does: tests, folders and herd.py calls.

mod lex;
mod parse;
pub(super) mod printed;
mod program;
pub(super) mod run;
#[cfg(test)]
mod tests;

use lex::{Token, Word, lex};
use printed::Proof;
use program::{Arg, Kind, call};
use run::{Errexit, Place, follow};
use serde::{Deserialize, Serialize};

// What the text of a shell command says about the work it does.
#[derive(Default)]
pub(super) struct Reading {
    pub(super) test: bool,
    // Exit code 0 does not prove that each command that matters ran and passed.
    pub(super) masked: bool,
    // How the output can still tell the result, if it is masked.
    pub(super) proof: Option<Proof>,
    // None if the text does not tell where they ran.
    pub(super) place: Option<Place>,
    pub(super) herd_calls: Vec<HerdCall>,
}

// One call of the Workbench skill's herd.py.
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct HerdCall {
    pub(super) action: String,
    pub(super) run: String,
    pub(super) name: String,
    pub(super) template: String,
}

// The reader follows only the forms of the shell that it understands. For each
// other form the result is hidden and the folder is not known.
pub(super) fn read(script: &str, cwd: &str, home: &str, errexit: Errexit) -> Reading {
    let parsed = lex(script);
    let mut calls = Vec::new();
    split(&parsed.tokens, &mut calls);
    let mut outcome = follow(&parsed, cwd, home, errexit);
    Reading {
        test: outcome
            .as_ref()
            .map_or_else(|| has_test_call(&calls), |outcome| outcome.test),
        masked: outcome.as_ref().is_none_or(|outcome| outcome.masked),
        proof: outcome.as_mut().and_then(|outcome| outcome.proof.take()),
        place: outcome.and_then(|outcome| outcome.place),
        herd_calls: herd_calls(&calls),
    }
}

// The words of each simple command, also of those in `$(…)`.
fn split(tokens: &[Token], calls: &mut Vec<Vec<Arg>>) {
    let mut words = Vec::new();
    for token in tokens {
        match token {
            Token::Op(_) if words.is_empty() => {}
            Token::Op(_) => calls.push(std::mem::take(&mut words)),
            Token::Redirect(word) => inner(word, calls),
            Token::Word(word) => {
                inner(word, calls);
                words.push(Arg {
                    text: word.raw(),
                    ..Arg::default()
                });
            }
        }
    }
    if !words.is_empty() {
        calls.push(words);
    }
}

fn inner(word: &Word, calls: &mut Vec<Vec<Arg>>) {
    for tokens in word.runs() {
        split(tokens, calls);
    }
}

// Whether one of the simple commands is a test, in any form.
fn has_test(tokens: &[Token]) -> bool {
    let mut calls = Vec::new();
    split(tokens, &mut calls);
    has_test_call(&calls)
}

fn has_test_call(calls: &[Vec<Arg>]) -> bool {
    calls.iter().any(|words| {
        let call = call(words);
        match call.kind {
            Kind::Shell(_) => has_test(&lex(&call.words[0].text).tokens),
            kind => kind == Kind::Test,
        }
    })
}

fn herd_calls(calls: &[Vec<Arg>]) -> Vec<HerdCall> {
    let mut found = Vec::new();
    let mut each: (&str, &[Arg]) = ("", &[]);
    for words in calls {
        if let [word, name, of, values @ ..] = &words[..]
            && word.text == "for"
            && of.text == "in"
        {
            each = (&name.text, values);
        }
        for call in helper(words).unwrap_or_default() {
            let name = call.name.trim_matches(['$', '{', '}']);
            // A loop gives one call for each value.
            if name != call.name && name == each.0 {
                found.extend(each.1.iter().map(|value| HerdCall {
                    name: value.text.clone(),
                    ..call.clone()
                }));
            } else {
                found.push(call);
            }
        }
    }
    found
}

fn helper(words: &[Arg]) -> Option<Vec<HerdCall>> {
    let words: Vec<_> = call(words).words.iter().map(|w| w.text.as_str()).collect();
    // The path can be in a variable, so the run folder identifies the helper.
    let at = words
        .iter()
        .take(2)
        .position(|w| w.ends_with("herd.py") || w.starts_with('$'))?;
    let args = &words[at + 1..];
    let action = *args.first()?;
    if !matches!(action, "ack" | "resume" | "send" | "start" | "stop")
        || args.contains(&"--dry-run")
        || args.contains(&"--handoff")
        || args.contains(&"--help")
    {
        return None;
    }
    let mut run = None;
    let mut names = Vec::new();
    let mut template = "";
    let mut rest = args[1..].iter();
    while let Some(word) = rest.next() {
        match *word {
            "--run" => run = rest.next()?.trim_end_matches('/').rsplit('/').next(),
            "--name" => names.push(*rest.next()?),
            "--template" => template = rest.next()?,
            "--force" => {}
            option if option.starts_with("--") => {
                rest.next();
            }
            // Only `stop` takes more than one name.
            name if names.is_empty() || action == "stop" => names.push(name),
            _ => {}
        }
    }
    if names.is_empty() {
        names.push("");
    }
    let run = run?;
    let calls = names.into_iter().map(|name| HerdCall {
        action: action.to_owned(),
        run: run.to_owned(),
        name: name.to_owned(),
        template: template.to_owned(),
    });
    Some(calls.collect())
}
