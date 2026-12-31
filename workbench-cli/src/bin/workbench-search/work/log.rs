//! Reads the records of one transcript in order, and keeps the steps and agents that they show.

mod claude;
mod codex;

use super::shell::printed::Proof;
use super::shell::run::{Errexit, Place};
use super::shell::{self, HerdCall};
use super::store::Steps;
use super::{output, record};
use crate::field;
use crate::history::Part;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::BufRead;
use std::path::PathBuf;

// Enough to know a command or a prompt again.
const TEXT_CHARS: usize = 1000;

#[derive(Clone, Copy, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum State {
    #[default]
    Running,
    Done,
    // Refused, killed or interrupted, so it has no result.
    Stopped,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct Text {
    pub(super) text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(super) cut: bool,
}

impl Text {
    pub(super) fn new(text: &str) -> Self {
        let text = text.trim();
        let end = text.char_indices().nth(TEXT_CHARS).map(|(i, _)| i);
        Self {
            text: text[..end.unwrap_or(text.len())].to_owned(),
            cut: end.is_some(),
        }
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct Change {
    pub(super) path: String,
    pub(super) change: String,
    pub(super) added: usize,
    pub(super) removed: usize,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase", tag = "kind")]
pub(super) enum Work {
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
pub(super) fn is_zero(n: &usize) -> bool {
    *n == 0
}

// `end` is null and the state is running until the record gives the end.
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Step {
    pub(super) id: String,
    pub(super) at: i64,
    pub(super) end: Option<i64>,
    pub(super) state: State,
    // The hash of the whole text of a command.
    #[serde(skip)]
    pub(super) script: Option<i64>,
    // Where the record with the output starts in the transcript.
    #[serde(skip)]
    pub(super) record: Option<u64>,
    #[serde(flatten)]
    pub(super) work: Work,
}

// The step can have only the first part of a long command, so compare this.
pub(super) fn script(text: &str) -> i64 {
    let mut hash = DefaultHasher::new();
    text.trim().hash(&mut hash);
    hash.finish().cast_signed()
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(super) struct Run {
    pub(super) id: String,
    pub(super) start: i64,
    pub(super) end: Option<i64>,
    pub(super) state: State,
    // Added only to the reply. The store never holds the report.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(super) report: Option<String>,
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
pub(super) enum Via {
    #[default]
    Native,
    Workbench,
}

// A start or a continuation of an agent. The agent is unknown until a Claude
// record names it.
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Launch {
    pub(super) agent: String,
    pub(super) via: Via,
    pub(super) kind: String,
    pub(super) name: String,
    pub(super) model: String,
    pub(super) run: Run,
}

// The end of background work. It can be in the log of another agent.
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Notice {
    agent: String,
    at: i64,
    state: State,
    exit: Option<i64>,
}

// What one transcript file says, as a fold over its lines. It depends on no
// other file and on no other state, so a saved Log can continue with the lines
// that come later and gives the same result as a read from the start.
#[derive(Default, Deserialize, Serialize)]
pub(super) struct Log<'a> {
    pub(super) history: Part,
    pub(super) parent: String,
    pub(super) kind: String,
    pub(super) name: String,
    pub(super) cwd: String,
    pub(super) model: String,
    pub(super) start: Option<i64>,
    pub(super) end: Option<i64>,
    // The last turn ended on its own.
    pub(super) complete: bool,
    #[serde(skip)]
    pub(super) steps: Steps<'a>,
    pub(super) launches: Vec<Launch>,
    // Time and transcript position of the final answer, or the commands that
    // returned reports from Workbench. Read the text only for a reviewer.
    pub(super) answer: Option<(i64, u64)>,
    pub(super) reviews: HashMap<String, (u64, String)>,
    // Only Codex records its turns.
    pub(super) turns: Vec<Run>,
    // The time and the number of images of each turn in `history`.
    marks: Vec<(i64, usize)>,
    pub(super) notices: HashMap<String, Notice>,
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
    pub(super) home: String,
}

impl Log<'_> {
    pub(super) fn new() -> Self {
        Self {
            history: Part::fresh(),
            ..Self::default()
        }
    }

    // Continue at `start` and return the end of the last complete line. A line
    // without its end waits for the next read.
    pub(super) fn read(&mut self, tool: &str, mut reader: impl BufRead, start: u64) -> Result<u64> {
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
            Some(turn) if turn.role == "user" => turn.shorten(TEXT_CHARS),
            Some(turn) => turn.text.clear(),
            None => {}
        }
        Ok(())
    }

    pub(super) fn prompts(&self) -> impl Iterator<Item = Step> {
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
    pub(super) fn end_step(&self, step: &mut Step) {
        if step.state != State::Running {
            return;
        }
        step.end = Some(self.at);
        step.state = self.state;
        if let Work::Command { exit, .. } = &mut step.work {
            *exit = self.exit;
        }
    }

    pub(super) fn end_run(&self, run: &mut Run) {
        run.close(self.at, self.state);
    }
}

pub(super) fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn images(content: &Value) -> usize {
    list(content)
        .iter()
        .filter(|part| matches!(field(part, "type"), "image" | "input_image" | "local_image"))
        .count()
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
