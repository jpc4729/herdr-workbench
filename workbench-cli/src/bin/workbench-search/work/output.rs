//! The output of one step, read again from its transcript.

use super::log::list;
use crate::field;
use crate::history::files::private_file;
use anyhow::Result;
use serde_json::Value;
use std::fmt::Write;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

// The output of a step from its record, which starts at `start`. Only text can
// come back, so image data stays in the transcript.
pub(super) fn read(tool: &str, path: &Path, start: u64, id: &str) -> Result<Option<String>> {
    Ok(find(tool, &record(path, start)?, id))
}

fn record(path: &Path, start: u64) -> Result<Value> {
    let mut file = private_file(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut line = Vec::new();
    BufReader::new(file).read_until(b'\n', &mut line)?;
    Ok(serde_json::from_slice(&line)?)
}

pub(super) fn answer(path: &Path, start: u64) -> Option<String> {
    let record = record(path, start).ok()?;
    if record["type"] == "assistant" {
        return Some(text(&record["message"]["content"]));
    }
    Some(record["payload"]["last_agent_message"].as_str()?.to_owned())
}

// herd.py writes one JSON line per command. A shell step can run more than one.
pub(super) fn run_name(text: &str) -> Option<String> {
    let mut names = text.lines().filter_map(|line| {
        let result: Value = serde_json::from_str(line).ok()?;
        Some(result["run"].as_str()?.to_owned())
    });
    let name = names.next()?;
    names.all(|other| other == name).then_some(name)
}

pub(super) fn workbench(
    tool: &str,
    path: &Path,
    start: u64,
    id: &str,
    agent: &str,
) -> Option<String> {
    let output = read(tool, path, start, id).ok()??;
    let (run, name) = agent.strip_prefix("workbench:")?.split_once(':')?;
    let mut reports = output.lines().filter_map(|line| {
        let result: Value = serde_json::from_str(line).ok()?;
        if result["run"].as_str().is_some_and(|folder| folder != run) {
            return None;
        }
        Some(result["reviews"][name].as_str()?.to_owned())
    });
    let report = reports.next()?;
    reports.next().is_none().then_some(report)
}

fn find(tool: &str, record: &Value, id: &str) -> Option<String> {
    if tool == "claude" {
        claude(record, id)
    } else {
        codex(&record["payload"]["item"])
    }
}

// The output of a command from its record, or None if a part of it can be
// missing there.
pub(super) fn whole(tool: &str, line: &[u8], id: &str) -> Option<String> {
    let record: Value = serde_json::from_slice(line).ok()?;
    let output = find(tool, &record, id)?;
    // Claude Code moves a long output to a file or cuts it. Codex keeps 64 KB.
    let cut = if tool == "claude" {
        record["toolUseResult"]["persistedOutputPath"].is_string()
            || output.starts_with("<persisted-output>")
            || output.contains(" truncated]")
            || output.len() >= 30_000
    } else {
        output.len() >= 65_000
    };
    (!cut).then_some(output)
}

fn claude(record: &Value, id: &str) -> Option<String> {
    let hunks = list(&record["toolUseResult"]["structuredPatch"]);
    if !hunks.is_empty() {
        return Some(patch(hunks));
    }
    list(&record["message"]["content"])
        .iter()
        .find(|block| block["tool_use_id"] == id)
        .map(|block| text(&block["content"]))
}

fn codex(item: &Value) -> Option<String> {
    match field(item, "type") {
        "CommandExecution" => Some(field(item, "aggregated_output").to_owned()),
        "FileChange" => {
            let changes = item["changes"].as_object()?;
            let mut out = String::new();
            for (path, change) in changes {
                let body = [&change["unified_diff"], &change["content"]];
                let body = body.into_iter().find_map(Value::as_str).unwrap_or_default();
                let end = if body.ends_with('\n') { "" } else { "\n" };
                let _ = write!(out, "{path}\n{body}{end}");
            }
            Some(out)
        }
        "McpToolCall" => Some(text(&item["result"]["content"])),
        _ => None,
    }
}

fn text(content: &Value) -> String {
    if let Value::String(text) = content {
        return text.clone();
    }
    let parts = list(content).iter().filter(|part| part["type"] == "text");
    let parts: Vec<_> = parts.map(|part| field(part, "text")).collect();
    parts.join("\n")
}

fn patch(hunks: &[Value]) -> String {
    let mut out = String::new();
    for hunk in hunks {
        let [old, removed, new, added] =
            ["oldStart", "oldLines", "newStart", "newLines"].map(|key| &hunk[key]);
        let _ = writeln!(out, "@@ -{old},{removed} +{new},{added} @@");
        for line in list(&hunk["lines"]).iter().filter_map(Value::as_str) {
            let _ = writeln!(out, "{line}");
        }
    }
    out
}

// Where the longest end of the text starts that fits as JSON.
pub(super) fn tail(text: &str, budget: usize) -> usize {
    let mut left = budget;
    let mut start = text.len();
    for (i, c) in text.char_indices().rev() {
        let size = match c {
            '"' | '\\' | '\n' | '\r' | '\t' | '\u{8}' | '\u{c}' => 2,
            '\0'..='\u{1f}' => 6,
            c => c.len_utf8(),
        };
        let Some(rest) = left.checked_sub(size) else {
            break;
        };
        left = rest;
        start = i;
    }
    start
}
