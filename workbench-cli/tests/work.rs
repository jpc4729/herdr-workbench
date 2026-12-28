mod support;
use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};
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
        let temp = support::new();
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

#[test]
fn both_tools_give_the_same_shape() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        let reply = home.work(tool);
        let file = home.file("repo/a.rs");
        let mut steps = vec![
            json!({"agent":"","id":"ask","kind":"prompt","at":time(0),"end":time(0),
                "state":"done","text":"Fix the table","images":0}),
            json!({"agent":"","id":"edit","kind":"edit","at":time(1),"end":time(2),"state":"done",
                "files":[{"path":file,"change":"update","added":2,"removed":1}]}),
            json!({"agent":"","id":"test","kind":"command","at":time(3),"end":time(5),
                "state":"done","text":"cargo test","cwd":"/repo","folder":"/repo","exit":101,"test":true,"masked":false}),
            json!({"agent":"","id":"view","kind":"image","at":time(7),"end":time(8),
                "state":"done","path":"/shot.png"}),
            json!({"agent":AGENT,"id":"read","kind":"command","at":time(12),"end":time(13),
                "state":"done","text":"git diff","cwd":"/repo","folder":"/repo","exit":0,"test":false,"masked":false}),
        ];
        if tool == "claude" {
            // Only Claude writes to an agent with a tool.
            steps.push(json!({"agent":"","id":"again","kind":"tool","at":time(30),
                "end":time(31),"state":"done","name":"SendMessage","text":"","images":0}));
        }
        assert_eq!(
            reply,
            json!({
                "status":"ok",
                "session":{"tool":tool,"profile":format!("{tool}-default"),"id":ID,"cwd":home.path,"model":"model-a",
                    "start":time(0),"end":time(40)},
                "steps":steps,
                "files":[{"path":file,"checkout":home.path.join("repo"),"added":2,"removed":1,
                    "edits":1,"last":time(2)}],
                "agents":[{"id":AGENT,"type":"reviewer","name":"look","model":"model-a",
                    "parent":"","via":"native","recorded":true,"runs":[
                        {"id":"review","start":time(10),"end":time(20),"state":"done"},
                        {"id":"again","start":time(30),"end":time(40),"state":"done"}]}],
                "checkouts":[{"path":home.path.join("repo"),"files":1,"added":2,"removed":1,
                    "edits":1,"last":time(2)}],
                "tests":[steps[2]],
                "cut":{"steps":0,"files":0,"agents":0,"tests":0},
            })
        );
    }
}

#[test]
fn only_the_finished_review_has_its_report_and_it_stays_out_of_the_cache() {
    let home = Home::new();
    let finding = "P1 form.rs:5 loses the input.";
    let verdict = "VERDICT: not ready | Input lost";
    let report = format!("{finding}\n{}\n{verdict}", "x".repeat(10_000));
    claude_session(&home);
    home.claude_agent(
        AGENT,
        &json!({"agentType":"reviewer"}),
        &[
            json!({"type":"assistant","timestamp":stamp(39),"isSidechain":true,"message":{
            "stop_reason":"end_turn","content":[{"type":"text","text":report}]}}),
        ],
    );
    home.claude_agent(
        OTHER,
        &json!({"agentType":"reviewer"}),
        &[
            said(32, "other", json!("Check the output.")),
            json!({"type":"assistant","timestamp":stamp(38),"message":{
                "stop_reason":"end_turn","content":"VERDICT: ready | Output kept"}}),
        ],
    );
    codex_session(&home);
    home.codex(
        AGENT,
        json!({"source":{"subagent":{"thread_spawn":{"parent_thread_id":ID,"agent_role":"reviewer"}}}}),
        &[
            turn(10, "review", "task_started"),
            turn(20, "review", "task_complete"),
            turn(30, "again", "task_started"),
            event(
                40,
                json!({"type":"task_complete","turn_id":"again","last_agent_message":report}),
            ),
        ],
    );
    for tool in ["claude", "codex"] {
        let reply = home.work(tool);
        if tool == "claude" {
            assert_eq!(
                agent(&reply, OTHER)["runs"][0]["report"],
                "VERDICT: ready | Output kept"
            );
        }
        let runs = &agent(&reply, AGENT)["runs"];
        assert_eq!(runs[0]["report"], Value::Null, "{tool}");
        let shown = runs[1]["report"].as_str().unwrap();
        assert!(
            shown.starts_with(finding) && shown.ends_with(verdict),
            "{tool}"
        );
        assert!(shown.len() < report.len());
        assert!(!home.holds("Input lost"));
        assert_eq!(home.same_as_first(tool, "review"), reply);
    }
}

#[test]
fn claude_subagents_and_workflow_agents_count() {
    let home = Home::new();
    claude_session(&home);
    let write = |id| {
        [
            call(
                14,
                id,
                "Write",
                json!({"file_path":home.file("notes/b.md"),"content":"1\n2\n"}),
            ),
            result(15, id, "", json!({"type":"create","structuredPatch":[]})),
        ]
    };
    home.claude_agent(
        "inner",
        &json!({"agentType":"clerk","toolUseId":"start","spawnDepth":2}),
        &write("write"),
    );
    home.claude_agent(
        AGENT,
        &json!({"agentType":"reviewer","spawnDepth":1}),
        &[call(13, "start", "Agent", json!({}))],
    );
    home.write(
        &format!(
            "accounts/claude-default/.claude/projects/p/{ID}/subagents/workflows/w/agent-flow.jsonl"
        ),
        &lines(&write("flow")),
    );
    home.write(
        &format!(
            "accounts/claude-default/.claude/projects/p/{ID}/subagents/workflows/w/journal.jsonl"
        ),
        "{}\n",
    );
    let reply = home.work("claude");
    assert_eq!(step(&reply, "write")["agent"], "inner");
    assert_eq!(step(&reply, "flow")["agent"], "flow");
    assert_eq!(agent(&reply, "inner")["type"], "clerk");
    assert_eq!(agent(&reply, "inner")["parent"], AGENT);
    // The folder is in no checkout, and it is gone.
    assert_eq!(
        reply["files"][0],
        json!({"path":home.file("notes/b.md"),"checkout":null,"added":4,"removed":0,
            "edits":2,"last":time(15)})
    );
}

#[test]
fn a_split_with_another_session_header_cannot_supply_evidence() {
    let home = Home::new();
    let main = home.codex(ID, json!({}), &[shell(1, 2, ID, "own", "ls", json!(0))]);
    home.codex(
        &format!("{ID}_{AGENT}"),
        json!({"id": OTHER}),
        &[shell(3, 4, OTHER, "foreign", "cargo test", json!(0))],
    );
    lsof(&home.path, &[main]);
    assert_eq!(ids(&home.work("codex")), ["own"]);
}

