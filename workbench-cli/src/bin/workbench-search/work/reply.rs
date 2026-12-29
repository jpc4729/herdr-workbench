//! Builds the answer about a session, within the size that Herdr accepts.

use super::log::{Run, State, Step, Text, Via, Work, is_zero, script};
use super::shell::Place;
use super::store::{Key, Store};
use super::{Session, Transcript, output};
use crate::field;
use anyhow::Result;
use serde::Serialize;
use serde_json::{Value, json};
use std::cell::RefCell;
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};

// The largest reply is 256 KB. The rest is for the names of the outer fields.
const LIMIT: usize = 256 * 1024 - 1024;
// The most that each part of a live reply takes. The steps take what is left,
// because a further request can give older ones.
const TESTS: usize = 32 * 1024;
const CHECKOUTS: usize = 8 * 1024;
const AGENTS: usize = 64 * 1024;
const FILES: usize = 64 * 1024;
// The most that the files of one step or the runs of one agent take.
const ITEM: usize = 8 * 1024;

#[derive(Serialize)]
struct Entry {
    // The agent that did the step, or "" for the main session.
    agent: String,
    #[serde(flatten)]
    step: Step,
}

#[derive(Default, Serialize)]
struct Agent {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    name: String,
    model: String,
    parent: String,
    via: Via,
    // Whether its own steps are in the record.
    recorded: bool,
    runs: Vec<Run>,
    // The number of older runs that the reply has no space for.
    #[serde(skip_serializing_if = "is_zero")]
    more: usize,
}

#[derive(Default, Serialize)]
struct Edited {
    path: String,
    // The top folder of its Git checkout, or null outside of one.
    checkout: Option<PathBuf>,
    added: usize,
    removed: usize,
    edits: usize,
    last: i64,
}

// The sum of all edits in one checkout, also of files that the reply cuts.
#[derive(Default, Serialize)]
struct Checkout {
    path: Option<PathBuf>,
    files: usize,
    added: usize,
    removed: usize,
    edits: usize,
    last: i64,
}

// One step of the session. Its data stays in the store until a reply needs it.
struct Item<'a> {
    transcript: &'a Transcript<'a>,
    key: Key,
    prompt: Option<Step>,
}

pub struct View<'a> {
    store: &'a Store<'a>,
    tool: &'a str,
    id: &'a str,
    session: &'a Session<'a>,
    header: Value,
    // In the order of time, each once.
    items: Vec<Item<'a>>,
    paths: RefCell<Paths>,
}

impl<'a> View<'a> {
    pub fn new(
        store: &'a Store,
        tool: &'a str,
        profile: &str,
        id: &'a str,
        session: &'a Session,
    ) -> Result<Self> {
        let main = || session.transcripts.iter().filter(|s| s.agent.is_empty());
        let cwd = main()
            .map(|s| s.log.cwd.as_str())
            .find(|cwd| !cwd.is_empty());
        let model = main()
            .map(|s| s.log.model.as_str())
            .rfind(|m| !m.is_empty());
        let header = json!({
            "tool": tool,
            "profile": profile,
            "id": id,
            "cwd": cwd.unwrap_or_default(),
            "model": model.unwrap_or_default(),
            "start": session.transcripts.iter().filter_map(|s| s.log.start).min(),
            "end": session.transcripts.iter().filter_map(|s| s.log.end).max(),
        });
        let mut items = Vec::new();
        for transcript in &session.transcripts {
            let prompts = transcript
                .log
                .prompts()
                .filter(|_| transcript.agent.is_empty());
            items.extend(prompts.map(|step| Item {
                transcript,
                key: Key {
                    place: 0,
                    id: step.id.clone(),
                    at: step.at,
                    fact: false,
                    script: None,
                },
                prompt: Some(step),
            }));
            items.extend(store.keys(transcript.row)?.into_iter().map(|key| Item {
                transcript,
                key,
                prompt: None,
            }));
        }
        // A fork and an agent can have copies of earlier steps.
        let mut seen = HashSet::with_capacity(items.len());
        items.retain(|item| seen.insert(item.key.id.clone()));
        items.sort_by_key(|item| item.key.at);
        Ok(Self {
            store,
            tool,
            id,
            session,
            header,
            items,
            paths: RefCell::default(),
        })
    }

