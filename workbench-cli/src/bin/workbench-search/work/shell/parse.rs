//! Builds the tree of commands of a script from its words.

use super::lex::{DEPTH, Op, Part, Token, Word, assignment};
use std::iter::Peekable;
use std::slice::Iter;

#[derive(Clone, Debug)]
pub(super) enum Node {
    And(Box<Node>, Box<Node>),
    // The name, its values and the commands. `for x; do` has no values to follow.
    For(String, Vec<Word>, Box<Node>),
    Group(Box<Node>),
    // Each condition with its commands, and those of `else`.
    If(Vec<(Node, Node)>, Option<Box<Node>>),
    List(Vec<(Node, Mode)>),
    // `while`, or `until` for a condition that must fail.
    Loop(Until, Box<Node>, Box<Node>),
    Not(Box<Node>),
    Or(Box<Node>, Box<Node>),
    Pipe(Vec<Node>),
    Redirected(Box<Node>, Vec<Word>),
    Simple(Simple),
    Subshell(Box<Node>),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Mode {
    Background,
    Wait,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Until {
    Fails,
    Passes,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Simple {
    pub(super) words: Vec<Word>,
    pub(super) redirects: Vec<Word>,
}

// The commands of a script and how they depend on each other, or None if a form
// is not one of the nodes above.
pub(super) fn parse(tokens: &[Token]) -> Option<Node> {
    let mut parser = Parser(tokens.iter().peekable(), 0);
    parser.ends();
    if parser.0.peek().is_none() {
        return Some(Node::List(Vec::new()));
    }
    let node = parser.list(&[])?;
    parser.0.next().is_none().then_some(node)
}

// Words that start or end a form, which are not a command.
const CLOSERS: [&str; 8] = ["do", "done", "elif", "else", "fi", "then", "}", "esac"];

// The tokens that are left, and how deep the current form is.
struct Parser<'a>(Peekable<Iter<'a, Token>>, usize);

impl Parser<'_> {
    fn op(&mut self, op: Op) -> bool {
        self.0
            .next_if(|t| matches!(t, Token::Op(o) if *o == op))
            .is_some()
    }

    fn ends(&mut self) {
        while self.op(Op::End) {}
    }

    fn bare(&mut self) -> Option<&str> {
        match self.0.peek() {
            Some(Token::Word(word)) => word.bare(),
            _ => None,
        }
    }

    // The text at the start of the next word, before its expansions.
    fn start(&mut self) -> Option<&str> {
        match self.0.peek() {
            Some(Token::Word(Word(parts))) => match parts.first() {
                Some(Part::Text(text)) => Some(text),
                _ => None,
            },
            _ => None,
        }
    }

    fn word(&mut self, text: &str) -> bool {
        let found = self.bare() == Some(text);
        if found {
            self.0.next();
        }
        found
    }

    // The commands up to one of the words, a closing parenthesis or the end.
    fn list(&mut self, until: &[&str]) -> Option<Node> {
        let mut items = Vec::new();
        loop {
            self.ends();
            let closed = self.bare().is_some_and(|word| until.contains(&word));
            if closed || matches!(self.0.peek(), None | Some(Token::Op(Op::Close))) {
                return (!items.is_empty()).then_some(Node::List(items));
            }
            let node = self.chain()?;
            let mode = if self.op(Op::Background) {
                Mode::Background
            } else {
                Mode::Wait
            };
            items.push((node, mode));
            let next = matches!(self.0.peek(), None | Some(Token::Op(Op::Close | Op::End)));
            if mode == Mode::Wait && !next {
                return None;
            }
        }
    }

    fn block(&mut self, end: &str) -> Option<Node> {
        let node = self.list(&[end])?;
        self.word(end).then_some(node)
    }

    fn chain(&mut self) -> Option<Node> {
        let mut left = self.pipe()?;
        // Each step makes a node around the earlier ones.
        for _ in 0..4 * DEPTH {
            let node = if self.op(Op::And) {
                Node::And
            } else if self.op(Op::Or) {
                Node::Or
            } else {
                return Some(left);
            };
            self.ends();
            left = node(Box::new(left), Box::new(self.pipe()?));
        }
        None
    }

    fn pipe(&mut self) -> Option<Node> {
        self.1 += 1;
        let node = (self.1 <= DEPTH).then(|| self.parts())?;
        self.1 -= 1;
        node
    }

    fn parts(&mut self) -> Option<Node> {
        if self.word("time") {
            self.word("-p");
            // An option of another `time` is the name of a program here.
            if self.start().is_some_and(|text| text.starts_with('-')) {
                return None;
            }
            // zsh does not run `time x=$(…)`, also in braces.
            if self.bare() == Some("{") || self.start().and_then(assignment).is_some() {
                return None;
            }
            // Nor does it then keep the exit code of each part of a pipe.
            return Some(Node::Group(Box::new(self.parts()?)));
        }
        if self.word("!") {
            return Some(Node::Not(Box::new(self.pipe()?)));
        }
        let mut nodes = vec![self.command()?];
        while self.op(Op::Pipe) {
            self.ends();
            nodes.push(self.command()?);
        }
        if nodes.len() == 1 {
            return nodes.pop();
        }
        Some(Node::Pipe(nodes))
    }

    fn command(&mut self) -> Option<Node> {
        let node = if self.op(Op::Open) {
            let node = self.list(&[])?;
            if !self.op(Op::Close) {
                return None;
            }
            Node::Subshell(Box::new(node))
        } else if self.word("{") {
            Node::Group(Box::new(self.block("}")?))
        } else if self.word("if") {
            self.branches()?
        } else if self.word("for") {
            self.each()?
        } else if self.word("while") {
            self.cycle(Until::Fails)?
        } else if self.word("until") {
            self.cycle(Until::Passes)?
        } else {
            return self.simple();
        };
        let redirects = self.redirects();
        if redirects.is_empty() {
            return Some(node);
        }
        Some(Node::Redirected(Box::new(node), redirects))
    }

    fn redirects(&mut self) -> Vec<Word> {
        let mut words = Vec::new();
        while let Some(Token::Redirect(word)) = self.0.next_if(|t| matches!(t, Token::Redirect(_)))
        {
            words.push(word.clone());
        }
        words
    }

    fn branches(&mut self) -> Option<Node> {
        let mut branches = Vec::new();
        loop {
            let condition = self.block("then")?;
            let node = self.list(&["elif", "else", "fi"])?;
            branches.push((condition, node));
            if self.word("fi") {
                return Some(Node::If(branches, None));
            }
            if self.word("else") {
                let other = self.block("fi")?;
                return Some(Node::If(branches, Some(Box::new(other))));
            }
            if !self.word("elif") {
                return None;
            }
        }
    }

    fn each(&mut self) -> Option<Node> {
        let name = self.bare()?.to_owned();
        self.0.next();
        if !self.word("in") {
            return None;
        }
        let mut words = Vec::new();
        while let Some(Token::Word(word)) = self.0.next_if(|t| matches!(t, Token::Word(_))) {
            words.push(word.clone());
        }
        if !self.op(Op::End) {
            return None;
        }
        Some(Node::For(name, words, Box::new(self.body()?)))
    }

    fn cycle(&mut self, until: Until) -> Option<Node> {
        let condition = self.list(&["do"])?;
        Some(Node::Loop(
            until,
            Box::new(condition),
            Box::new(self.body()?),
        ))
    }

    fn body(&mut self) -> Option<Node> {
        self.ends();
        if !self.word("do") {
            return None;
        }
        self.block("done")
    }

    fn simple(&mut self) -> Option<Node> {
        let mut simple = Simple::default();
        if self.bare().is_some_and(|word| CLOSERS.contains(&word)) {
            return None;
        }
        // In `[[ … ]]` the operators belong to the test.
        let open = self.bare() == Some("[[");
        while let Some(token) = self
            .0
            .next_if(|t| !matches!(t, Token::Op(op) if !open || *op == Op::End))
        {
            match token {
                Token::Op(_) => {}
                Token::Redirect(word) => simple.redirects.push(word.clone()),
                Token::Word(word) => {
                    simple.words.push(word.clone());
                    if open && word.bare() == Some("]]") {
                        break;
                    }
                    // zsh ends a group at this word, and bash does not.
                    if word.bare() == Some("}") {
                        return None;
                    }
                }
            }
        }
        simple.redirects.extend(self.redirects());
        // A function has parentheses after its name.
        let odd = matches!(self.0.peek(), Some(Token::Op(Op::Open) | Token::Word(_)));
        let closed = !open || simple.words.last().is_some_and(|w| w.bare() == Some("]]"));
        (!odd && closed && !(simple.words.is_empty() && simple.redirects.is_empty()))
            .then_some(Node::Simple(simple))
    }
}