#[test]
fn codex_subagents_count_with_their_own_rollouts() {
    let home = Home::new();
    let main = home.codex(ID, json!({}), &[activity(1, ID, AGENT, "started")]);
    home.codex(
        AGENT,
        json!({"parent_thread_id":ID}),
        &[
            activity(2, AGENT, INNER, "started"),
            // This writes to the main session, which is not an agent.
            activity(3, AGENT, ID, "interacted"),
            // This one writes to another session, whose work is not its own.
            activity(3, AGENT, OTHER, "interacted"),
        ],
    );
    let moved = json!({"type":"FileChange","id":"move","status":"completed","changes":{
        home.file("repo/old.rs"):{"type":"update","unified_diff":"@@ -1 +1 @@\n-a\n+b\n",
            "move_path":home.file("repo/new.rs")}}});
    home.codex(
        INNER,
        json!({"parent_thread_id":AGENT,"agent_role":"clerk"}),
        &[
            item(4, 5, INNER, moved),
            shell(6, 7, INNER, "inner", "ls", json!(0)),
        ],
    );
    // Another session of the same profile.
    home.codex(
        OTHER,
        json!({}),
        &[shell(6, 7, OTHER, "other", "ls", json!(0))],
    );
    lsof(&home.path, &[main]);
    let reply = home.work("codex");
    assert_eq!(ids(&reply), ["move", "inner"]);
    assert_eq!(step(&reply, "inner")["agent"], INNER);
    assert_eq!(agent(&reply, INNER)["parent"], AGENT);
    assert!(
        reply["agents"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["id"] != ID)
    );
    let files: Vec<_> = reply["files"].as_array().unwrap().iter().collect();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0]["path"], json!(home.path.join("repo/new.rs")));
    assert_eq!(files[0]["added"], 1);
}

#[test]
fn copied_records_count_once() {
    let home = Home::new();
    claude_session(&home);
    let path = format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl");
    let mut text = fs::read_to_string(home.path.join(&path)).unwrap();
    // A resumed session can repeat a record, and a request repeats all of them.
    let copies: String = text
        .lines()
        .filter(|line| line.contains("\"edit\"") || line.contains("cargo test"))
        .map(|line| {
            let message = serde_json::from_str::<Value>(line).unwrap()["message"].clone();
            let blob = json!({"type":"api-request-blob","timestamp":stamp(50),"message":message});
            format!("{line}\n{blob}\n")
        })
        .collect();
    text.push_str(&copies);
    // The type can also come last.
    text.push_str("{\"message\":{\"content\":[{\"type\":\"tool_use\",\"id\":\"blob\",\"name\":\"Bash\"}]},\"type\":\"api-request-blob\"}\n");
    home.write(&path, &text);
    // An agent that forks the session starts with a copy of its records.
    let own = lines(&bash(12, "read", "git diff"));
    home.write(
        &format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{AGENT}.jsonl"),
        &format!("{text}{own}"),
    );
    let reply = home.work("claude");
    assert_eq!(
        ids(&reply),
        ["ask", "edit", "test", "view", "read", "again"]
    );
    assert_eq!(step(&reply, "edit")["agent"], "");
    assert_eq!(reply["files"][0]["edits"], 1);
    assert_eq!(reply["agents"].as_array().unwrap().len(), 1);
    assert_eq!(reply["agents"][0]["runs"].as_array().unwrap().len(), 2);
}

#[test]
fn a_codex_fork_counts_copied_records_once() {
    let home = Home::new();
    let shared = [
        turn(0, "first", "task_started"),
        shell(1, 2, ID, "shared", "cargo test", json!(0)),
        turn(3, "first", "task_complete"),
    ];
    let start = activity(4, ID, AGENT, "started");
    let main = home.codex(ID, json!({}), &[&shared[..], &[start]].concat());
    home.codex(
        AGENT,
        json!({"parent_thread_id":ID}),
        &[
            &shared[..],
            &[
                turn(5, "own", "task_started"),
                shell(6, 7, AGENT, "own-step", "ls", json!(0)),
            ],
        ]
        .concat(),
    );
    lsof(&home.path, &[main]);
    let reply = home.work("codex");
    assert_eq!(ids(&reply), ["shared", "own-step"]);
    assert_eq!(step(&reply, "shared")["agent"], "");
    assert_eq!(
        agent(&reply, AGENT)["runs"],
        json!([{"id":"own","start":time(5),"end":null,"state":"running"}])
    );
}

#[test]
fn a_background_command_has_no_exit_code_until_the_record_gives_one() {
    let home = Home::new();
    home.show(ID);
    let background = |second, id: &str, task: &str| {
        [
            call(second, id, "Bash", json!({"command":"cargo test"})),
            result(second + 1, id, "", json!({"backgroundTaskId":task})),
        ]
    };
    let mut records = [
        background(0, "one", "b1"),
        background(2, "two", "b2"),
        background(4, "three", "b3"),
        [
            call(6, "stop", "TaskStop", json!({"task_id":"b3"})),
            result(7, "stop", "", json!({})),
        ],
    ]
    .concat();
    home.claude(ID, &records);
    let open = json!([null, null, "running"]);
    let state = |reply: &Value, id| {
        let step = step(reply, id);
        json!([step["exit"], step["end"], step["state"]])
    };
    let reply = home.work("claude");
    assert_eq!(state(&reply, "one"), open);
    assert_eq!(state(&reply, "two"), open);
    assert_eq!(state(&reply, "three"), json!([null, time(7), "stopped"]));

    records.push(notice(
        10,
        "one",
        "b1",
        "Background command \"t\" completed (exit code 0)",
    ));
    // The conversation repeats the notice of the queue later.
    records.push(said(
        12,
        "echo",
        notice(
            12,
            "one",
            "b1",
            "Background command \"t\" failed with exit code 9",
        )["content"]
            .clone(),
    ));
    records.push(notice(
        11,
        "two",
        "b2",
        "Background command \"t\" failed with exit code 3",
    ));
    home.claude(ID, &records);
    let reply = home.work("claude");
    assert_eq!(state(&reply, "one"), json!([0, time(10), "done"]));
    assert_eq!(state(&reply, "two"), json!([3, time(11), "done"]));
    assert!(!ids(&reply).contains(&"echo"));

    let running = shell(0, 1, ID, "one", "cargo test", Value::Null);
    let ended = shell(0, 9, ID, "one", "cargo test", json!(2));
    let path = home.codex(ID, json!({}), std::slice::from_ref(&running));
    lsof(&home.path, &[path]);
    assert_eq!(state(&home.work("codex"), "one"), open);
    home.codex(ID, json!({}), &[running, ended]);
    let reply = home.work("codex");
    assert_eq!(state(&reply, "one"), json!([2, time(9), "done"]));
}

