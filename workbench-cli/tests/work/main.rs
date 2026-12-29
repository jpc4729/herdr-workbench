//! The Work view: the steps, tests, changed files and agents of the session in a terminal.
//! This file has the fixture and the records that the two tools write.

mod agents;
mod commands;
mod replies;
mod saved_state;
#[path = "../support/mod.rs"]
#[expect(dead_code, reason = "each request here goes through Home")]
mod support;
mod transcripts;

use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use support::lsof;
use tempfile::TempDir;

const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";

const OTHER: &str = "01942906-c44c-7501-90cb-a471bc665c90";

const AGENT: &str = "01942906-c44c-7501-90cb-a471bc665c91";

const INNER: &str = "01942906-c44c-7501-90cb-a471bc665c92";

// 2026-01-02T03:04:00Z
const START: i64 = 1_767_323_040_000;

const LIMIT: usize = 256 * 1024;

fn time(second: i64) -> i64 {
    START + second * 1000
}

struct Home {
    temp: TempDir,
    path: PathBuf,
}

impl Home {
    fn new() -> Self {
        let temp = support::install();
        let path = temp.path().canonicalize().unwrap();
        fs::create_dir_all(path.join("repo/.git")).unwrap();
        lsof(&path, &[]);
        Self { temp, path }
    }

    fn file(&self, name: &str) -> String {
        self.path.join(name).to_str().unwrap().to_owned()
    }

    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.path.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    // The terminal shows the Claude session with this id.
    fn show(&self, id: &str) {
        let session = json!({"pid":72,"sessionId":id,"cwd":self.path});
        self.write(
            "accounts/claude-default/.claude/sessions/72.json",
            &session.to_string(),
        );
    }

    fn claude(&self, id: &str, records: &[Value]) {
        self.write(
            &format!("accounts/claude-default/.claude/projects/p/{id}.jsonl"),
            &lines(records),
        );
    }

    fn claude_agent(&self, id: &str, facts: &Value, records: &[Value]) {
        let path = format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{id}");
        self.write(&format!("{path}.meta.json"), &facts.to_string());
        self.write(&format!("{path}.jsonl"), &lines(records));
    }

    fn codex(&self, name: &str, meta: Value, records: &[Value]) -> PathBuf {
        let mut header = json!({"id":name.get(..36),"cwd":self.path,"source":"cli"});
        header
            .as_object_mut()
            .unwrap()
            .extend(meta.as_object().unwrap().clone());
        let header =
            json!({"timestamp":"2026-01-02T03:04:00.000Z","type":"session_meta","payload":header});
        let records = [std::slice::from_ref(&header), records].concat();
        self.write(
            &format!("accounts/codex-default/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-00-{name}.jsonl"),
            &lines(&records),
        )
    }

