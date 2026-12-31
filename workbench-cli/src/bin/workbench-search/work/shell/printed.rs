//! The exit codes that a script prints itself, which can prove a result that the shell hides.

use serde::{Deserialize, Serialize};

// The limits of what the store keeps until a command ends.
pub(super) const LINES: usize = 20;
const LENGTH: usize = 200;
// The exit code of a command that writes to a pipe that is closed.
const SIGPIPE: u8 = 141;

// A part of a word that `echo` or `printf` writes.
#[derive(Clone, Debug)]
pub(super) enum Piece {
    Text(String),
    // The exit code of an earlier command, and whether it is 0.
    Status(bool),
}

// The text before and after the exit code on a line of the output.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub(super) struct Line(String, String);

// The lines that a script writes with its exit codes. Each failure that the
// shell hides is in one of them.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(in crate::work) struct Proof(pub(super) Vec<Line>);

// The line with an exit code that a command writes, and whether the code is 0.
// None for each form that shells can write in different ways.
pub(super) fn line(program: &str, words: &[Vec<Piece>]) -> Option<(Line, bool)> {
    let mut written = Written::default();
    if program == "echo" {
        if let Some([Piece::Text(first), ..]) = words.first().map(|word| &word[..])
            && let Some(options) = first.strip_prefix('-')
            && options.chars().all(|c| "neE".contains(c))
        {
            return None;
        }
        for (i, word) in words.iter().enumerate() {
            if i > 0 {
                written.add(" ");
            }
            written.word(word)?;
        }
        written.add("\n");
    } else {
        let (format, mut values) = words.split_first()?;
        for piece in format {
            let Piece::Text(text) = piece else {
                written.word(std::slice::from_ref(piece))?;
                continue;
            };
            let mut parts = text.split('%');
            written.escaped(parts.next()?)?;
            for part in parts {
                let (value, rest) = values.split_first()?;
                written.word(value)?;
                values = rest;
                written.escaped(part.strip_prefix(['d', 's'])?)?;
            }
        }
        if !values.is_empty() {
            return None;
        }
    }
    let Written(before, status, after) = written;
    let before = before.rsplit('\n').next()?.trim_start().to_owned();
    // Without a line break, later output can follow on the same line.
    let after = after.split_once('\n')?.0.trim_end().to_owned();
    let digit = |c: char| c.is_ascii_digit();
    let clear = !before.ends_with(digit)
        && !after.starts_with(digit)
        && before.len() + after.len() <= LENGTH;
    clear.then_some((Line(before, after), status?))
}

// The text before the exit code, whether that is 0, and the text after it.
#[derive(Default)]
struct Written(String, Option<bool>, String);

impl Written {
    fn add(&mut self, text: &str) {
        if self.1.is_none() {
            self.0.push_str(text);
        } else {
            self.2.push_str(text);
        }
    }

    fn word(&mut self, word: &[Piece]) -> Option<()> {
        for piece in word {
            match piece {
                // Only some shells replace `\n` in it.
                Piece::Text(text) if text.contains('\\') => return None,
                Piece::Text(text) => self.add(text),
                Piece::Status(_) if self.1.is_some() => return None,
                Piece::Status(ok) => self.1 = Some(*ok),
            }
        }
        Some(())
    }

    // Text in the format of `printf`.
    fn escaped(&mut self, text: &str) -> Option<()> {
        self.word(&[Piece::Text(text.replace("\\n", "\n"))])
    }
}

impl Proof {
    // The worst exit code in the whole output of the script, or None if it does
    // not have each line exactly once.
    pub(in crate::work) fn exit(&self, output: &str) -> Option<i64> {
        let codes = self.0.iter().map(|line| line.code(output));
        codes.collect::<Option<Vec<_>>>()?.into_iter().max()
    }
}

impl Line {
    pub(super) fn bare(&self) -> bool {
        self.0.is_empty() && self.1.is_empty()
    }

    // The code, if the output has this line exactly once.
    fn code(&self, output: &str) -> Option<i64> {
        let Self(before, after) = self;
        let mut found = None;
        for line in output.lines() {
            let Some(rest) = line.trim().strip_suffix(after.as_str()) else {
                continue;
            };
            let start = rest.trim_end_matches(|c: char| c.is_ascii_digit());
            let code = &rest[start.len()..];
            let Some(other) = start.strip_suffix(before.as_str()) else {
                continue;
            };
            if code.is_empty() && self.bare() {
                continue;
            }
            // Other text before it can be output with no line break at its end.
            // Then this is the line, and the one that looks right is not.
            if found.is_some() || !other.is_empty() {
                return None;
            }
            let code = code.parse::<u8>().ok()?;
            // The next part of the pipe ended first, which stops a good test.
            if code == SIGPIPE {
                return None;
            }
            found = Some(code.into());
        }
        found
    }
}
