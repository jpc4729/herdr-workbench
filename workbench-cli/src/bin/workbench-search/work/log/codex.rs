use super::{Change, Log, Run, State, Step, Via, Work, images, list, reveal, script, tool};
use crate::field;
use crate::work::{output, shell::run::Errexit};
use anyhow::Result;
use serde_json::Value;
use std::borrow::Cow;

impl Log<'_> {
    pub(super) fn codex(&mut self, record: &Value, at: i64) -> Result<()> {
        let p = &record["payload"];
        match (field(record, "type"), field(p, "type")) {
            // A fork copies the header of its parent after its own.
            ("session_meta", _) if self.history.id.is_empty() => {
                let spawn = &p["source"]["subagent"]["thread_spawn"];
                let agent = |key: &str| p[key].as_str().unwrap_or_else(|| field(spawn, key));
                self.parent = agent("parent_thread_id").to_owned();
                self.kind = agent("agent_role").to_owned();
                self.name = agent("agent_path")
                    .rsplit('/')
                    .next()
                    .unwrap_or_default()
                    .to_owned();
                self.cwd = field(p, "cwd").to_owned();
            }
            ("turn_context", _) => self.model = field(p, "model").to_owned(),
            ("event_msg", "task_started") => {
                self.complete = false;
                self.turns.push(Run {
                    id: field(p, "turn_id").to_owned(),
                    start: at,
                    ..Run::default()
                });
            }
            ("event_msg", end @ ("task_complete" | "turn_aborted")) => {
                self.complete = end == "task_complete";
                if self.complete && p["last_agent_message"].is_string() {
                    self.answer = Some((at, self.record));
                }
                let state = if self.complete {
                    State::Done
                } else {
                    State::Stopped
                };
                if let Some(turn) = self.turns.last_mut() {
                    turn.close(at, state);
                }
            }
            ("event_msg", "item_completed") => self.codex_item(p, at)?,
            _ => {}
        }
        Ok(())
    }

    fn codex_item(&mut self, p: &Value, at: i64) -> Result<()> {
        let item = &p["item"];
        let id = field(item, "id");
        if id.is_empty() {
            return Ok(());
        }
        let mut hash = None;
        let start = p["started_at_ms"].as_i64().unwrap_or(at);
        let end = p["completed_at_ms"].as_i64().unwrap_or(at);
        let mut state = match field(item, "status") {
            "" | "completed" | "failed" => State::Done,
            "in_progress" => State::Running,
            _ => State::Stopped,
        };
        let work = match field(item, "type") {
            "CommandExecution" => {
                // The words are a shell, its options and the script.
                let text = list(&item["command"]).last().and_then(Value::as_str);
                let text = text.unwrap_or_default();
                hash = Some(script(text));
                let mut work = self.command(id, text, &local(field(item, "cwd")), Errexit::On);
                let proof = self.proofs.remove(id);
                if let Work::Command { exit, masked, .. } = &mut work
                    && state == State::Done
                {
                    *exit = item["exit_code"].as_i64();
                    if exit.is_none() {
                        state = State::Stopped;
                    }
                    reveal(exit, masked, proof, || {
                        output::whole("codex", &self.line, id)
                    });
                }
                work
            }
            "FileChange" => {
                if item["status"] == "failed" {
                    state = State::Stopped;
                }
                let changes = item["changes"].as_object().into_iter().flatten();
                Work::Edit {
                    files: changes
                        .filter(|_| state != State::Stopped)
                        .flat_map(|(path, v)| codex_change(path, v))
                        .collect(),
                    more: 0,
                }
            }
            "ImageView" => Work::Image {
                path: field(item, "path").to_owned(),
            },
            "McpToolCall" => {
                let name = format!("mcp__{}__{}", field(item, "server"), field(item, "tool"));
                let mut work = tool(&name, &item["arguments"]);
                if let Work::Tool { images: shown, .. } = &mut work {
                    *shown = images(&item["result"]["content"]);
                }
                work
            }
            "Extension" => tool(field(item, "kind"), item),
            "SubAgentActivity" => {
                self.codex_agent(item, start, end);
                return Ok(());
            }
            _ => return Ok(()),
        };
        self.put(Step {
            id: id.to_owned(),
            at: start,
            end: (state != State::Running).then_some(end),
            state,
            script: hash,
            record: Some(self.record),
            work,
        })?;
        self.workbench("codex", id)
    }

    fn codex_agent(&mut self, item: &Value, start: i64, end: i64) {
        let agent = field(item, "agent_thread_id");
        if item["kind"] == "completed" {
            if let Some(launch) = self.launches.iter_mut().rev().find(|l| l.agent == agent) {
                launch.run.close(end, State::Done);
            }
            return;
        }
        self.launch(agent, Via::Native, field(item, "id"), start);
        if let Some(launch) = self.launches.last_mut().filter(|l| l.agent == agent) {
            field(item, "model").clone_into(&mut launch.model);
        }
    }
}

// Codex gives the folder of a command as a URL, such as `file:///a%20b`.
fn local(folder: &str) -> Cow<'_, str> {
    let Some(path) = folder.strip_prefix("file://") else {
        return folder.into();
    };
    let mut parts = path.split('%');
    let mut bytes = parts.next().unwrap_or_default().as_bytes().to_vec();
    for part in parts {
        let code = part
            .get(..2)
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        bytes.extend(code.unwrap_or(b'%').to_ne_bytes());
        bytes.extend(
            part.as_bytes()
                .get(if code.is_some() { 2 } else { 0 }..)
                .unwrap_or_default(),
        );
    }
    String::from_utf8_lossy(&bytes).into_owned().into()
}

fn codex_change(path: &str, value: &Value) -> Vec<Change> {
    let lines = field(value, "content").lines().count();
    let mut change = Change {
        path: path.to_owned(),
        change: field(value, "type").to_owned(),
        ..Change::default()
    };
    match field(value, "type") {
        "add" => change.added = lines,
        "delete" => change.removed = lines,
        _ => {
            // A Codex patch has no file headers, only hunks.
            let diff = || field(value, "unified_diff").lines();
            change.added = diff().filter(|l| l.starts_with('+')).count();
            change.removed = diff().filter(|l| l.starts_with('-')).count();
        }
    }
    let Some(moved) = value["move_path"].as_str() else {
        return vec![change];
    };
    let old = Change {
        path: path.to_owned(),
        change: "delete".to_owned(),
        ..Change::default()
    };
    change.path = moved.to_owned();
    vec![old, change]
}
