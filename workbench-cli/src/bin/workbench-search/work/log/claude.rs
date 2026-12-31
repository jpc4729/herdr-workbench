use super::{
    Change, Launch, Log, Notice, Run, State, Step, Via, Work, images, list, reveal, script, tool,
};
use crate::field;
use crate::work::{output, shell::run::Errexit};
use anyhow::Result;
use serde_json::Value;

impl Log<'_> {
    pub(super) fn claude(&mut self, record: &Value, at: i64) -> Result<()> {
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
}

fn number_after(text: &str, label: &str) -> Option<i64> {
    let (_, rest) = text.split_once(label)?;
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    rest[..end].parse().ok()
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