#[test]
fn the_main_log_can_end_the_background_command_of_an_agent() {
    let home = Home::new();
    claude_session(&home);
    home.claude_agent(
        AGENT,
        &json!({}),
        &[
            call(12, "slow", "Bash", json!({"command":"cargo test"})),
            result(13, "slow", "", json!({"backgroundTaskId":"b1"})),
        ],
    );
    let path = home.path.join(format!(
        "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    ));
    let end = notice(
        50,
        "slow",
        "b1",
        "Background command \"t\" completed (exit code 0)",
    );
    let text = fs::read_to_string(&path).unwrap() + &lines(&[end]);
    fs::write(&path, text).unwrap();
    let reply = home.work("claude");
    assert_eq!(step(&reply, "slow")["exit"], 0);
    assert_eq!(step(&reply, "slow")["end"], time(50));
}

#[test]
fn a_refused_call_has_no_result() {
    let home = Home::new();
    home.show(ID);
    home.claude(
        ID,
        &[
            call(0, "deny", "Bash", json!({"command":"cargo test"})),
            refused(1, "deny", "Permission was denied"),
            call(
                2,
                "edit",
                "Edit",
                json!({"file_path":home.file("repo/a.rs"),"new_string":"a"}),
            ),
            refused(3, "edit", "File has not been read yet"),
            call(4, "agent", "Agent", json!({"subagent_type":"reviewer"})),
            refused(5, "agent", "No such agent"),
            call(6, "none", "Bash", json!({"command":"rg nothing"})),
            result(
                7,
                "none",
                "",
                json!({"returnCodeInterpretation":"No matches found"}),
            ),
        ],
    );
    let reply = home.work("claude");
    assert_eq!(step(&reply, "deny")["state"], "stopped");
    assert_eq!(step(&reply, "deny")["exit"], Value::Null);
    assert_eq!(step(&reply, "edit")["files"], json!([]));
    assert_eq!(step(&reply, "none")["exit"], 1);
    assert_eq!(reply["files"], json!([]));
    assert_eq!(reply["agents"], json!([]));
}

#[test]
fn a_clear_shows_the_new_session_and_a_resume_the_old_one() {
    let home = Home::new();
    claude_session(&home);
    // Claude writes no transcript before the first prompt.
    home.show(OTHER);
    let empty = home.work("claude");
    assert_eq!(empty["session"]["id"], OTHER);
    for key in ["steps", "files", "agents"] {
        assert_eq!(empty[key], json!([]));
    }
    home.claude(OTHER, &[said(60, "new", json!("Next task"))]);
    assert_eq!(ids(&home.work("claude")), ["new"]);
    home.show(ID);
    assert_eq!(home.work("claude")["steps"].as_array().unwrap().len(), 6);

    codex_session(&home);
    let old = fs::read_to_string(home.path.join("open")).unwrap();
    let new = home.codex(OTHER, json!({}), &[]);
    lsof(&home.path, &[new]);
    let empty = home.work("codex");
    assert_eq!(empty["session"]["id"], OTHER);
    assert_eq!(empty["steps"], json!([]));
    // A rewound thread goes on in a second file.
    home.codex(
        &format!("{ID}_{INNER}"),
        json!({}),
        &[shell(50, 51, ID, "later", "ls", json!(0))],
    );
    fs::write(home.path.join("open"), old).unwrap();
    let reply = home.work("codex");
    assert_eq!(
        ids(&reply),
        ["ask", "edit", "test", "view", "read", "later"]
    );
}

#[test]
fn what_cannot_be_read_is_unknown() {
    let home = Home::new();
    let unknown = |tool: &str, reason: &str| {
        assert_eq!(
            home.request(tool),
            json!({"status":"unknown","reason":reason}),
            "{tool}"
        );
    };
    unknown("agy", "tool");
    unknown("grok", "tool");
    unknown("", "tool");
    unknown("claude", "session");
    unknown("codex", "session");
    claude_session(&home);
    let agent =
        format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{AGENT}.jsonl");
    let main = format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl");
    for path in [agent, main] {
        let path = home.path.join(path);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        unknown("claude", "unreadable");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        home.work("claude");
    }
}

#[test]
fn a_malformed_record_hides_no_other_step() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        let before = home.work(tool);
        let path = if tool == "claude" {
            home.path.join(format!(
                "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
            ))
        } else {
            let open = fs::read_to_string(home.path.join("open")).unwrap();
            PathBuf::from(open.trim().strip_prefix('n').unwrap())
        };
        let bad = [
            "",
            "{\"type\":\"user\",\"message\":",
            "null",
            "[]",
            "{\"type\":7}",
            "{\"type\":\"user\",\"timestamp\":1,\"message\":{\"content\":[7,{\"type\":\"tool_result\"}]}}",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\"}]}}",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"item_completed\",\"item\":[]}}",
        ]
        .join("\n");
        let text = fs::read_to_string(&path).unwrap();
        let mut mixed = String::new();
        for (i, line) in text.lines().enumerate() {
            mixed.push_str(line);
            mixed.push('\n');
            // The first line of a rollout names its session.
            if tool == "claude" || i > 0 {
                mixed.push_str(&bad);
                mixed.push('\n');
            }
        }
        fs::write(&path, mixed).unwrap();
        assert_eq!(home.work(tool), before);
    }
}

#[test]
fn only_a_prompt_of_the_user_is_a_prompt() {
    let home = Home::new();
    home.show(ID);
    let long = "é".repeat(1001);
    home.claude(
        ID,
        &[
            said(0, "clear", json!("<command-name>/clear</command-name>")),
            said(1, "mail", json!("<hc from=\"t1\">Done</hc>")),
            said(
                2,
                "look",
                json!([{"type":"text","text":"Like this"},{"type":"image","source":{"data":"AAAA"}}]),
            ),
            said(3, "long", json!(long)),
        ],
    );
    let reply = home.work("claude");
    assert_eq!(ids(&reply), ["look", "long"]);
    assert_eq!(step(&reply, "look")["images"], 1);
    assert_eq!(step(&reply, "look")["cut"], Value::Null);
    assert_eq!(step(&reply, "long")["cut"], true);
    assert_eq!(step(&reply, "long")["text"], long[..2000]);
}

#[test]
fn the_store_keeps_no_more_of_a_prompt_than_a_reply_shows() {
    // Two long prompts that differ only after the part that a reply shows.
    let start = "word ".repeat(300);
    let (one, two) = (format!("{start}tail-one"), format!("{start}tail-two"));
    let home = Home::new();
    home.show(ID);
    let queued = |second, id: &str, text: &str| {
        json!({"type":"attachment","uuid":id,"timestamp":stamp(second),"attachment":{
            "type":"queued_command","commandMode":"prompt","prompt":text}})
    };
    home.claude(
        ID,
        &[
            queued(0, "queued", &one),
            said(1, "said", json!(one)),
            queued(2, "other", &one),
            said(3, "last", json!(two)),
        ],
    );
    // The conversation repeats a prompt that waited, but not another one.
    let reply = home.same_as_first("claude", "long prompts");
    assert_eq!(ids(&reply), ["said", "other", "last"]);
    assert_eq!(step(&reply, "last")["cut"], true);

    // An old and a new record of the same Codex message count once.
    let old = |second, text: &str| {
        json!({"timestamp":stamp(second),"type":"response_item","payload":{
            "type":"message","role":"user","content":[{"type":"input_text","text":text}]}})
    };
    let new = |second, id: &str, text: &str| {
        let content = json!([{"type":"text","text":text}]);
        item(
            second,
            second,
            ID,
            json!({"type":"UserMessage","id":id,"content":content}),
        )
    };
    let records = [
        old(0, &one),
        new(1, "one", &one),
        old(2, &two),
        new(3, "again", &one),
    ];
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.same_as_first("codex", "long prompts");
    assert_eq!(ids(&reply).len(), 3);
    assert!(home.holds("word word") && !home.holds("tail-"));
}

