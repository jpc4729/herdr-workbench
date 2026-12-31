pub(super) mod records;

use crate::fixture::{self, lines};
use crate::lsof::lsof;
use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tempfile::TempDir;

pub(super) const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";

pub(super) const OTHER: &str = "01942906-c44c-7501-90cb-a471bc665c90";

pub(super) const AGENT: &str = "01942906-c44c-7501-90cb-a471bc665c91";

pub(super) const INNER: &str = "01942906-c44c-7501-90cb-a471bc665c92";

// 2026-01-02T03:04:00Z
const START: i64 = 1_767_323_040_000;

const LIMIT: usize = 256 * 1024;

pub(super) fn time(second: i64) -> i64 {
    START + second * 1000
}

pub(super) struct Home {
    temp: TempDir,
    pub(super) path: PathBuf,
}

impl Home {
    pub(super) fn new() -> Self {
        let temp = fixture::install(&["claude-default", "codex-default"]);
        let path = temp.path().to_owned();
        fs::create_dir_all(path.join("repo/.git")).unwrap();
        lsof(&path, &[]);
        Self { temp, path }
    }

    pub(super) fn file(&self, name: &str) -> String {
        self.path.join(name).to_str().unwrap().to_owned()
    }

    pub(super) fn write(&self, name: &str, text: &str) -> PathBuf {
        fixture::write(self.path.join(name), text)
    }

    // The terminal shows the Claude session with this id.
    pub(super) fn show(&self, id: &str) {
        let session = json!({"pid":72,"sessionId":id,"cwd":self.path});
        self.write(
            "accounts/claude-default/.claude/sessions/72.json",
            &session.to_string(),
        );
    }

    pub(super) fn claude(&self, id: &str, records: &[Value]) {
        self.write(
            &format!("accounts/claude-default/.claude/projects/p/{id}.jsonl"),
            &lines(records),
        );
    }

    pub(super) fn claude_agent(&self, id: &str, facts: &Value, records: &[Value]) {
        let path = format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{id}");
        self.write(&format!("{path}.meta.json"), &facts.to_string());
        self.write(&format!("{path}.jsonl"), &lines(records));
    }

    pub(super) fn codex(&self, name: &str, meta: Value, records: &[Value]) -> PathBuf {
        let mut header = json!({"id":name.get(..36),"cwd":self.path,"source":"cli"});
        header
            .as_object_mut()
            .unwrap()
            .extend(meta.as_object().unwrap().clone());
        let header =
            json!({"timestamp":"2026-01-02T03:04:00.000Z","type":"session_meta","payload":header});
        let records = std::iter::once(&header).chain(records);
        self.write(
            &format!("accounts/codex-default/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-00-{name}.jsonl"),
            &lines(records),
        )
    }

    pub(super) fn run(&self, args: &[String], input: &[u8]) -> Vec<u8> {
        let mut child = fixture::command(self.temp.path())
            .env("HOME", self.path.join("accounts/claude-default"))
            .env("XDG_CACHE_HOME", self.path.join("unused"))
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        // The helper can stop before it reads all of a request.
        let _ = child.stdin.take().unwrap().write_all(input);
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success() && output.stderr.is_empty());
        assert!(output.stdout.len() <= LIMIT, "{}", output.stdout.len());
        output.stdout
    }

    pub(super) fn query(&self, tool: &str, extra: &Value) -> Value {
        let live = json!({"tool":tool,"pid":72,"cwd":self.path});
        let mut request = json!({"op":"work","live":live});
        let fields = request.as_object_mut().unwrap();
        fields.extend(extra.as_object().unwrap().clone());
        request
    }

    pub(super) fn request(&self, tool: &str) -> Value {
        self.ask(tool, &json!({}))
    }

    pub(super) fn ask(&self, tool: &str, extra: &Value) -> Value {
        let request = self.query(tool, extra).to_string();
        serde_json::from_slice(&self.run(&[request], b"")).unwrap()
    }

    pub(super) fn work(&self, tool: &str) -> Value {
        let reply = self.request(tool);
        assert_eq!(reply["status"], "ok", "{reply}");
        reply
    }

    // Whether a file of the saved state has this text.
    pub(super) fn holds(&self, text: &str) -> bool {
        let folder = self.path.join("cache/workbench-search");
        let mut files = folder.read_dir().unwrap().map(|e| e.unwrap().path());
        files.any(|path| {
            let bytes = fs::read(path).unwrap();
            bytes.windows(text.len()).any(|w| w == text.as_bytes())
        })
    }

    // The reply is the same as one with no saved state.
    pub(super) fn same_as_first(&self, tool: &str, about: &str) -> Value {
        let reply = self.work(tool);
        let cache = self.path.join("cache");
        let saved = self.path.join("saved-cache");
        fs::rename(&cache, &saved).unwrap();
        let first = self.work(tool);
        fs::remove_dir_all(&cache).unwrap();
        fs::rename(saved, cache).unwrap();
        assert_eq!(reply, first, "{tool}: {about}");
        reply
    }
}

pub(super) fn step<'a>(reply: &'a Value, id: &str) -> &'a Value {
    let mut found = reply["steps"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["id"] == id);
    let step = found.next().unwrap();
    assert!(found.next().is_none(), "{id} is there twice");
    step
}

pub(super) fn agent<'a>(reply: &'a Value, id: &str) -> &'a Value {
    let agents = reply["agents"].as_array().unwrap();
    agents.iter().find(|a| a["id"] == id).unwrap()
}

pub(super) fn ids(reply: &Value) -> Vec<&str> {
    let steps = reply["steps"].as_array().unwrap();
    steps.iter().map(|s| s["id"].as_str().unwrap()).collect()
}

pub(super) fn append(path: &Path, text: &str) {
    let mut file = fs::File::options().append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}
