//! The records written by Claude Code and Codex.

use super::{AGENT, Home, ID, time};
use crate::lsof::lsof;
use serde_json::{Value, json};

pub(crate) fn stamp(second: i64) -> String {
    format!(
        "2026-01-02T03:{:02}:{:02}.000Z",
        4 + second / 60,
        second % 60
    )
}

pub(crate) fn said(second: i64, id: &str, content: Value) -> Value {
    json!({"parentUuid":null,"type":"user","uuid":id,"timestamp":stamp(second),
        "message":{"role":"user","content":content}})
}

pub(crate) fn call(second: i64, id: &str, name: &str, input: Value) -> Value {
    json!({"parentUuid":null,"type":"assistant","timestamp":stamp(second),"cwd":"/repo","message":{
        "role":"assistant","model":"model-a","content":[
            {"type":"tool_use","id":id,"name":name,"input":input}]}})
}

pub(crate) fn result(second: i64, id: &str, text: &str, extra: Value) -> Value {
    json!({"parentUuid":null,"type":"user","timestamp":stamp(second),"toolUseResult":extra,
        "message":{"role":"user","content":[
            {"type":"tool_result","tool_use_id":id,"content":text}]}})
}

pub(crate) fn refused(second: i64, id: &str, text: &str) -> Value {
    json!({"parentUuid":null,"type":"user","timestamp":stamp(second),"toolUseResult":text,
        "message":{"role":"user","content":[
            {"type":"tool_result","tool_use_id":id,"content":text,"is_error":true}]}})
}

pub(crate) fn bash(second: i64, id: &str, script: &str) -> [Value; 2] {
    [
        call(second, id, "Bash", json!({"command":script})),
        result(second + 1, id, "", json!({"stdout":"","interrupted":false})),
    ]
}

pub(crate) fn notice(second: i64, id: &str, task: &str, summary: &str) -> Value {
    let text = format!(
        "<task-notification>\n<task-id>{task}</task-id>\n<tool-use-id>{id}</tool-use-id>\n\
         <status>completed</status>\n<summary>{summary}</summary>\n</task-notification>"
    );
    json!({"type":"queue-operation","operation":"enqueue","timestamp":stamp(second),"content":text})
}

pub(crate) fn event(second: i64, payload: Value) -> Value {
    json!({"timestamp":stamp(second),"type":"event_msg","payload":payload})
}

pub(crate) fn item(start: i64, end: i64, thread: &str, item: Value) -> Value {
    event(
        end,
        json!({"type":"item_completed","thread_id":thread,"item":item,
        "started_at_ms":time(start),"completed_at_ms":time(end)}),
    )
}

pub(crate) fn shell(
    start: i64,
    end: i64,
    thread: &str,
    id: &str,
    script: &str,
    exit: Value,
) -> Value {
    item(
        start,
        end,
        thread,
        json!({"type":"CommandExecution","id":id,"command":["/bin/zsh","-lc",script],"cwd":"/repo",
            "status":if exit.is_null() {"in_progress"} else if exit == 0 {"completed"} else {"failed"},
            "exit_code":exit,"aggregated_output":"hidden-text"}),
    )
}

pub(crate) fn activity(second: i64, thread: &str, agent: &str, kind: &str) -> Value {
    let id = format!("{kind}-{second}");
    item(
        second,
        second,
        thread,
        json!({"type":"SubAgentActivity","id":id,"kind":kind,"agent_thread_id":agent,
            "model":"model-b"}),
    )
}

pub(crate) fn turn(second: i64, id: &str, kind: &str) -> Value {
    event(second, json!({"type":kind,"turn_id":id}))
}

// The same small session in the format of each tool: a prompt, an edit, a
// failed test, an image, and a reviewer that runs a command and then goes on.
pub(crate) fn claude_session(home: &Home) {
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

pub(crate) fn codex_session(home: &Home) {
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