// The folder of each step of a Claude session in `repo`.
fn folders(home: &Home, scripts: &[&str]) -> Vec<Value> {
    let cwd = home.file("repo");
    let runs = scripts.iter().zip(0..).flat_map(|(script, i)| {
        let mut run = bash(i, &format!("run-{i}"), script);
        run[0]["cwd"] = json!(cwd);
        run
    });
    home.claude(ID, &runs.collect::<Vec<_>>());
    let steps = home.work("claude")["steps"].take();
    let steps = steps.as_array().unwrap().iter();
    steps.map(|step| step["folder"].clone()).collect()
}

#[test]
fn a_step_has_the_real_folder_of_its_command() {
    let home = Home::new();
    home.show(ID);
    let copy = home.file("copy");
    for folder in ["repo/app", "repo/inner/.git", "copy/.git", "copy/tests"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    for (link, to) in [("repo/link", "copy/tests"), ("alias", "copy")] {
        std::os::unix::fs::symlink(home.path.join(to), home.path.join(link)).unwrap();
    }
    let gone = home.file("gone/x");
    let cases = [
        ("cargo test".to_owned(), json!(home.file("repo"))),
        (
            "cd app && cargo test".to_owned(),
            json!(home.file("repo/app")),
        ),
        (
            format!("cd {} && cargo test", home.file("alias")),
            json!(copy),
        ),
        (
            "cd link && cargo test".to_owned(),
            json!(home.file("copy/tests")),
        ),
        ("cd ../copy && cargo test".to_owned(), json!(copy)),
        ("make -C ../copy test".to_owned(), json!(copy)),
        // The shell and a program take `..` of a link in different ways.
        ("cd link && cd .. && cargo test".to_owned(), Value::Null),
        // It is gone, but it was in no checkout.
        (format!("cd {gone} && cargo test"), json!(gone)),
        // A folder that is gone can have been a checkout of its own.
        ("cd trees/x && cargo test".to_owned(), Value::Null),
        // The tests of another checkout.
        (format!("pytest {copy}/tests"), Value::Null),
        (format!("bash {copy}/test.sh"), Value::Null),
        ("pytest inner/tests/a.py".to_owned(), Value::Null),
        ("pytest app/a.py".to_owned(), json!(home.file("repo"))),
        (
            format!("cargo test --target-dir {copy}"),
            json!(home.file("repo")),
        ),
        (
            "npx vitest run -t /orders".to_owned(),
            json!(home.file("repo")),
        ),
    ];
    let scripts: Vec<_> = cases.iter().map(|(script, _)| script.as_str()).collect();
    for ((script, expected), found) in cases.iter().zip(folders(&home, &scripts)) {
        assert_eq!(found, *expected, "{script}");
    }
}

#[test]
fn a_codex_step_has_a_url_as_its_folder() {
    let home = Home::new();
    let folder = home.file("a b%é");
    fs::create_dir_all(&folder).unwrap();
    let mut run = shell(0, 1, ID, "run", "cargo test", json!(0));
    let url = folder
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace('é', "%C3%A9");
    run["payload"]["item"]["cwd"] = json!(format!("file://{url}"));
    lsof(&home.path, &[home.codex(ID, json!({}), &[run])]);
    let reply = home.work("codex");
    let found = &reply["tests"][0];
    assert_eq!(
        [&found["cwd"], &found["folder"]],
        [&json!(folder), &json!(folder)]
    );
}

#[test]
fn set_e_counts_for_codex_but_not_for_claude() {
    let script = "set -e; cargo test; date";
    let home = Home::new();
    home.show(ID);
    home.claude(ID, &bash(0, "run", script));
    assert_eq!(home.work("claude")["tests"][0]["masked"], true);
    let path = home.codex(ID, json!({}), &[shell(0, 1, ID, "run", script, json!(0))]);
    lsof(&home.path, &[path]);
    assert_eq!(home.work("codex")["tests"][0]["masked"], false);
}

// Whether the result of a Claude command is hidden, and its exit code.
fn revealed(records: &[Value]) -> Value {
    let home = Home::new();
    home.show(ID);
    home.claude(ID, records);
    let reply = home.same_as_first("claude", "printed exit codes");
    assert!(!home.holds("private-output"));
    let found = &reply["tests"][0];
    json!([found["masked"], found["exit"]])
}

#[test]
fn an_exit_code_that_the_script_prints_counts() {
    let script = json!({"command":"npm test | tail; echo \"exit=${pipestatus[1]}\"; date"});
    let run = |text: &str, extra: Value| {
        revealed(&[
            call(0, "run", "Bash", script.clone()),
            result(1, "run", text, extra),
        ])
    };
    let (hidden, done) = (json!([true, 0]), json!({"interrupted":false}));
    let output = |code: &str| format!("private-output\nexit={code}\nFri");
    assert_eq!(run(&output("0"), done.clone()), json!([false, 0]));
    assert_eq!(run(&output("101"), done.clone()), json!([false, 101]));
    assert_eq!(run("private-output", done.clone()), hidden);
    assert_eq!(run(&(output("0") + "\nexit=1"), done.clone()), hidden);
    // A part of the output can be missing.
    let long = output("0") + &"\nprivate-output".repeat(2000);
    assert_eq!(run(&long, done.clone()), hidden);
    let short = output("0") + "\n\n... [12 lines truncated] ...\n";
    assert_eq!(run(&short, done.clone()), hidden);
    let kept = format!("<persisted-output>\n{}", output("0"));
    assert_eq!(run(&kept, done), hidden);
    let kept = json!({"interrupted":false,"persistedOutputPath":"/tmp/x"});
    assert_eq!(run(&output("0"), kept), hidden);
    // It did not end, or it failed in another way.
    assert_eq!(run(&output("0"), json!({"interrupted":true}))[0], true);
    let failed = [
        call(0, "run", "Bash", script.clone()),
        refused(1, "run", &format!("Exit code 1\n{}", output("0"))),
    ];
    assert_eq!(revealed(&failed), json!([true, 1]));
    let background = [
        call(0, "run", "Bash", script.clone()),
        result(1, "run", &output("0"), json!({"backgroundTaskId":"b1"})),
        notice(2, "run", "b1", "Background command completed (exit code 0)"),
    ];
    assert_eq!(revealed(&background), hidden);
}

#[test]
fn an_exit_code_that_a_codex_script_prints_counts() {
    let run = |id: &str, output: &str| {
        let script = "npm run lint; echo \"exit=$?\"; date";
        let mut run = shell(0, 1, ID, id, script, json!(0));
        run["payload"]["item"]["aggregated_output"] = json!(output);
        run
    };
    let long = format!("exit=0\n{}", "private-output\n".repeat(5000));
    let records = [
        run("bad", "private-output\nexit=2\nFri"),
        run("good", "exit=0"),
        run("none", "private-output"),
        run("long", &long),
    ];
    let home = Home::new();
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.same_as_first("codex", "printed exit codes");
    let found = |id| json!([step(&reply, id)["masked"], step(&reply, id)["exit"]]);
    assert_eq!(found("bad"), json!([false, 2]));
    assert_eq!(found("good"), json!([false, 0]));
    assert_eq!(found("none"), json!([true, 0]));
    assert_eq!(found("long"), json!([true, 0]));
    assert!(!home.holds("private-output"));
}

#[test]
fn a_cut_list_of_tests_keeps_the_failures_that_nothing_cleared() {
    let long = "x".repeat(900);
    let text = |name: &str| format!("cargo test {name} {long}");
    let home = Home::new();
    fs::create_dir_all(home.path.join("copy")).unwrap();
    let mut records = Vec::new();
    let mut add = |id: &str, script: &str, folder: &str, exit: i32| {
        let second = i64::try_from(records.len()).unwrap();
        let mut run = shell(second, second, ID, id, script, json!(exit));
        run["payload"]["item"]["cwd"] = json!(home.file(folder));
        records.push(run);
    };
    add("cleared", &text("a"), "repo", 101);
    add("open", &text("b"), "repo", 101);
    add("elsewhere", &text("c"), "repo", 101);
    add("masked", &text("d"), "repo", 101);
    add("a", &text("a"), "repo", 0);
    add("c", &text("c"), "copy", 0);
    add("d", &format!("{} | tail", text("d")), "repo", 0);
    for i in 0..200 {
        add(&format!("pass-{i}"), &text(&i.to_string()), "repo", 0);
    }
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.work("codex");
    let tests = reply["tests"].as_array().unwrap();
    let ids: Vec<_> = tests.iter().map(|t| t["id"].as_str().unwrap()).collect();
    // In the order of time, with the last test of each folder.
    assert_eq!(ids[..4], ["open", "elsewhere", "masked", "c"]);
    assert_eq!(ids.last(), Some(&"pass-199"));
    assert!(cut(&reply, "tests") > 100);
}

#[test]
fn workbench_reads_the_review_of_the_exact_run_from_ack_or_stop() {
    let home = Home::new();
    let ready = "VERDICT: ready | Input kept";
    let failed = "P1 Input lost.\nVERDICT: not ready | Input lost";
    let calls = [
        (
            "first",
            "start --run $folder --name look --template claude-reviewer --cwd .",
            "",
        ),
        (
            "second",
            "start --run s --name look --template codex-reviewer --cwd . && herd.py start --run s --name api --template claude-reviewer --cwd .",
            "",
        ),
        ("ack", "ack --run r look", ready),
        ("stop", "stop --run s && herd.py clean --run s", failed),
        ("send", "send --run r look again", ""),
        ("retry", "ack --run r look", ""),
    ];
    let mut claude = Vec::new();
    let mut codex = Vec::new();
    for (at, (id, args, review)) in (0..).step_by(2).zip(calls) {
        let script = format!("herd.py {args}");
        let text = match id {
            "first" => json!({"run":"r","name":"look"}).to_string(),
            "stop" => format!(
                "{}\n{}",
                json!({"run":"s","reviews":{"api":review,"look":ready}}),
                json!({"run":"s","removed":true})
            ),
            "ack" => json!({"reviews":{"look":review}}).to_string(),
            _ => String::new(),
        };
        claude.push(call(at, id, "Bash", json!({"command":script})));
        claude.push(result(at + 1, id, &text, json!({"stdout":text})));
        let mut event = shell(at, at + 1, ID, id, &script, json!(0));
        event["payload"]["item"]["aggregated_output"] = json!(text);
        codex.push(event);
    }
    home.show(ID);
    home.claude(ID, &claude[..8]);
    let path = home.codex(ID, json!({}), &codex[..4]);
    lsof(&home.path, std::slice::from_ref(&path));
    for tool in ["claude", "codex"] {
        let reply = home.work(tool);
        assert_eq!(
            agent(&reply, "workbench:r:look")["runs"][0]["report"],
            ready
        );
        assert_eq!(
            agent(&reply, "workbench:s:look")["runs"][0]["report"],
            ready
        );
        let stopped = &agent(&reply, "workbench:s:api")["runs"][0];
        assert_eq!(stopped["state"], "done");
        assert_eq!(stopped["report"], failed);
        if tool == "claude" {
            append(
                &home.path.join(format!(
                    "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
                )),
                &lines(&claude[8..]),
            );
        } else {
            append(&path, &lines(&codex[4..]));
        }
        let reply = home.same_as_first(tool, "retry");
        let retry = &agent(&reply, "workbench:r:look")["runs"][1];
        assert_eq!(retry["state"], "done");
        assert!(retry["report"].is_null());
        assert!(!home.holds("Input kept"));
        assert!(!home.holds("Input lost"));
    }
}

#[test]
fn a_workbench_reviewer_is_an_agent_from_its_start_command() {
    let start = "~/x/herd.py start --run r --name look --template codex-reviewer --cwd .";
    let scripts = [
        (0, "start", start),
        (
            2,
            "handoff",
            "~/x/herd.py start --run r --name extra --template codex-reviewer --handoff",
        ),
        (4, "ack", "H=~/x/herd.py; \"$H\" ack --run r look"),
        (6, "send", "~/x/herd.py send --run r look 'fixed it'"),
        (8, "more", "~/x/herd.py send --run r look 'and this'"),
        (10, "stop", "~/x/herd.py stop --run r other look"),
    ];
    let run =
        |id, from, to, state| json!({"id":id,"start":time(from),"end":time(to),"state":state});
    let home = Home::new();
    home.show(ID);
    let claude: Vec<_> = scripts
        .iter()
        .flat_map(|(at, id, script)| bash(*at, id, script))
        .collect();
    home.claude(ID, &claude);
    let mut codex: Vec<_> = scripts
        .iter()
        .map(|(at, id, script)| shell(*at, at + 1, ID, id, script, json!(0)))
        .collect();
    let failed = start.replace("look", "refused");
    codex.push(shell(12, 13, ID, "bad", &failed, json!(1)));
    let path = home.codex(ID, json!({}), &codex);
    lsof(&home.path, &[path]);
    for tool in ["claude", "codex"] {
        assert_eq!(
            home.work(tool)["agents"],
            json!([{"id":"workbench:r:look","type":"codex-reviewer","name":"look","model":"",
                "parent":"","via":"workbench","recorded":false,
                "runs":[run("start:workbench:r:look", 0, 5, "done"), run("send:workbench:r:look", 6, 8, "stopped"), run("more:workbench:r:look",8,11,"done")]}]),
            "{tool}"
        );
    }
}

fn append(path: &Path, text: &str) {
    let mut file = fs::File::options().append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

#[test]
fn a_changed_transcript_gives_the_same_result_as_a_first_read() {
    for tool in ["claude", "codex"] {
        let home = Home::new();
        home.show(ID);
        let run = |second: i64, id: &str, script: &str| {
            if tool == "claude" {
                lines(&bash(second, id, script))
            } else {
                lines(&[shell(second, second + 1, ID, id, script, json!(0))])
            }
        };
        let header = if tool == "claude" {
            lines(&[said(0, "ask", json!("Fix it"))])
        } else {
            fs::read_to_string(home.codex(ID, json!({}), &[])).unwrap()
        };
        let path = if tool == "claude" {
            home.write(
                &format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl"),
                &header,
            )
        } else {
            home.codex(ID, json!({}), &[])
        };
        lsof(&home.path, std::slice::from_ref(&path));
        let check = |about: &str, expected: &[&str]| {
            let reply = home.same_as_first(tool, about);
            let ids: Vec<_> = ids(&reply).into_iter().filter(|id| *id != "ask").collect();
            assert_eq!(ids, expected, "{tool}: {about}");
        };
        check("start", &[]);
        append(&path, &run(1, "one", "cargo test"));
        check("append", &["one"]);
        let next = run(3, "two", "ls");
        let (half, rest) = next.split_at(next.len() - 9);
        append(&path, half);
        // Claude has the call in an earlier line than the result.
        let started: &[&str] = if tool == "claude" {
            &["one", "two"]
        } else {
            &["one"]
        };
        check("half a line", started);
        append(&path, rest);
        check("the other half", &["one", "two"]);
        append(&path, &run(5, "one", "cargo test"));
        check("a copy", &["one", "two"]);

        let text = header.clone() + &run(1, "six", "cargo test") + &next;
        fs::write(&path, &text).unwrap();
        check("rewrite", &["six", "two"]);
        fs::write(&path, text.replace("six", "ten")).unwrap();
        check("a rewrite of the same size", &["ten", "two"]);
        let long = text + &lines(&[json!({"padding": "x".repeat(80_000)})]);
        fs::write(&path, &long).unwrap();
        check("long transcript", &["six", "two"]);
        fs::write(&path, long.replace("six", "ten") + &run(5, "end", "ls")).unwrap();
        check(
            "rewrite before the last 64 KiB and append",
            &["ten", "two", "end"],
        );
        fs::write(&path, header.clone() + &run(1, "ten", "cargo test")).unwrap();
        check("truncation", &["ten"]);
        fs::write(&path, &header).unwrap();
        append(&path, &(run(1, "new", "ls") + &next + &run(5, "end", "ls")));
        check("truncation and growth", &["new", "two", "end"]);
        let other = home.write(
            "other",
            &(fs::read_to_string(&path).unwrap() + &run(7, "x", "ls")),
        );
        fs::rename(other, &path).unwrap();
        check("another file", &["new", "two", "end", "x"]);
    }
}

// A session with more work than a reply can hold. The reviewer, the failed test
// of `/first` and the file `f-0` are the oldest facts.
fn large_session(home: &Home, tool: &str) {
    let long = "x".repeat(900);
    let script = format!("cargo test {long}");
    let mut records = vec![shell(0, 1, ID, "first", &script, json!(101))];
    records[0]["payload"]["item"]["cwd"] = json!("/first");
    let mut calls = vec![
        call(0, "first", "Bash", json!({"command":script})),
        refused(1, "first", "Exit code 101"),
        call(
            1,
            "agent-0",
            "Agent",
            json!({"subagent_type":"reviewer","description":long}),
        ),
        result(2, "agent-0", "", json!({"agentId":"reviewer-0"})),
    ];
    calls[0]["cwd"] = json!("/first");
    for i in 1..=1000 {
        // Short and long names, so that a later one can fit where another did not.
        let folder = if i % 7 == 0 { "short" } else { &long };
        let (test, file) = (
            format!("test-{i}"),
            home.file(&format!("repo/{folder}/f-{i}")),
        );
        let text = format!("cargo test {i} {long}");
        records.push(shell(i, i, ID, &test, &text, json!(0)));
        let change = json!({"type":"FileChange","id":format!("edit-{i}"),"status":"completed",
            "changes":{file.clone():{"type":"add","content":"1\n"}}});
        records.push(item(i, i, ID, change));
        calls.extend(bash(i, &test, &text));
        let edit = json!({"file_path":file,"content":"1\n"});
        calls.push(call(i, &format!("edit-{i}"), "Write", edit));
        calls.push(result(i, &format!("edit-{i}"), "", json!({})));
        let (agent, clerk) = (
            format!("agent-{i}"),
            json!({"subagent_type":"clerk","description":long}),
        );
        calls.push(call(i, &agent, "Agent", clerk));
        calls.push(result(
            i,
            &agent,
            "",
            json!({"agentId":format!("clerk-{i}")}),
        ));
    }
    if tool == "claude" {
        home.show(ID);
        home.claude(ID, &calls);
    } else {
        lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    }
}

#[test]
fn a_cut_reply_keeps_the_facts_and_a_request_gives_the_rest() {
    for tool in ["claude", "codex"] {
        let home = Home::new();
        large_session(&home, tool);
        // `run` checks the size of each reply.
        let reply = home.work(tool);
        let count = |reply: &Value, key: &str| reply[key].as_array().unwrap().len();
        for (key, total) in [("steps", 2001), ("files", 1000), ("tests", 1001)] {
            let cut = cut(&reply, key);
            assert!(cut > 0, "{key}");
            assert_eq!(count(&reply, key) + cut, total, "{key}");
        }
        let checkouts = reply["checkouts"].as_array().unwrap();
        let sums = checkouts
            .iter()
            .map(|c| [&c["files"], &c["added"], &c["last"]]);
        assert_eq!(
            json!(sums.collect::<Vec<_>>()),
            json!([[1000, 1000, time(1000)]])
        );
        let tests = reply["tests"].as_array().unwrap();
        assert_eq!(
            (&tests[0]["id"], &tests[0]["exit"]),
            (&json!("first"), &json!(101))
        );
        assert_eq!(tests.last().unwrap()["id"], "test-1000");
        if tool == "claude" {
            assert!(reply["cut"]["agents"].as_u64().unwrap() > 0);
            assert_eq!(agent(&reply, "reviewer-0")["runs"][0]["end"], time(2));
            assert_eq!(
                reply["agents"].as_array().unwrap().last().unwrap()["id"],
                "clerk-1000"
            );
        }

        let mut seen: Vec<String> = Vec::new();
        let mut page = reply.clone();
        loop {
            seen.splice(0..0, ids(&page).into_iter().map(str::to_owned));
            if page["cut"]["steps"] == 0 {
                break;
            }
            page = home.ask(tool, &json!({"before":ids(&page)[0]}));
        }
        let mut expected = vec!["first".to_owned()];
        expected.extend((1..=1000).flat_map(|i| [format!("test-{i}"), format!("edit-{i}")]));
        assert_eq!(seen, expected);

        let mut files = 0;
        let mut page = reply;
        loop {
            files += count(&page, "files");
            if page["cut"]["files"] == 0 {
                break;
            }
            let last = page["files"].as_array().unwrap().last().unwrap()["path"].clone();
            page = home.ask(tool, &json!({"files":last}));
        }
        assert_eq!(files, 1000);
        for extra in [
            json!({"before":"no"}),
            json!({"output":"no"}),
            json!({"files":"no"}),
        ] {
            let missing = json!({"status":"unknown","reason":"missing"});
            assert_eq!(home.ask(tool, &extra), missing);
        }
    }
}

#[test]
fn an_older_page_names_the_agents_of_its_steps() {
    let home = Home::new();
    claude_session(&home);
    let page = home.ask("claude", &json!({"before":"again"}));
    assert_eq!(ids(&page), ["ask", "edit", "test", "view", "read"]);
    assert_eq!(agent(&page, AGENT)["type"], "reviewer");
    let page = home.ask("claude", &json!({"before":"read"}));
    assert_eq!(page["agents"], json!([]));
}

#[test]
fn one_step_with_very_many_files_or_runs_fits() {
    let home = Home::new();
    let changes: serde_json::Map<_, _> = (0..5000)
        .map(|i| {
            (
                home.file(&format!("repo/{i}")),
                json!({"type":"add","content":"1\n"}),
            )
        })
        .collect();
    let edit = json!({"type":"FileChange","id":"edit","status":"completed","changes":changes});
    let mut records = vec![item(0, 0, ID, edit)];
    for i in 1..1000 {
        records.push(activity(i, ID, AGENT, "started"));
        records.push(activity(i, ID, AGENT, "completed"));
    }
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.work("codex");
    let edit = step(&reply, "edit");
    let shown = edit["files"].as_array().unwrap().len();
    assert_eq!(json!(5000 - shown), edit["more"]);
    let agent = agent(&reply, AGENT);
    let runs = agent["runs"].as_array().unwrap();
    assert_eq!(json!(999 - runs.len()), agent["more"]);
    assert_eq!(runs.last().unwrap()["end"], time(999));
    assert_eq!(reply["checkouts"][0]["files"], 5000);
}

#[test]
fn the_output_of_a_step_comes_only_for_its_id() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        assert!(!home.work(tool).to_string().contains("hidden-text"));
        let output = |id: &str| {
            let reply = home.ask(tool, &json!({"output":id}));
            assert_eq!(reply["status"], "ok");
            assert_eq!(reply["step"], *step(&home.work(tool), id));
            assert!(!reply.to_string().contains("AAAA"));
            reply["output"].clone()
        };
        let test = if tool == "claude" {
            "Exit code 101\nhidden-text"
        } else {
            "hidden-text"
        };
        assert_eq!(output("test"), json!({"text":test}));
        assert!(
            output("edit")["text"]
                .as_str()
                .unwrap()
                .ends_with(" same\n-old\n+new\n+more\n")
        );
        assert_eq!(output("ask"), Value::Null);
        // The image itself stays in the transcript.
        assert!(matches!(output("view")["text"].as_str(), None | Some("")));
    }
}

