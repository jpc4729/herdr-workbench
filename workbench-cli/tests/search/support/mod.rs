use crate::fixture::{install, lines, write};
use crate::request;
use serde_json::{Value, json};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

pub(super) const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";

pub(super) const SECOND: &str = "01942906-c44c-7501-90cb-a471bc665c90";

pub(super) struct Home(tempfile::TempDir);

impl Home {
    pub(super) fn new(profiles: &[&str]) -> Self {
        Self(install(profiles))
    }

    pub(super) fn root(&self) -> &Path {
        self.0.path()
    }

    pub(super) fn write(&self, path: &str, records: &[Value]) -> PathBuf {
        write(self.root().join(path), lines(records))
    }

    pub(super) fn run(&self, request: Value) -> Value {
        request::run(self.root(), request)
    }

    pub(super) fn query(&self, q: &str) -> Vec<Value> {
        rows(self.root(), q)
    }

    pub(super) fn claude(&self, profile: &str, id: &str, name: &str) -> PathBuf {
        self.write(&format!("accounts/{profile}/.claude/projects/test/{id}.jsonl"), &[
            json!({"type":"user","cwd":self.root(),"sessionId":id,"message":{"content":"first prompt"}}),
            json!({"type":"custom-title","customTitle":name}),
            json!({"type":"ai-title","aiTitle":"fallback"}),
        ])
    }
}

pub(super) fn append(path: &Path, record: Value) {
    writeln!(
        OpenOptions::new().append(true).open(path).unwrap(),
        "{record}"
    )
    .unwrap();
}

// The answer to a request that must work.
pub(super) fn run(home: &Path, request: impl std::borrow::Borrow<Value>) -> Value {
    let result = request::run(home, request);
    assert!(result.get("error").is_none(), "{result}");
    result
}

pub(super) fn rows(home: &Path, query: &str) -> Vec<Value> {
    run(home, json!({"op":"query","q":query}))["rows"]
        .as_array()
        .unwrap()
        .clone()
}

pub(super) fn rollout(home: &Path, profile: &str, id: &str, events: &[Value]) -> PathBuf {
    let meta = json!({"type":"session_meta","payload":{"cwd":home,"id":id,"source":"cli"}});
    let records = std::iter::once(&meta).chain(events);
    write(
        home.join(format!(
            "accounts/{profile}/.codex/sessions/2026/01/01/rollout-a-{id}.jsonl"
        )),
        lines(records),
    )
}