    fn run(&self, args: &[String], input: &[u8]) -> Vec<u8> {
        let mut child = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
            .env_clear()
            .env("WORKBENCH_ROOT", self.temp.path())
            .env("HOME", self.temp.path().join("accounts/claude-default"))
            .env("PATH", self.temp.path())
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

    fn query(&self, tool: &str, extra: &Value) -> Value {
        let live = json!({"tool":tool,"pid":72,"cwd":self.path});
        let mut request = json!({"op":"work","live":live});
        let fields = request.as_object_mut().unwrap();
        fields.extend(extra.as_object().unwrap().clone());
        request
    }

    fn request(&self, tool: &str) -> Value {
        self.ask(tool, &json!({}))
    }

    fn ask(&self, tool: &str, extra: &Value) -> Value {
        let request = self.query(tool, extra).to_string();
        serde_json::from_slice(&self.run(&[request], b"")).unwrap()
    }

    fn work(&self, tool: &str) -> Value {
        let reply = self.request(tool);
        assert_eq!(reply["status"], "ok", "{reply}");
        reply
    }

    // Whether a file of the saved state has this text.
    fn holds(&self, text: &str) -> bool {
        let folder = self.path.join("cache/workbench-search");
        let mut files = folder.read_dir().unwrap().map(|e| e.unwrap().path());
        files.any(|path| {
            let bytes = fs::read(path).unwrap();
            bytes.windows(text.len()).any(|w| w == text.as_bytes())
        })
    }

    // The reply is the same as one with no saved state.
    fn same_as_first(&self, tool: &str, about: &str) -> Value {
        let reply = self.work(tool);
        let cache = self.path.join("cache");
        let saved = self.path.join("saved-cache");
        fs::rename(&cache, &saved).unwrap();
        let request = self.query(tool, &json!({})).to_string();
        let first: Value = serde_json::from_slice(&self.run(&[request], b"")).unwrap();
        fs::remove_dir_all(&cache).unwrap();
        fs::rename(saved, cache).unwrap();
        assert_eq!(reply, first, "{tool}: {about}");
        reply
    }
}

fn lines(records: &[Value]) -> String {
    records.iter().map(|r| format!("{r}\n")).collect()
}

fn stamp(second: i64) -> String {
    format!(
        "2026-01-02T03:{:02}:{:02}.000Z",
        4 + second / 60,
        second % 60
    )
}

fn said(second: i64, id: &str, content: Value) -> Value {
    json!({"parentUuid":null,"type":"user","uuid":id,"timestamp":stamp(second),
        "message":{"role":"user","content":content}})
}

fn call(second: i64, id: &str, name: &str, input: Value) -> Value {
    json!({"parentUuid":null,"type":"assistant","timestamp":stamp(second),"cwd":"/repo","message":{
        "role":"assistant","model":"model-a","content":[
            {"type":"tool_use","id":id,"name":name,"input":input}]}})
}

fn result(second: i64, id: &str, text: &str, extra: Value) -> Value {
    json!({"parentUuid":null,"type":"user","timestamp":stamp(second),"toolUseResult":extra,
        "message":{"role":"user","content":[
            {"type":"tool_result","tool_use_id":id,"content":text}]}})
}

fn refused(second: i64, id: &str, text: &str) -> Value {
    json!({"parentUuid":null,"type":"user","timestamp":stamp(second),"toolUseResult":text,
        "message":{"role":"user","content":[
            {"type":"tool_result","tool_use_id":id,"content":text,"is_error":true}]}})
}

fn bash(second: i64, id: &str, script: &str) -> [Value; 2] {
    [
        call(second, id, "Bash", json!({"command":script})),
        result(second + 1, id, "", json!({"stdout":"","interrupted":false})),
    ]
}

fn notice(second: i64, id: &str, task: &str, summary: &str) -> Value {
    let text = format!(
        "<task-notification>\n<task-id>{task}</task-id>\n<tool-use-id>{id}</tool-use-id>\n\
         <status>completed</status>\n<summary>{summary}</summary>\n</task-notification>"
    );
    json!({"type":"queue-operation","operation":"enqueue","timestamp":stamp(second),"content":text})
}

fn event(second: i64, payload: Value) -> Value {
    json!({"timestamp":stamp(second),"type":"event_msg","payload":payload})
}

fn item(start: i64, end: i64, thread: &str, item: Value) -> Value {
    event(
        end,
        json!({"type":"item_completed","thread_id":thread,"item":item,
        "started_at_ms":time(start),"completed_at_ms":time(end)}),
    )
}

fn shell(start: i64, end: i64, thread: &str, id: &str, script: &str, exit: Value) -> Value {
    item(
        start,
        end,
        thread,
        json!({"type":"CommandExecution","id":id,"command":["/bin/zsh","-lc",script],"cwd":"/repo",
            "status":if exit.is_null() {"in_progress"} else if exit == 0 {"completed"} else {"failed"},
            "exit_code":exit,"aggregated_output":"hidden-text"}),
    )
}

fn activity(second: i64, thread: &str, agent: &str, kind: &str) -> Value {
    let id = format!("{kind}-{second}");
    item(
        second,
        second,
        thread,
        json!({"type":"SubAgentActivity","id":id,"kind":kind,"agent_thread_id":agent,
            "model":"model-b"}),
    )
}

fn turn(second: i64, id: &str, kind: &str) -> Value {
    event(second, json!({"type":kind,"turn_id":id}))
}

fn step<'a>(reply: &'a Value, id: &str) -> &'a Value {
    let mut found = reply["steps"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["id"] == id);
    let step = found.next().unwrap();
    assert!(found.next().is_none(), "{id} is there twice");
    step
}

fn agent<'a>(reply: &'a Value, id: &str) -> &'a Value {
    let agents = reply["agents"].as_array().unwrap();
    agents.iter().find(|a| a["id"] == id).unwrap()
}