#[test]
fn a_long_output_gives_its_end() {
    let home = Home::new();
    let mut run = shell(0, 1, ID, "long", "ls", json!(0));
    run["payload"]["item"]["aggregated_output"] = json!("\"\u{1b}\u{e9}\n".repeat(200_000) + "end");
    lsof(&home.path, &[home.codex(ID, json!({}), &[run])]);
    let output = &home.ask("codex", &json!({"output":"long"}))["output"];
    assert_eq!(output["cut"], true);
    let text = output["text"].as_str().unwrap();
    assert!(text.ends_with("\u{e9}\nend") && text.len() > 100_000);
}

#[test]
fn a_command_gives_its_newest_finished_run() {
    let long = "x".repeat(2000);
    let (one, two) = (format!("echo {long}1"), format!("echo {long}2"));
    let home = Home::new();
    home.show(ID);
    home.claude(
        ID,
        &[
            bash(0, "old", "cargo test"),
            [
                call(2, "new", "Bash", json!({"command":"cargo test"})),
                refused(3, "new", "Exit code 101\nhidden-text"),
            ],
            [
                call(4, "denied", "Bash", json!({"command":"cargo test"})),
                refused(5, "denied", "Permission was denied"),
            ],
            bash(6, "masked", "cargo test | tail"),
            bash(8, "one", &one),
            bash(10, "two", &two),
        ]
        .concat(),
    );
    append(
        &home.path.join(format!(
            "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
        )),
        &lines(&[call(12, "running", "Bash", json!({"command":"cargo test"}))]),
    );
    let whole = home.work("claude");
    let find = |text: &str| home.ask("claude", &json!({"command":text}));
    let reply = find("cargo test\n");
    assert_eq!(
        reply,
        json!({"status":"ok","session":whole["session"],"here":false,"step":{"agent":"","id":"new",
            "kind":"command","at":time(2),"end":time(3),"state":"done","text":"cargo test",
            "cwd":"/repo","folder":"/repo","exit":101,"test":true,"masked":false}})
    );
    assert_eq!(find("cargo test | tail")["step"]["masked"], true);
    // Both start with the same text, and a step has only that part.
    assert_eq!(find(&one)["step"]["id"], "one");
    assert_eq!(find(&two)["step"]["id"], "two");
    assert_eq!(find("cargo")["step"], Value::Null);
    assert_eq!(find("cargo")["status"], "ok");
}