    // What the session did, with its newest steps.
    pub fn live(&self) -> Result<Value> {
        let mut tests = Vec::new();
        let mut edits = Vec::new();
        for item in self.items.iter().filter(|item| item.key.fact) {
            let entry = self.entry(item)?;
            if matches!(entry.step.work, Work::Edit { .. }) {
                edits.push(entry.step);
            } else {
                tests.push(entry);
            }
        }
        let files = files(edits, &mut self.paths.borrow_mut());
        let mut left = self.space()?;
        let (checkouts, _) = fit(checkouts(&files), CHECKOUTS, &mut left)?;
        let (mut tests, no_tests) = fit(ranked(tests), TESTS, &mut left)?;
        tests.sort_by_key(|entry| entry.step.at);
        let (agents, no_agents) = self.agents(AGENTS, &mut left, |_| true)?;
        let (files, no_files) = fit(files, FILES, &mut left)?;
        let (steps, no_steps) = self.steps(self.items.len(), left)?;
        Ok(json!({
            "status": "ok",
            "session": self.header,
            "steps": steps,
            "files": files,
            "checkouts": checkouts,
            "agents": agents,
            "tests": tests,
            "cut": {"steps": no_steps, "files": no_files, "agents": no_agents, "tests": no_tests},
        }))
    }

    // The steps before one that the client has, and the agents that did them.
    pub fn before(&self, id: &str) -> Result<Option<Value>> {
        let Some(end) = self.place(id) else {
            return Ok(None);
        };
        let left = self.space()?.saturating_sub(AGENTS);
        let (steps, no_steps) = self.steps(end, left)?;
        let ids: HashSet<_> = steps.iter().map(|entry| entry.agent.as_str()).collect();
        let (agents, no_agents) =
            self.agents(AGENTS, &mut AGENTS.clone(), |id| ids.contains(id))?;
        Ok(Some(json!({
            "status": "ok",
            "session": self.header,
            "steps": steps,
            "agents": agents,
            "cut": {"steps": no_steps, "agents": no_agents},
        })))
    }

    // The files after one that the client has.
    pub fn files(&self, path: &str) -> Result<Option<Value>> {
        let mut edits = Vec::new();
        for item in self.items.iter().filter(|item| item.key.fact) {
            edits.push(self.entry(item)?.step);
        }
        let mut files = files(edits, &mut self.paths.borrow_mut());
        let Some(place) = files.iter().position(|file| file.path == path) else {
            return Ok(None);
        };
        let mut left = self.space()?;
        let (files, cut) = fit(files.split_off(place + 1), left, &mut left)?;
        Ok(Some(json!({
            "status": "ok",
            "session": self.header,
            "files": files,
            "cut": {"files": cut},
        })))
    }

    // One step with its output. The end of a long output says the most.
    pub fn output(&self, id: &str) -> Result<Option<Value>> {
        let Some(item) = self.place(id).map(|i| &self.items[i]) else {
            return Ok(None);
        };
        let entry = self.shown(item)?;
        let text = match entry.step.record {
            Some(start) => output::read(self.tool, &item.transcript.path, start, id)?,
            None => None,
        };
        let left = self.space()?.saturating_sub(size(&entry)?);
        let output = text.map(|text| {
            let start = output::tail(&text, left);
            Text {
                text: text[start..].to_owned(),
                cut: start > 0,
            }
        });
        Ok(Some(json!({
            "status": "ok",
            "session": self.header,
            "step": entry,
            "output": output,
        })))
    }

