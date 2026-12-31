//! Splits a shell script into words and operators.

use std::iter::Peekable;
use std::str::Chars;

// The deepest form that this reader follows. No real script comes near it, and
// each level takes some of the stack.
pub(super) const DEPTH: usize = 40;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Op {
    And,
    Background,
    Close,
    // A semicolon or a line break.
    End,
    Open,
    Or,
    Pipe,
}

#[derive(Clone, Debug)]
pub(super) enum Token {
    Op(Op),
    // The target of a redirection. It is empty for a here document.
    Redirect(Word),
    Word(Word),
}

#[derive(Clone, Debug)]
pub(super) enum Part {
    // An expansion whose value this reader does not know.
    Other(String),
    Quoted(String),
    // The output of a command.
    Run(Vec<Token>),
    Text(String),
    Var(Var),
}

#[derive(Clone, Debug)]
pub(super) struct Var {
    pub(super) name: String,
    pub(super) quoted: bool,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Word(pub(super) Vec<Part>);

impl Word {
    // The text, if it can be a word of the shell itself, such as `if`.
    pub(super) fn bare(&self) -> Option<&str> {
        match &self.0[..] {
            [Part::Text(text)] => Some(text),
            _ => None,
        }
    }

    // The text with the names of its expansions.
    pub(super) fn raw(&self) -> String {
        let text = |part: &Part| match part {
            Part::Other(text) | Part::Quoted(text) | Part::Text(text) => text.clone(),
            Part::Run(_) => "$()".to_owned(),
            Part::Var(var) => format!("${}", var.name),
        };
        self.0.iter().map(text).collect()
    }

    pub(super) fn runs(&self) -> impl Iterator<Item = &[Token]> {
        self.0.iter().filter_map(|part| match part {
            Part::Run(tokens) => Some(&tokens[..]),
            _ => None,
        })
    }

    fn push(&mut self, c: char) {
        if let Some(Part::Text(text)) = self.0.last_mut() {
            text.push(c);
        } else {
            self.0.push(Part::Text(c.into()));
        }
    }
}

enum Redirect {
    File,
    Document(Indent),
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Indent {
    Keep,
    Strip,
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Place {
    // In `$(…)` or `<(…)`, which end at their closing parenthesis.
    Inner,
    Script,
}

pub(super) struct Script {
    pub(super) tokens: Vec<Token>,
    // Whether the reader knows all of the syntax. If not, the tokens still name
    // the commands, but not how they depend on each other.
    pub(super) clear: bool,
    pub(super) pipestatus: bool,
}

pub(super) fn lex(text: &str) -> Script {
    let mut lexer = Lexer {
        chars: text.chars().peekable(),
        clear: true,
        depth: 0,
    };
    let tokens = lexer.read(Place::Script);
    Script {
        tokens,
        clear: lexer.clear,
        pipestatus: text.contains("pipestatus"),
    }
}

struct Lexer<'a> {
    chars: Peekable<Chars<'a>>,
    clear: bool,
    // The levels of `$(…)` that are open.
    depth: usize,
}

// The words and operators that one level of parentheses has so far.
#[derive(Default)]
struct Level {
    tokens: Vec<Token>,
    word: Option<Word>,
    redirect: Option<Redirect>,
    documents: Vec<Document>,
}

struct Document {
    end: String,
    indent: Indent,
    // The shell runs commands in its text, because no part of `end` has quotes.
    expands: bool,
}

impl Level {
    fn word(&mut self) -> &mut Word {
        self.word.get_or_insert_default()
    }