#[test]
fn a_command_gives_its_newest_run_in_one_checkout() {
    let home = Home::new();
    home.show(ID);
    for folder in ["repo/app", "repo/inner/.git", "copy/.git"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    let runs = [
        ("app", "repo/app", "cargo test"),
        ("copy", "copy", "cargo test"),
        ("inner", "repo/inner", "cargo test"),
        ("only", "copy", "npm test"),
        ("lost", "repo", "cd \"$X\" && npm run lint"),
    ];
    let records = runs.iter().zip(0..).flat_map(|((id, folder, script), i)| {
        let mut run = bash(i, id, script);
        run[0]["cwd"] = json!(home.file(folder));
        run
    });
    home.claude(ID, &records.collect::<Vec<_>>());
    let find = |script: &str, folder: &str| {
        let request = json!({"command":script,"folder":home.file(folder)});
        let reply = home.ask("claude", &request);
        json!([reply["step"]["id"], reply["here"], reply["step"]["folder"]])
    };
    let app = json!(home.file("repo/app"));
    assert_eq!(find("cargo test", "repo"), json!(["app", true, app]));
    assert_eq!(find("cargo test", "repo/app"), json!(["app", true, app]));
    let copy = json!(home.file("copy"));
    assert_eq!(find("cargo test", "copy"), json!(["copy", true, copy]));
    assert_eq!(find("npm test", "repo"), json!(["only", false, copy]));
    let lost = "cd \"$X\" && npm run lint";
    assert_eq!(find(lost, "repo"), json!(["lost", false, null]));
    assert_eq!(find("ls", "repo"), json!([null, false, null]));
    // Outside Git only the folder itself counts.
    assert_eq!(find("npm test", ""), json!(["only", false, copy]));
}

#[test]
fn a_request_can_come_on_stdin() {
    let home = Home::new();
    claude_session(&home);
    let extra = json!({"command":"cargo test"});
    let request = home.query("claude", &extra).to_string();
    let reply: Value = serde_json::from_slice(&home.run(&[], request.as_bytes())).unwrap();
    assert_eq!(reply, home.ask("claude", &extra));
    assert_eq!(reply["step"]["exit"], 101);
    let large = format!(
        "{{\"op\":\"work\",\"secret\":\"{}\"}}",
        "s".repeat(1024 * 1024)
    );
    for input in ["", "{\"secret\":", "[\"secret\"]", &large] {
        let reply: Value = serde_json::from_slice(&home.run(&[], input.as_bytes())).unwrap();
        assert_eq!(reply.as_object().unwrap().len(), 1);
        let error = reply["error"].as_str().unwrap();
        assert!(!error.contains("secret") && !error.contains("sss"));
    }
}

#[test]
fn the_saved_state_is_private_and_goes_with_its_transcript() {
    let home = Home::new();
    claude_session(&home);
    let old = bash(60, "gone", "echo a-deleted-command");
    home.claude(OTHER, &old);
    let folder = home.path.join("cache/workbench-search");
    let holds = |text: &str| home.holds(text);
    home.show(OTHER);
    home.work("claude");
    assert!(holds("a-deleted-command") && holds(OTHER));
    fs::remove_file(home.path.join(format!(
        "accounts/claude-default/.claude/projects/p/{OTHER}.jsonl"
    )))
    .unwrap();
    home.show(ID);
    home.work("claude");
    assert!(!holds("a-deleted-command") && !holds(OTHER));
    // Its image and the output of its test are not there.
    assert!(holds("cargo test") && !holds("AAAA") && !holds("hidden-text"));
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&folder), 0o700);
    for entry in folder.read_dir().unwrap() {
        assert_eq!(mode(&entry.unwrap().path()), 0o600);
    }

    // Without a private folder it reads from the start and saves nothing.
    let saved = home.work("claude");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    fs::remove_file(folder.join("work.sqlite3")).unwrap();
    assert_eq!(home.work("claude"), saved);
    assert_eq!(folder.read_dir().unwrap().count(), 0);
}

