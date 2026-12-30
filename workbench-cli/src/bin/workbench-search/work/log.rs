//! Reads the records of one transcript in order, and keeps the steps and agents that they show.

use super::shell::{self, Errexit, HerdCall, Place, Proof};
use super::store::Steps;
use super::{output, record};
use crate::field;
use crate::history::Part;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::BufRead;
use std::path::PathBuf;

// Enough to know a command or a prompt again.
pub const TEXT: usize = 1000;

#[derive(Clone, Copy, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    #[default]
    Running,
    Done,
    // Refused, killed or interrupted, so it has no result.
    Stopped,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Text {
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
}

impl Text {
    pub fn new(text: &str) -> Self {
        let text = text.trim();
        let end = text.char_indices().nth(TEXT).map(|(i, _)| i);
        Self {
            text: text[..end.unwrap_or(text.len())].to_owned(),
            cut: end.is_some(),
        }
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Change {
    pub path: String,
    pub change: String,
    pub added: usize,
    pub removed: usize,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase", tag = "kind")]
pub enum Work {
    Prompt {
        #[serde(flatten)]
        text: Text,
        images: usize,
    },
    Edit {
        files: Vec<Change>,
        // The number of files that a reply has no space for.
        #[serde(default, skip_serializing_if = "is_zero")]
        more: usize,
    },
    Command {
        #[serde(flatten)]
        text: Text,
        cwd: String,
        exit: Option<i64>,
        test: bool,
        masked: bool,
        // The real path where the shell ran it. The store has `place`, and a
        // reply looks at the disk for the folder.
        folder: Option<PathBuf>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        place: Option<Place>,
    },
    Image {
        path: String,
    },
    Tool {
        name: String,
        #[serde(flatten)]
        text: Text,
        images: usize,
    },
}

#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde passes a reference"
)]
pub fn is_zero(n: &usize) -> bool {
    *n == 0
}

// `end` is null and the state is running until the record gives the end.
#[derive(Clone, Deserialize, Serialize)]
pub struct Step {
    pub id: String,
    pub at: i64,
    pub end: Option<i64>,
    pub state: State,
    // The hash of the whole text of a command.
    #[serde(skip)]
    pub script: Option<i64>,
    // Where the record with the output starts in the transcript.
    #[serde(skip)]
    pub record: Option<u64>,
    #[serde(flatten)]
    pub work: Work,
}

// The step can have only the first part of a long command, so compare this.
pub fn script(text: &str) -> i64 {
    let mut hash = DefaultHasher::new();
    text.trim().hash(&mut hash);
    hash.finish().cast_signed()
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Run {
    pub id: String,
    pub start: i64,
    pub end: Option<i64>,
    pub state: State,
    // Added only to the reply. The store never holds the report.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
}

impl Run {
    fn close(&mut self, end: i64, state: State) {
        if self.state == State::Running {
            self.end = Some(end);
            self.state = state;
        }
    }
}

#[derive(Clone, Copy, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    #[default]
    Native,
    Workbench,
}

// A start or a continuation of an agent. The agent is unknown until a Claude
// record names it.
#[derive(Clone, Deserialize, Serialize)]
pub struct Launch {
    pub agent: String,
    pub via: Via,
    pub kind: String,
    pub name: String,
    pub model: String,
    pub run: Run,
}

// The end of background work. It can be in the log of another agent.
#[derive(Clone, Deserialize, Serialize)]
pub struct Notice {
    agent: String,
    at: i64,
    state: State,
    exit: Option<i64>,
}

// What one transcript file says, as a fold over its lines. It depends on no
// other file and on no other state, so a saved Log can continue with the lines
// that come later and gives the same result as a read from the start.
#[derive(Default, Deserialize, Serialize)]
pub struct Log<'a> {
    pub history: Part,
    pub parent: String,
    pub kind: String,
    pub name: String,
    pub cwd: String,
    pub model: String,
    pub start: Option<i64>,
    pub end: Option<i64>,
    // The last turn ended on its own.
    pub complete: bool,
    #[serde(skip)]
    pub steps: Steps<'a>,
    pub launches: Vec<Launch>,
    // Time and transcript position of the final answer, or the commands that
    // returned reports from Workbench. Read the text only for a reviewer.
    pub answer: Option<(i64, u64)>,
    pub reviews: HashMap<String, (u64, String)>,
    // Only Codex records its turns.
    pub turns: Vec<Run>,
    // The time and the number of images of each turn in `history`.
    marks: Vec<(i64, usize)>,
    pub notices: HashMap<String, Notice>,
    // The herd.py calls of each command that did not end yet.
    helpers: HashMap<String, Vec<HerdCall>>,
    // The exit codes that each running command prints itself.
    proofs: HashMap<String, Proof>,
    // The step of each background command by the id of its task.
    tasks: HashMap<String, String>,
    // Where the current record starts.
    #[serde(skip)]
    record: u64,
    #[serde(skip)]
    line: Vec<u8>,
    // The home folder, for `~` in a command.
    #[serde(skip)]
    pub home: String,
}