    // The newest finished run of a command in one checkout, else elsewhere.
    pub fn command(&self, text: &str, folder: &str) -> Result<Value> {
        let hash = Some(script(text));
        let mut found = None;
        for item in self.items.iter().rev().filter(|i| i.key.script == hash) {
            let entry = self.entry(item)?;
            if entry.step.state != State::Done {
                continue;
            }
            let here = matches!(&entry.step.work, Work::Command { folder: Some(ran), .. }
                if self.paths.borrow_mut().same_checkout(ran, folder));
            if here {
                found = Some((entry, true));
                break;
            }
            found.get_or_insert((entry, false));
        }
        let (step, here) = found.unzip();
        Ok(
            json!({"status": "ok", "session": self.header, "step": step, "here": here == Some(true)}),
        )
    }

    // What a reply has for all but the session.
    fn space(&self) -> Result<usize> {
        Ok(LIMIT.saturating_sub(size(&self.header)?))
    }

    fn place(&self, id: &str) -> Option<usize> {
        self.items.iter().position(|item| item.key.id == id)
    }

    fn entry(&self, item: &Item) -> Result<Entry> {
        let mut step = match &item.prompt {
            Some(step) => step.clone(),
            None => self.store.step(item.transcript.row, item.key.place)?,
        };
        if step.state == State::Running
            && let Some(notice) = self.session.notice(&step.id)
        {
            notice.end_step(&mut step);
        }
        if let Work::Command { folder, place, .. } = &mut step.work
            && let Some(place) = place.take()
        {
            *folder = self.paths.borrow_mut().folder(place);
        }
        Ok(Entry {
            agent: item.transcript.agent.clone(),
            step,
        })
    }

    // A step as the reply shows it.
    fn shown(&self, item: &Item) -> Result<Entry> {
        let mut entry = self.entry(item)?;
        if let Work::Edit { files, more } = &mut entry.step.work {
            *more = trim(files, ITEM)?;
            for file in files {
                file.path = self.paths.borrow_mut().name(&file.path);
            }
        }
        Ok(entry)
    }

    // The newest steps before `end` that fit, and the number of older ones.
    fn steps(&self, end: usize, budget: usize) -> Result<(Vec<Entry>, usize)> {
        let mut steps = Vec::new();
        let mut left = budget;
        for item in self.items[..end].iter().rev() {
            let entry = self.shown(item)?;
            let Some(rest) = left.checked_sub(size(&entry)?) else {
                break;
            };
            left = rest;
            steps.push(entry);
        }
        steps.reverse();
        let cut = end - steps.len();
        Ok((steps, cut))
    }

    // Link the report to the run that produced it, never a later continuation.
    fn review(&self, agent: &mut Agent) {
        let workbench = agent.via == Via::Workbench;
        let Some(run) = agent.runs.iter_mut().rfind(|r| r.state == State::Done) else {
            return;
        };
        let owner = if workbench { &agent.parent } else { &agent.id };
        let mut transcripts = self
            .session
            .transcripts
            .iter()
            .filter(|s| s.agent == *owner);
        let text = transcripts.find_map(|transcript| {
            if workbench {
                let (position, id) = transcript.log.reviews.get(&run.id)?;
                return output::workbench(self.tool, &transcript.path, *position, id, &agent.id);
            }
            let (_, position) = transcript
                .log
                .answer
                .filter(|(at, _)| run.start <= *at && run.end >= Some(*at))?;
            output::answer(&transcript.path, position)
        });
        // Fit the first finding and the final verdict in the per-agent budget.
        run.report = text.map(|text| {
            let start = output::tail(&text, ITEM / 2);
            if start == 0 {
                text
            } else {
                let first: String = text.chars().take(160).collect();
                format!("{first}…{}", &text[start..])
            }
        });
    }