#[test]
fn the_saved_state_of_an_old_transcript_goes_when_it_is_not_shown() {
    let home = Home::new();
    let write = |id: &str, text: &str, days: u64| {
        // Large enough that a drop makes the file smaller.
        let runs = (0..500).flat_map(|i| bash(i, &format!("{text}-{i}"), &format!("echo {text}")));
        home.claude(id, &runs.collect::<Vec<_>>());
        let file = fs::File::options()
            .append(true)
            .open(home.path.join(format!(
                "accounts/claude-default/.claude/projects/p/{id}.jsonl"
            )))
            .unwrap();
        let age = Duration::from_secs(days * 24 * 60 * 60);
        file.set_modified(SystemTime::now() - age).unwrap();
    };
    let show = |id: &str| {
        home.show(id);
        home.work("claude")
    };
    let size = || {
        let path = home.path.join("cache/workbench-search/work.sqlite3");
        fs::metadata(path).unwrap().len()
    };
    write(ID, "recent-text", 13);
    write(OTHER, "old-text", 15);
    show(ID);
    let old = show(OTHER);
    assert!(home.holds("recent-text") && home.holds("old-text"));
    let full = size();
    // A read that saves nothing drops nothing.
    show(ID);
    assert!(home.holds("old-text"));

    home.claude(AGENT, &bash(0, "small", "ls"));
    show(AGENT);
    assert!(home.holds("recent-text") && !home.holds("old-text"));
    println!("{full} bytes with the old session, {} without it", size());
    assert!(size() < full * 3 / 4);

    home.show(OTHER);
    assert_eq!(home.same_as_first("claude", "after a drop"), old);
    assert!(home.holds("old-text"));
}

