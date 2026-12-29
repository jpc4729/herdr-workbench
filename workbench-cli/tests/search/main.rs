//! workbench-search: the index of saved sessions, the search in it, and which session is safe to open.

mod accounts;
mod agy;
mod claude_codex;
mod grok;
mod index;
mod pages;
mod query;
#[path = "../support/mod.rs"]
mod support;
mod targets;

use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";

const SECOND: &str = "01942906-c44c-7501-90cb-a471bc665c90";

struct Home(tempfile::TempDir);

impl Home {
    fn new() -> Self {
        Self(support::install())
    }

    fn root(&self) -> &Path {
        self.0.path()
    }

    fn write(&self, path: &str, records: &[Value]) -> PathBuf {
        let file = self.root().join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(
            &file,
            records.iter().map(|v| format!("{v}\n")).collect::<String>(),
        )
        .unwrap();
        file
    }

    fn run(&self, request: Value) -> Value {
        support::run(self.root(), request)
    }

    fn query(&self, q: &str) -> Vec<Value> {
        self.run(json!({"op":"query","q":q}))["rows"]
            .as_array()
            .unwrap()
            .clone()
    }

    fn claude(&self, profile: &str, id: &str, name: &str) -> PathBuf {
        self.write(&format!("accounts/{profile}/.claude/projects/test/{id}.jsonl"), &[
            json!({"type":"user","cwd":self.root(),"sessionId":id,"message":{"content":"first prompt"}}),
            json!({"type":"custom-title","customTitle":name}),
            json!({"type":"ai-title","aiTitle":"fallback"}),
        ])
    }
}

fn append(path: &Path, record: Value) {
    writeln!(
        OpenOptions::new().append(true).open(path).unwrap(),
        "{record}"
    )
    .unwrap();
}

// The answer to a request that must work.
fn run(home: &Path, request: impl std::borrow::Borrow<Value>) -> Value {
    let result = support::run(home, request);
    assert!(result.get("error").is_none(), "{result}");
    result
}

fn rows(home: &Path, query: &str) -> Vec<Value> {
    run(home, json!({"op":"query","q":query}))["rows"]
        .as_array()
        .unwrap()
        .clone()
}

fn write(path: PathBuf, text: impl AsRef<[u8]>) -> PathBuf {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, text).unwrap();
    path
}