    // The agents in the order of their first runs. A check needs the last
    // finished run of each type, so these agents and those at work stay longest.
    fn agents(
        &self,
        most: usize,
        left: &mut usize,
        wanted: impl Fn(&str) -> bool,
    ) -> Result<(Vec<Agent>, usize)> {
        let mut agents = agents(self.id, self.session);
        agents.retain(|agent| wanted(&agent.id));
        let last = |agent: &Agent, state| {
            let runs = agent.runs.iter().filter(|run| run.state == state);
            runs.map(|run| run.start).max()
        };
        agents.sort_by_key(|agent| Reverse(last(agent, State::Done)));
        let mut types = HashSet::new();
        let mut ranked = Vec::new();
        for mut agent in agents {
            if agent.kind.rsplit('-').next() == Some("reviewer") {
                self.review(&mut agent);
            }
            let done = last(&agent, State::Done).is_some() && types.insert(agent.kind.clone());
            let running = last(&agent, State::Running).is_some();
            let newest = agent.runs.last().map(|run| run.start);
            agent.more = trim(&mut agent.runs, ITEM)?;
            ranked.push(((!done, !running, Reverse(newest)), agent));
        }
        ranked.sort_by_key(|(rank, _)| *rank);
        let agents = ranked.into_iter().map(|(_, agent)| agent).collect();
        let (mut agents, cut) = fit(agents, most, left)?;
        agents.sort_by_key(|agent| agent.runs.first().map(|run| run.start));
        Ok((agents, cut))
    }
}

fn size(value: &impl Serialize) -> Result<usize> {
    // With the comma after it.
    Ok(serde_json::to_vec(value)?.len() + 1)
}

// Keep the first items that fit, and count the others. No kept item comes after
// one of the others, so a client can ask for what comes after the last one.
fn fit<T: Serialize>(mut items: Vec<T>, most: usize, left: &mut usize) -> Result<(Vec<T>, usize)> {
    let budget = most.min(*left);
    let mut free = budget;
    let mut end = 0;
    while let Some(item) = items.get(end)
        && let Some(rest) = free.checked_sub(size(item)?)
    {
        free = rest;
        end += 1;
    }
    *left -= budget - free;
    let cut = items.split_off(end).len();
    Ok((items, cut))
}

// Drop the first items until the others fit.
fn trim<T: Serialize>(items: &mut Vec<T>, budget: usize) -> Result<usize> {
    let mut left = budget;
    let mut start = items.len();
    while let Some(i) = start.checked_sub(1)
        && let Some(rest) = left.checked_sub(size(&items[i])?)
    {
        left = rest;
        start = i;
    }
    items.drain(..start);
    Ok(start)
}

// The tests in the order in which a client needs them: the last finished one,
// each failure that no later run of the same command in the same folder passed,
// the last finished one of each folder and then the others, the newest first.
fn ranked(tests: Vec<Entry>) -> Vec<Entry> {
    let mut passed = HashSet::new();
    let mut folders = HashSet::new();
    let mut last = true;
    let mut ranked = Vec::new();
    for entry in tests.into_iter().rev() {
        let mut rank = 3;
        if let Work::Command {
            folder,
            exit,
            masked,
            ..
        } = &entry.step.work
            && entry.step.state == State::Done
        {
            let run = (entry.step.script, folder.clone());
            let newest = folders.insert(folder.clone());
            if std::mem::take(&mut last) {
                rank = 0;
            } else if exit.is_some_and(|code| code != 0) && !passed.contains(&run) {
                rank = 1;
            } else if newest {
                rank = 2;
            }
            // An unknown folder can be any other one.
            if *exit == Some(0) && !masked && folder.is_some() {
                passed.insert(run);
            }
        }
        ranked.push((rank, entry));
    }
    ranked.sort_by_key(|(rank, _)| *rank);
    ranked.into_iter().map(|(_, entry)| entry).collect()
}