fn cut(reply: &Value, key: &str) -> usize {
    usize::try_from(reply["cut"][key].as_u64().unwrap()).unwrap()
}

fn ids(reply: &Value) -> Vec<&str> {
    let steps = reply["steps"].as_array().unwrap();
    steps.iter().map(|s| s["id"].as_str().unwrap()).collect()
}

// The same small session in the format of each tool: a prompt, an edit, a
// failed test, an image, and a reviewer that runs a command and then goes on.
fn claude_session(home: &Home) {
    let patch = json!({"filePath":home.file("repo/a.rs"),"type":"update","structuredPatch":[
        {"lines":[" same","-old","+new","+more"]}]});
    let image = json!({"parentUuid":null,"type":"user","timestamp":stamp(8),"message":{
        "role":"user","content":[{"type":"tool_result","tool_use_id":"view","content":[
            {"type":"image","source":{"type":"base64","data":"AAAA"}}]}]}});
    let mut ask = said(0, "ask", json!("Fix the table"));
    ask["cwd"] = json!(home.path);
    home.show(ID);
    home.claude(
        ID,
        &[
            ask,
            call(
                1,
                "edit",
                "Edit",
                json!({"file_path":home.file("repo/a.rs"),
                "old_string":"same\nold","new_string":"same\nnew\nmore"}),
            ),
            result(2, "edit", "done", patch),
            call(3, "test", "Bash", json!({"command":"cargo test"})),
            refused(5, "test", "Exit code 101\nhidden-text"),
            call(7, "view", "Read", json!({"file_path":"/shot.png"})),
            image,
            call(
                10,
                "review",
                "Agent",
                json!({"subagent_type":"reviewer","description":"look"}),
            ),
            result(
                11,
                "review",
                "",
                json!({"status":"async_launched","agentId":AGENT}),
            ),
            notice(20, "review", AGENT, "Agent \"look\" finished"),
            call(30, "again", "SendMessage", json!({"to":AGENT})),
            result(31, "again", "", json!({"resumedAgentId":AGENT})),
            notice(40, "again", AGENT, "Agent \"look\" finished"),
        ],
    );
    home.claude_agent(
        AGENT,
        &json!({"agentType":"reviewer","description":"look","spawnDepth":1}),
        &bash(12, "read", "git diff"),
    );
}

fn codex_session(home: &Home) {
    let path = home.codex(
        ID,
        json!({}),
        &[
            json!({"timestamp":stamp(0),"type":"turn_context","payload":{"model":"model-a"}}),
            item(
                0,
                0,
                ID,
                json!({"type":"UserMessage","id":"ask","content":[
                    {"type":"text","text":"Fix the table"}]}),
            ),
            item(
                1,
                2,
                ID,
                json!({"type":"FileChange","id":"edit","status":"completed","changes":{
                    home.file("repo/a.rs"):{"type":"update",
                        "unified_diff":"@@ -1,2 +1,3 @@\n same\n-old\n+new\n+more\n"}}}),
            ),
            shell(3, 5, ID, "test", "cargo test", json!(101)),
            item(
                7,
                8,
                ID,
                json!({"type":"ImageView","id":"view","path":"/shot.png"}),
            ),
            activity(10, ID, AGENT, "started"),
            activity(20, ID, AGENT, "completed"),
            activity(30, ID, AGENT, "interacted"),
            activity(40, ID, AGENT, "completed"),
        ],
    );
    home.codex(
        AGENT,
        json!({"parent_thread_id":ID,"agent_role":"reviewer","agent_path":"/root/look",
            "source":{"subagent":{}}}),
        &[
            turn(10, "review", "task_started"),
            json!({"timestamp":stamp(10),"type":"turn_context","payload":{"model":"model-a"}}),
            item(
                10,
                10,
                AGENT,
                json!({"type":"UserMessage","id":"task","content":[{"type":"text","text":"Look"}]}),
            ),
            shell(12, 13, AGENT, "read", "git diff", json!(0)),
            turn(20, "review", "task_complete"),
            turn(30, "again", "task_started"),
            turn(40, "again", "task_complete"),
        ],
    );
    lsof(&home.path, &[path]);
}

fn append(path: &Path, text: &str) {
    let mut file = fs::File::options().append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}