impl Log<'_> {
    pub fn new() -> Self {
        Self {
            history: Part::fresh(),
            ..Self::default()
        }
    }

    // Continue at `start` and return the end of the last complete line. A line
    // without its end waits for the next read.
    pub fn read(&mut self, tool: &str, mut reader: impl BufRead, start: u64) -> Result<u64> {
        let mut line = Vec::new();
        self.record = start;
        while reader.read_until(b'\n', &mut line)? > 0 && line.ends_with(b"\n") {
            if let Some(record) = record::parse(tool, &line) {
                self.line = line;
                self.add(tool, &record)?;
                line = std::mem::take(&mut self.line);
            }
            self.record += u64::try_from(line.len())?;
            line.clear();
        }
        Ok(self.record)
    }

    fn add(&mut self, tool: &str, record: &Value) -> Result<()> {
        let at = record::time(record).or(self.end).unwrap_or_default();
        if at > 0 {
            self.start.get_or_insert(at);
            self.end = self.end.max(Some(at));
        }
        if tool == "claude" {
            self.claude(record, at)?;
            self.history.claude(record);
        } else {
            self.codex(record, at)?;
            self.history.codex(record);
        }
        let payload = &record["payload"];
        let images = [
            &record["message"]["content"],
            &record["attachment"]["prompt"],
            &payload["item"]["content"],
            &payload["content"],
        ]
        .into_iter()
        .map(images)
        .sum();
        let turns = &mut self.history.turns;
        self.marks.truncate(turns.len());
        self.marks.resize(turns.len(), (at, images));
        // Only the place of a reply matters for the prompts beside it, and a
        // reply of this helper shows only the start of a prompt.
        match turns.last_mut() {
            Some(turn) if turn.role == "user" => turn.shorten(TEXT),
            Some(turn) => turn.text.clear(),
            None => {}
        }
        Ok(())
    }

    pub fn prompts(&self) -> impl Iterator<Item = Step> {
        let user = self
            .history
            .numbered()
            .filter(|(_, turn)| turn.role == "user");
        user.filter_map(|(i, turn)| {
            let (at, images) = *self.marks.get(i)?;
            Some(Step {
                id: if turn.id.is_empty() {
                    format!("prompt-{i}")
                } else {
                    turn.id.clone()
                },
                at,
                end: Some(at),
                state: State::Done,
                script: None,
                record: None,
                work: Work::Prompt {
                    text: Text {
                        cut: turn.shortened(),
                        ..Text::new(&turn.text)
                    },
                    images,
                },
            })
        })
    }

    // A later record of the same step replaces it, but keeps its start.
    fn put(&mut self, mut step: Step) -> Result<()> {
        if let Some(old) = self.steps.get(&step.id)? {
            step.at = old.at;
            *old = step;
        } else {
            self.steps.push(step);
        }
        Ok(())
    }

    fn command(&mut self, id: &str, script: &str, cwd: &str, errexit: Errexit) -> Work {
        let reading = shell::read(script, cwd, &self.home, errexit);
        if !reading.herd_calls.is_empty() {
            self.helpers.insert(id.to_owned(), reading.herd_calls);
        }
        if let Some(proof) = reading.proof {
            self.proofs.insert(id.to_owned(), proof);
        }
        Work::Command {
            text: Text::new(script),
            cwd: cwd.to_owned(),
            exit: None,
            test: reading.test,
            masked: reading.masked,
            folder: None,
            place: reading.place,
        }
    }

    fn claude(&mut self, record: &Value, at: i64) -> Result<()> {
        if self.cwd.is_empty() {
            self.cwd = field(record, "cwd").to_owned();
        }
        let message = &record["message"];
        match field(record, "type") {
            "assistant" => {
                self.complete =
                    matches!(field(message, "stop_reason"), "end_turn" | "stop_sequence");
                if self.complete {
                    self.answer = Some((at, self.record));
                }
                let model = field(message, "model");
                if !matches!(model, "" | "<synthetic>") {
                    self.model = model.to_owned();
                }
                for block in list(&message["content"]) {
                    if block["type"] == "tool_use" {
                        self.claude_call(block, field(record, "cwd"), at)?;
                    }
                }
            }
            "user" => {
                self.complete = false;
                for block in list(&message["content"]) {
                    if block["type"] == "tool_result" {
                        self.claude_result(block, &record["toolUseResult"], at)?;
                    }
                }
                self.claude_notice(field(message, "content"), at)?;
            }
            "attachment" => self.claude_notice(field(&record["attachment"], "prompt"), at)?,
            "queue-operation" if record["operation"] == "enqueue" => {
                self.claude_notice(field(record, "content"), at)?;
            }
            _ => {}
        }
        Ok(())
    }

    fn claude_call(&mut self, call: &Value, cwd: &str, at: i64) -> Result<()> {
        let id = field(call, "id");
        if id.is_empty() || self.steps.get(id)?.is_some() {
            return Ok(());
        }
        let input = &call["input"];
        let work = match field(call, "name") {
            "Agent" | "Task" => {
                if self.launches.iter().all(|l| l.run.id != id) {
                    self.launches.push(Launch {
                        agent: String::new(),
                        via: Via::Native,
                        kind: field(input, "subagent_type").to_owned(),
                        name: field(input, "description").to_owned(),
                        model: field(input, "model").to_owned(),
                        run: Run {
                            id: id.to_owned(),
                            start: at,
                            ..Run::default()
                        },
                    });
                }
                return Ok(());
            }
            // Claude Code runs `eval '<script>' && pwd`. There zsh goes on after
            // a failure with `set -e`, and an old bash does not.
            "Bash" => self.command(id, field(input, "command"), cwd, Errexit::Unsure),
            "Edit" => edit(
                field(input, "file_path"),
                "update",
                field(input, "new_string"),
                field(input, "old_string"),
            ),
            "Write" => edit(
                field(input, "file_path"),
                "add",
                field(input, "content"),
                "",
            ),
            "NotebookEdit" => edit(
                field(input, "notebook_path"),
                "update",
                field(input, "new_source"),
                "",
            ),
            name => tool(name, input),
        };
        self.put(Step {
            id: id.to_owned(),
            at,
            end: None,
            state: State::Running,
            script: (call["name"] == "Bash").then(|| script(field(input, "command"))),
            record: None,
            work,
        })
    }

    fn claude_result(&mut self, block: &Value, result: &Value, at: i64) -> Result<()> {
        let id = field(block, "tool_use_id");
        let failed = block["is_error"] == true;
        let text = match &block["content"] {
            Value::String(text) => text,
            content => list(content)
                .iter()
                .find_map(|part| part["text"].as_str())
                .unwrap_or_default(),
        };
        if let Some(launch) = self.launches.iter_mut().rev().find(|l| l.run.id == id) {
            field(result, "agentId").clone_into(&mut launch.agent);
            if failed {
                launch.run.close(at, State::Stopped);
            } else if result["status"] != "async_launched"
                && !text.starts_with("Async agent launched")
            {
                launch.run.close(at, State::Done);
            }
            return Ok(());
        }
        let Some(step) = self.steps.get(id)?.filter(|s| s.state == State::Running) else {
            return Ok(());
        };
        let start = step.at;
        let mut state = if failed { State::Stopped } else { State::Done };
        match &mut step.work {
            Work::Command { exit, masked, .. } => {
                let proof = self.proofs.remove(id);
                if let Some(task) = result["backgroundTaskId"].as_str() {
                    // The record has no output of it, only this answer.
                    self.tasks.insert(task.to_owned(), id.to_owned());
                    return Ok(());
                }
                if failed {
                    *exit = number_after(text, "Exit code ").filter(|_| text.starts_with("Exit"));
                } else if result["interrupted"] == true {
                    state = State::Stopped;
                } else {
                    // Claude does not call it an error if grep finds nothing or
                    // files differ. The exit code of both is 1.
                    *exit = Some(i64::from(result["returnCodeInterpretation"].is_string()));
                }
                if exit.is_some() {
                    state = State::Done;
                }
                reveal(exit, masked, proof, || {
                    output::whole("claude", &self.line, id)
                });
            }
            Work::Edit { files, .. } if failed => files.clear(),
            Work::Edit { files, .. } => {
                if let Some(file) = files.first_mut() {
                    count_patch(file, result);
                }
            }
            Work::Tool {
                name,
                text,
                images: shown,
            } => {
                *shown = images(&block["content"]);
                if name == "Read" && *shown > 0 {
                    step.work = Work::Image {
                        path: text.text.clone(),
                    };
                }
            }
            Work::Prompt { .. } | Work::Image { .. } => {}
        }
        step.record = Some(self.record);
        step.end = Some(at);
        step.state = state;
        if let Work::Tool { name, text, .. } = &step.work
            && name == "TaskStop"
            && !failed
        {
            let task = text.text.clone();
            self.stop(&task, at)?;
        }
        // A message to an agent that ended its turn starts it again.
        if let Some(agent) = result["resumedAgentId"].as_str() {
            self.launch(agent, Via::Native, id, start);
        }
        self.workbench("claude", id)
    }

    // The session stopped its own background work. No other record says so.
    fn stop(&mut self, task: &str, at: i64) -> Result<()> {
        for launch in self.launches.iter_mut().filter(|l| l.agent == task) {
            launch.run.close(at, State::Stopped);
        }
        if let Some(id) = self.tasks.remove(task)
            && let Some(step) = self.steps.get(&id)?
            && step.state == State::Running
        {
            step.end = Some(at);
            step.state = State::Stopped;
        }
        Ok(())
    }

    // Claude writes the end of a background command or agent as text, at first
    // in its queue and then in the conversation. The first one counts.
    fn claude_notice(&mut self, text: &str, at: i64) -> Result<()> {
        let Some(text) = text.trim_start().strip_prefix("<task-notification>") else {
            return Ok(());
        };
        let tag = |name: &str| {
            let (_, rest) = text.split_once(&format!("<{name}>"))?;
            Some(rest.split_once(&format!("</{name}>"))?.0.trim())
        };
        let summary = tag("summary").unwrap_or_default();
        let id = tag("tool-use-id").or_else(|| tag("task-id"));
        let (Some(id), Some(status)) = (id, tag("status")) else {
            return Ok(());
        };
        // The agent goes on after its own background work ends.
        if summary.ends_with("is waiting on its own background work") {
            return Ok(());
        }
        // The description of the command, in quotes, can have these words too.
        let end = summary.rsplit_once('"').map_or(summary, |(_, end)| end);
        let exit = number_after(end, "exit code ");
        let notice = Notice {
            // Never empty, because that is an agent whose id is not known yet.
            agent: tag("task-id").unwrap_or(id).to_owned(),
            at,
            state: if status == "completed" || exit.is_some() {
                State::Done
            } else {
                State::Stopped
            },
            exit,
        };
        // A message to an agent is a step too, so look for the agent first.
        let launches = &mut self.launches;
        let place = launches
            .iter()
            .rposition(|l| l.run.id == id)
            .or_else(|| launches.iter().rposition(|l| l.agent == notice.agent));
        if let Some(launch) = place.and_then(|i| launches.get_mut(i)) {
            notice.end_run(&mut launch.run);
        } else if let Some(step) = self.steps.get(id)? {
            notice.end_step(step);
            self.workbench("claude", id)?;
        } else {
            self.notices.entry(id.to_owned()).or_insert(notice);
        }
        Ok(())
    }

    fn codex(&mut self, record: &Value, at: i64) -> Result<()> {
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

    // Start or continue an agent. A message to an agent at work belongs to its
    // current run.
    fn launch(&mut self, agent: &str, via: Via, id: &str, at: i64) {
        let last = self.launches.iter().rev().find(|l| l.agent == agent);
        if last.is_some_and(|l| l.run.state == State::Running) {
            return;
        }
        let (kind, name, model) = last.map_or_else(Default::default, |l| {
            (l.kind.clone(), l.name.clone(), l.model.clone())
        });
        self.launches.push(Launch {
            agent: agent.to_owned(),
            via,
            kind,
            name,
            model,
            run: Run {
                id: id.to_owned(),
                start: at,
                ..Run::default()
            },
        });
    }

    // A Workbench agent has its own terminal and transcript. The commands of
    // herd.py that this session ran tell when it started and ended.
    fn workbench(&mut self, tool: &str, id: &str) -> Result<()> {
        if !self.helpers.contains_key(id) {
            return Ok(());
        }
        let step = self.steps.get(id)?;
        let Some((step, end)) = step.and_then(|step| Some((&*step, step.end?))) else {
            return Ok(());
        };
        let start = step.at;
        let record = step.record;
        let passed = matches!(step.work, Work::Command { exit: Some(0), .. });
        let calls = self.helpers.remove(id).filter(|_| passed);
        for call in calls.into_iter().flatten() {
            // A shell variable and its expanded path name the same run.
            let run = if call.run.contains('$') {
                output::whole(tool, &self.line, id)
                    .and_then(|text| output::run_name(&text))
                    .unwrap_or(call.run)
            } else {
                call.run
            };
            let prefix = format!("workbench:{run}:");
            let agent = format!("{prefix}{}", call.name);
            // One shell command can start or resume several reviewers.
            let launch_id = format!("{id}:{agent}");
            let previous = self.launches.iter_mut().rev().find(|l| l.agent == agent);
            match call.action.as_str() {
                "start" => {
                    self.launch(&agent, Via::Workbench, &launch_id, start);
                    if let Some(launch) = self.launches.last_mut().filter(|l| l.agent == agent) {
                        launch.kind = call.template;
                        launch.name = call.name;
                    }
                }
                "send" | "resume" => {
                    // Each successful message has a separate report file.
                    if let Some(previous) = previous {
                        previous.run.close(start, State::Stopped);
                        self.launch(&agent, Via::Workbench, &launch_id, start);
                    }
                }
                "ack" | "stop" => {
                    for launch in &mut self.launches {
                        if launch.run.state != State::Running || launch.via != Via::Workbench {
                            continue;
                        }
                        if launch.agent == agent
                            || (call.name.is_empty() && launch.agent.starts_with(&prefix))
                        {
                            let state =
                                if call.action == "ack" || launch.kind.ends_with("-reviewer") {
                                    State::Done
                                } else {
                                    State::Stopped
                                };
                            launch.run.close(end, state);
                            if let Some(position) = record {
                                self.reviews
                                    .insert(launch.run.id.clone(), (position, id.to_owned()));
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }
}

impl Notice {
    pub fn end_step(&self, step: &mut Step) {
        if step.state != State::Running {
            return;
        }
        step.end = Some(self.at);
        step.state = self.state;
        if let Work::Command { exit, .. } = &mut step.work {
            *exit = self.exit;
        }
    }

    pub fn end_run(&self, run: &mut Run) {
        run.close(self.at, self.state);
    }
}

pub fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn images(content: &Value) -> usize {
    list(content)
        .iter()
        .filter(|part| matches!(field(part, "type"), "image" | "input_image" | "local_image"))
        .count()
}

fn number_after(text: &str, label: &str) -> Option<i64> {
    let (_, rest) = text.split_once(label)?;
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    rest[..end].parse().ok()
}

// Take the exit code that a script printed, if the recorded one hides it.
fn reveal(
    exit: &mut Option<i64>,
    masked: &mut bool,
    proof: Option<Proof>,
    output: impl FnOnce() -> Option<String>,
) {
    if let Some(proof) = proof
        && *exit == Some(0)
        && let Some(code) = output().and_then(|output| proof.exit(&output))
    {
        *exit = Some(code);
        *masked = false;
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

// The lines of the input, for a result that has no patch.
fn edit(path: &str, change: &str, new: &str, old: &str) -> Work {
    Work::Edit {
        files: vec![Change {
            path: path.to_owned(),
            change: change.to_owned(),
            added: new.lines().count(),
            removed: old.lines().count(),
        }],
        more: 0,
    }
}

// Take the exact lines from the result of an edit in Claude. A new file has an
// empty patch, and its content is in the input.
fn count_patch(file: &mut Change, result: &Value) {
    let Some(patch) = result["structuredPatch"].as_array() else {
        return;
    };
    if result["type"] == "create" {
        return;
    }
    let count = |mark: char| {
        patch
            .iter()
            .flat_map(|hunk| list(&hunk["lines"]))
            .filter(|line| line.as_str().is_some_and(|line| line.starts_with(mark)))
            .count()
    };
    "update".clone_into(&mut file.change);
    file.added = count('+');
    file.removed = count('-');
}

// The one input that says best what a call was about.
fn tool(name: &str, input: &Value) -> Work {
    let about = [
        "file_path",
        "path",
        "pattern",
        "query",
        "url",
        "skill",
        "task_id",
        "summary",
        "description",
    ]
    .iter()
    .find_map(|key| input[key].as_str())
    .unwrap_or_default();
    Work::Tool {
        name: name.to_owned(),
        text: Text::new(about),
        images: 0,
    }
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