fn agents(id: &str, session: &Session) -> Vec<Agent> {
    let mut agents: BTreeMap<String, Agent> = BTreeMap::new();
    // An agent can also have copies of the turns of the main session.
    let mut seen: HashSet<_> = session
        .transcripts
        .iter()
        .filter(|s| s.agent.is_empty())
        .flat_map(|s| s.log.turns.iter().map(|turn| turn.id.clone()))
        .collect();
    let by_call: HashMap<&str, &String> = session
        .facts
        .iter()
        .map(|(agent, facts)| (field(facts, "toolUseId"), agent))
        .collect();
    for transcript in &session.transcripts {
        for launch in &transcript.log.launches {
            let mut launch = launch.clone();
            if launch.agent.is_empty()
                && let Some(agent) = by_call.get(launch.run.id.as_str())
            {
                launch.agent.clone_from(agent);
            }
            // A refused start has no agent. A Codex agent can also write to the
            // main session, which is not an agent.
            if launch.agent.is_empty() || launch.agent == id || !seen.insert(launch.run.id.clone())
            {
                continue;
            }
            if let Some(notice) = session.notice(&launch.run.id) {
                notice.end_run(&mut launch.run);
            }
            let agent = agents.entry(launch.agent).or_insert_with(|| Agent {
                kind: launch.kind,
                name: launch.name,
                model: launch.model,
                parent: transcript.agent.clone(),
                via: launch.via,
                ..Agent::default()
            });
            agent.runs.push(launch.run);
        }
    }
    for transcript in session.transcripts.iter().filter(|s| !s.agent.is_empty()) {
        let log = &transcript.log;
        let agent = agents.entry(transcript.agent.clone()).or_default();
        // Codex records each turn of an agent, which is more exact than what
        // its parent saw.
        let turns = log.turns.iter().filter(|turn| seen.insert(turn.id.clone()));
        let turns: Vec<_> = turns.cloned().collect();
        if !turns.is_empty() {
            if !agent.recorded {
                agent.runs.clear();
            }
            agent.runs.extend(turns);
        } else if agent.runs.is_empty() {
            // A workflow starts its agents without a call in the record.
            agent.runs.push(Run {
                id: transcript.agent.clone(),
                start: log.start.unwrap_or_default(),
                end: log.end.filter(|_| log.complete),
                report: None,
                state: if log.complete {
                    State::Done
                } else {
                    State::Running
                },
            });
        }
        agent.recorded = true;
        if !log.parent.is_empty() {
            // Another agent can write to this one before its parent does.
            let parent = Some(&log.parent).filter(|parent| *parent != id);
            agent.parent = parent.cloned().unwrap_or_default();
        }
        let facts = session.facts.get(&transcript.agent).unwrap_or(&Value::Null);
        for (target, values) in [
            (&mut agent.kind, [field(facts, "agentType"), &log.kind]),
            (&mut agent.name, [field(facts, "description"), &log.name]),
            (&mut agent.model, [&log.model, field(facts, "model")]),
        ] {
            if let Some(value) = values.into_iter().find(|v| !v.is_empty()) {
                value.clone_into(target);
            }
        }
    }
    let mut agents: Vec<_> = agents
        .into_iter()
        .map(|(id, agent)| Agent { id, ..agent })
        .collect();
    for agent in &mut agents {
        agent.runs.sort_by_key(|run| run.start);
    }
    agents.sort_by_key(|agent| agent.runs.first().map(|run| run.start));
    agents
}

// The sum of the edits of each file, the last edited first.
fn files(edits: Vec<Step>, paths: &mut Paths) -> Vec<Edited> {
    let mut files: HashMap<String, Edited> = HashMap::new();
    for step in edits {
        let Work::Edit { files: changes, .. } = step.work else {
            continue;
        };
        if step.state != State::Done {
            continue;
        }
        for change in changes {
            let file = files.entry(paths.name(&change.path)).or_default();
            file.added += change.added;
            file.removed += change.removed;
            file.edits += 1;
            file.last = file.last.max(step.end.unwrap_or(step.at));
        }
    }
    let mut files: Vec<_> = files
        .into_iter()
        .map(|(path, file)| Edited {
            checkout: Path::new(&path).parent().and_then(|p| paths.checkout(p)),
            path,
            ..file
        })
        .collect();
    files.sort_by(|a, b| b.last.cmp(&a.last).then_with(|| a.path.cmp(&b.path)));
    files
}