// Repeat the records of `record` to a transcript of `size` bytes.
fn fill(path: &Path, size: u64, record: impl Fn(i64) -> String) {
    let mut out = std::io::BufWriter::new(fs::File::options().append(true).open(path).unwrap());
    let mut written = 0;
    let mut i = 0;
    while written < size {
        let text = record(i);
        out.write_all(text.as_bytes()).unwrap();
        written += u64::try_from(text.len()).unwrap();
        i += 1;
    }
    out.flush().unwrap();
}

#[test]
#[ignore = "a benchmark, which needs --release"]
fn a_large_transcript_meets_the_budgets() {
    const MB: u64 = 1_000_000;
    let long = "x".repeat(700);
    for (tool, size, first) in [
        ("claude", 118 * MB, Some(Duration::from_secs(1))),
        ("codex", 322 * MB, None),
    ] {
        let home = Home::new();
        // As in the largest real sessions: some hundred steps in Claude with
        // copies of requests between them, and 16,000 steps in Codex. One
        // command of 20 is a test.
        let output = "o".repeat(if tool == "claude" { 40_000 } else { 9_000 });
        let record = |i: i64| {
            let program = if i % 20 == 0 { "cargo test" } else { "rg" };
            let (id, script) = (format!("step-{i}"), format!("{program} {i} {long}"));
            if tool == "claude" {
                let mut pair = bash(i / 10, &id, &script);
                pair[1]["message"]["content"][0]["content"] = json!(output);
                let blob = json!({"type":"api-request-blob","message":output.repeat(3)});
                lines(&pair) + &lines(&[blob])
            } else {
                let mut run = shell(i / 10, i / 10, ID, &id, &script, json!(0));
                run["payload"]["item"]["aggregated_output"] = json!(output);
                let copy = json!({"timestamp":stamp(i / 10),"type":"response_item",
                    "payload":{"type":"function_call_output","output":output}});
                lines(&[run, copy])
            }
        };
        let path = if tool == "claude" {
            home.show(ID);
            home.write(
                &format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl"),
                "",
            )
        } else {
            home.codex(ID, json!({}), &[])
        };
        fill(&path, size, record);
        lsof(&home.path, std::slice::from_ref(&path));
        let read = || {
            let start = Instant::now();
            let reply = home.work(tool);
            (start.elapsed(), reply)
        };
        let (cold, reply) = read();
        let steps = reply["steps"].as_array().unwrap().len() + cut(&reply, "steps");
        let steps = i64::try_from(steps).unwrap();
        let mut updates = Vec::new();
        for i in (steps..).take(9) {
            append(&path, &record(i));
            let (time, reply) = read();
            step(&reply, &format!("step-{i}"));
            updates.push(time);
        }
        updates.sort();
        println!("{tool}: {size} bytes, {steps} steps, first {cold:?}, updates {updates:?}");
        assert!(first.is_none_or(|most| cold <= most), "{tool}: {cold:?}");
        // The median, because other work on the computer can slow one read.
        assert!(
            updates[4] <= Duration::from_millis(50),
            "{tool}: {updates:?}"
        );
    }
}