    fn end_word(&mut self) {
        let Some(word) = self.word.take() else {
            return;
        };
        self.tokens.push(match self.redirect.take() {
            None => Token::Word(word),
            Some(Redirect::File) => Token::Redirect(word),
            Some(Redirect::Document(indent)) => {
                self.documents.push(Document {
                    end: word.raw(),
                    indent,
                    expands: !word.0.iter().any(|part| matches!(part, Part::Quoted(_))),
                });
                Token::Redirect(Word::default())
            }
        });
    }
}

fn name(text: &str) -> bool {
    !text.starts_with(|c: char| c.is_ascii_digit())
        && !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

// The name and the value of `name=value`.
pub(super) fn assignment(word: &str) -> Option<(&str, &str)> {
    word.split_once('=').filter(|(left, _)| name(left))
}

// Whether an expansion can set a variable, as `$((n=1))` or `${n:=1}`. Text
// after another operator, as in `${n#*=}`, is a pattern or a value.
fn sets(text: &str) -> bool {
    let text = ["==", "!=", "<=", ">="].iter().fold(
        text.replace("<<", " ").replace(">>", " "),
        |text, compare| text.replace(compare, " "),
    );
    text.contains('=') || text.contains("++") || text.contains("--")
}

// Whether a line of a here document can run a command or set a variable.
fn runs(line: &str) -> bool {
    let line = line
        .replace("\\\\", "")
        .replace("\\$", "")
        .replace("\\`", "");
    line.contains("$(") || line.contains('`') || line.contains("${") && sets(&line)
}

// The start of `name=(…)`.
fn list(word: &Word) -> bool {
    word.bare()
        .and_then(assignment)
        .is_some_and(|(_, value)| value.is_empty())
}

impl Lexer<'_> {
    fn next_is(&mut self, c: char) -> bool {
        self.chars.next_if_eq(&c).is_some()
    }

    // The tokens up to the parenthesis that closes `$(` or `<(`.
    fn inner(&mut self) -> Vec<Token> {
        self.depth += 1;
        let tokens = if self.depth > DEPTH {
            self.clear = false;
            Vec::new()
        } else {
            self.read(Place::Inner)
        };
        self.depth -= 1;
        tokens
    }

    fn read(&mut self, place: Place) -> Vec<Token> {
        let mut level = Level::default();
        let mut depth = 0;
        while let Some(c) = self.chars.next() {
            match c {
                ' ' | '\t' => level.end_word(),
                '#' if level.word.is_none() => {
                    while self.chars.next_if(|c| *c != '\n').is_some() {}
                }
                ')' if place == Place::Inner && depth == 0 => {
                    self.end(&mut level);
                    return level.tokens;
                }
                '\n' => {
                    self.end(&mut level);
                    level.tokens.push(Token::Op(Op::End));
                    self.documents(&mut level);
                }
                ';' | '&' | '|' | '(' | ')' => {
                    if c == '&' && self.next_is('>') {
                        level.end_word();
                        self.redirect(&mut level, '>');
                        continue;
                    }
                    if c == '(' && level.word.as_ref().is_some_and(list) {
                        self.list(level.word());
                        continue;
                    }
                    // A function or an arithmetic command.
                    if c == '(' && (level.word.is_some() || self.chars.peek() == Some(&'(')) {
                        self.clear = false;
                    }
                    depth += i32::from(c == '(') - i32::from(c == ')');
                    self.end(&mut level);
                    let op = self.operator(c);
                    level.tokens.push(Token::Op(op));
                }
                '<' | '>' => {
                    // The number of a file, as in `2>`.
                    let digits = |word: &Word| {
                        word.bare()
                            .is_some_and(|text| text.bytes().all(|b| b.is_ascii_digit()))
                    };
                    if level.word.as_ref().is_some_and(digits) {
                        level.word = None;
                    }
                    level.end_word();
                    if self.next_is('(') {
                        let tokens = self.inner();
                        level.word().0.push(Part::Run(tokens));
                    } else {
                        self.redirect(&mut level, c);
                    }
                }
                '\\' => match self.chars.next() {
                    Some('\n') => {}
                    Some(c) => level.word().0.push(Part::Quoted(c.into())),
                    None => self.clear = false,
                },
                '\'' => {
                    let text = self.until('\'');
                    level.word().0.push(Part::Quoted(text));
                }
                '"' => self.double(level.word()),
                '`' => {
                    let part = self.backtick();
                    level.word().0.push(part);
                }
                '$' => {
                    let part = self.dollar(Quotes::None);
                    level.word().0.push(part);
                }
                c => level.word().push(c),
            }
        }
        self.end(&mut level);
        // A parenthesis or a here document that nothing closes.
        self.clear &= place == Place::Script && level.documents.is_empty();
        level.tokens
    }

    // Only the commands in it matter.
    fn list(&mut self, word: &mut Word) {
        let tokens = self.inner();
        word.0.push(Part::Other("()".to_owned()));
        for token in tokens {
            if let Token::Word(inner) | Token::Redirect(inner) = token {
                let runs = inner
                    .0
                    .into_iter()
                    .filter(|part| matches!(part, Part::Run(_)));
                word.0.extend(runs);
            }
        }
    }

    fn end(&mut self, level: &mut Level) {
        level.end_word();
        // A redirection with no target.
        self.clear &= level.redirect.take().is_none();
    }

    fn operator(&mut self, c: char) -> Op {
        match c {
            '(' => Op::Open,
            ')' => Op::Close,
            '&' if self.next_is('&') => Op::And,
            '|' if self.next_is('|') => Op::Or,
            '|' => {
                self.next_is('&');
                Op::Pipe
            }
            _ => {
                // `;;` of a case, or `&!` of zsh.
                let next = self.chars.peek();
                self.clear &= !next.is_some_and(|c| matches!(c, ';' | '&' | '|' | '!'));
                if c == '&' { Op::Background } else { Op::End }
            }
        }
    }

    fn redirect(&mut self, level: &mut Level, c: char) {
        self.clear &= level.redirect.is_none();
        level.redirect = Some(Redirect::File);
        if c == '<' && self.next_is('<') {
            if !self.next_is('<') {
                level.redirect = Some(Redirect::Document(if self.next_is('-') {
                    Indent::Strip
                } else {
                    Indent::Keep
                }));
            }
        } else {
            while self
                .chars
                .next_if(|c| matches!(c, '>' | '&' | '|'))
                .is_some()
            {}
        }
    }

    // Skip the here documents that start after this line.
    fn documents(&mut self, level: &mut Level) {
        for document in level.documents.drain(..) {
            loop {
                if self.chars.peek().is_none() {
                    self.clear = false;
                    break;
                }
                let line: String = self.chars.by_ref().take_while(|c| *c != '\n').collect();
                let text = match document.indent {
                    Indent::Strip => line.trim_start_matches('\t'),
                    Indent::Keep => &line,
                };
                if text == document.end {
                    break;
                }
                // It can run a test or set a variable.
                self.clear &= !(document.expands && runs(text));
            }
        }
    }

    fn until(&mut self, end: char) -> String {
        let mut text = String::new();
        loop {
            match self.chars.next() {
                Some(c) if c == end => return text,
                Some(c) => text.push(c),
                None => {
                    self.clear = false;
                    return text;
                }
            }
        }
    }

    fn double(&mut self, word: &mut Word) {
        let mut text = String::new();
        loop {
            let part = match self.chars.next() {
                Some('"') => break,
                None => {
                    self.clear = false;
                    break;
                }
                Some('\\') => {
                    match self.chars.next() {
                        Some('\n') | None => {}
                        Some(c @ ('$' | '"' | '\\' | '`')) => text.push(c),
                        Some(c) => text.extend(['\\', c]),
                    }
                    continue;
                }
                Some('`') => self.backtick(),
                Some('$') => self.dollar(Quotes::Double),
                Some(c) => {
                    text.push(c);
                    continue;
                }
            };
            word.0.push(Part::Quoted(std::mem::take(&mut text)));
            word.0.push(part);
        }
        word.0.push(Part::Quoted(text));
    }

    fn backtick(&mut self) -> Part {
        let text = self.until('`');
        let inner = lex(&text);
        self.clear &= inner.clear && !text.contains('\\');
        Part::Run(inner.tokens)
    }

    // What comes after a dollar sign.
    fn dollar(&mut self, quotes: Quotes) -> Part {
        let quoted = quotes == Quotes::Double;
        // `$[…]` is an old form of `$((…))`.
        self.clear &= self.chars.peek() != Some(&'[');
        let Some(c) = self.chars.next_if(|c| {
            matches!(c, '(' | '{' | '?' | '@' | '*' | '#' | '!' | '$' | '-' | '_')
                || c.is_ascii_alphanumeric()
                || !quoted && matches!(c, '\'' | '"')
        }) else {
            return Part::Quoted("$".to_owned());
        };
        match c {
            '(' if self.next_is('(') => self.arithmetic(),
            '(' => Part::Run(self.inner()),
            '{' => {
                let text = self.until('}');
                if name(&text) {
                    return Part::Var(Var { name: text, quoted });
                }
                // Something more in it can run a command or set the variable.
                let rest = text.trim_start_matches(|c: char| c.is_alphanumeric() || c == '_');
                let value = [":-", ":+", ":?"].iter().any(|op| rest.starts_with(op));
                self.clear &= !text.contains(['(', '`', '\'', '"', '\\', '{', '\n'])
                    && !(rest.starts_with(['=', ':', '[']) && !value && sets(rest));
                Part::Other(format!("${{{text}}}"))
            }
            '?' => Part::Var(Var {
                name: "?".to_owned(),
                quoted,
            }),
            '\'' => {
                let text = self.until('\'');
                self.clear &= !text.ends_with('\\');
                if text.contains('\\') {
                    Part::Other(text)
                } else {
                    Part::Quoted(text)
                }
            }
            '"' => {
                self.clear = false;
                Part::Other(self.until('"'))
            }
            c if c.is_ascii_alphabetic() || c == '_' => {
                let mut name = String::from(c);
                while let Some(c) = self
                    .chars
                    .next_if(|c| c.is_ascii_alphanumeric() || *c == '_')
                {
                    name.push(c);
                }
                // In zsh these change the value.
                if matches!(self.chars.peek(), Some('[' | ':')) {
                    return Part::Other(format!("${name}"));
                }
                Part::Var(Var { name, quoted })
            }
            c => Part::Other(format!("${c}")),
        }
    }

    fn arithmetic(&mut self) -> Part {
        let mut depth = 2;
        let mut text = String::new();
        while depth > 0 {
            match self.chars.next() {
                Some('(') => depth += 1,
                Some(')') => depth -= 1,
                Some(c) => text.push(c),
                None => {
                    self.clear = false;
                    break;
                }
            }
        }
        self.clear &= !text.contains(['`', '\'', '"', '\\', '\n', '#']) && !sets(&text);
        Part::Other("$(())".to_owned())
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Quotes {
    Double,
    None,
}