fn checkouts(files: &[Edited]) -> Vec<Checkout> {
    let mut checkouts: Vec<Checkout> = Vec::new();
    for file in files {
        let place = checkouts.iter().position(|c| c.path == file.checkout);
        let place = place.unwrap_or_else(|| {
            checkouts.push(Checkout {
                path: file.checkout.clone(),
                // The files are in the order of their last edits.
                last: file.last,
                ..Checkout::default()
            });
            checkouts.len() - 1
        });
        let checkout = &mut checkouts[place];
        checkout.files += 1;
        checkout.added += file.added;
        checkout.removed += file.removed;
        checkout.edits += file.edits;
    }
    checkouts
}

// The path after each `..` of its text.
fn logical(path: &Path) -> PathBuf {
    let mut found = PathBuf::new();
    for part in path.components() {
        if part == Component::ParentDir {
            found.pop();
        } else {
            found.push(part);
        }
    }
    found
}

// Each look at the disk counts, because a session can edit thousands of files.
#[derive(Default)]
struct Paths {
    real: HashMap<PathBuf, PathBuf>,
    checkouts: HashMap<PathBuf, Option<PathBuf>>,
    folders: HashMap<Place, Option<PathBuf>>,
}

impl Paths {
    fn name(&mut self, path: &str) -> String {
        self.real(Path::new(path)).to_string_lossy().into_owned()
    }

    // The path without links, also for a file or a folder that is gone.
    fn real(&mut self, path: &Path) -> PathBuf {
        if let Some(real) = self.real.get(path) {
            return real.clone();
        }
        let real =
            path.canonicalize()
                .unwrap_or_else(|_| match (path.parent(), path.file_name()) {
                    (Some(folder), Some(name)) => self.real(folder).join(name),
                    _ => path.to_owned(),
                });
        self.real.insert(path.to_owned(), real.clone());
        real
    }

    // The real path of a place, or None if the disk does not tell it.
    fn folder(&mut self, place: Place) -> Option<PathBuf> {
        if let Some(folder) = self.folders.get(&place) {
            return folder.clone();
        }
        let found = self.look(&place);
        self.folders.insert(place, found.clone());
        found
    }

    fn look(&mut self, place: &Place) -> Option<PathBuf> {
        let path = Path::new(&place.folder);
        let climbs = path.components().any(|part| part == Component::ParentDir);
        let folder = if let Ok(real) = path.canonicalize() {
            // `cd` leaves a link by its name, and a program by its target.
            if !real.is_dir() || climbs && logical(path).canonicalize().ok()? != real {
                return None;
            }
            real
        } else {
            let real = self.real(path);
            // A folder that is gone can have been a checkout in another one.
            if climbs || self.checkout(&real).is_some() {
                return None;
            }
            real
        };
        let checkout = self.checkout(&folder);
        for target in &place.targets {
            let path = path.join(target);
            let mut places = path.ancestors().enumerate();
            let known = places.find_map(|(i, path)| Some((i, path.canonicalize().ok()?)));
            let (gone, real) = known?;
            // Such as the pattern `/orders`, which is no path.
            if gone > 0 && real == Path::new("/") {
                continue;
            }
            // A folder that is gone can have been a checkout of its own.
            if gone > 1 || self.checkout(&real) != checkout {
                return None;
            }
        }
        Some(folder)
    }

    // Whether a real path is in the checkout of a folder or, outside Git, in
    // the folder itself.
    fn same_checkout(&mut self, path: &Path, folder: &str) -> bool {
        let Ok(folder) = Path::new(folder).canonicalize() else {
            return false;
        };
        let checkout = self.checkout(&folder);
        self.checkout(path) == checkout && path.starts_with(checkout.unwrap_or(folder))
    }

    fn checkout(&mut self, folder: &Path) -> Option<PathBuf> {
        if let Some(checkout) = self.checkouts.get(folder) {
            return checkout.clone();
        }
        // A linked worktree has a `.git` file in place of the folder.
        let checkout = if folder.join(".git").exists() {
            Some(folder.to_owned())
        } else {
            folder.parent().and_then(|parent| self.checkout(parent))
        };
        self.checkouts.insert(folder.to_owned(), checkout.clone());
        checkout
    }
}
