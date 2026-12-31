//! Parse search terms and apply the same tokenizer to messages and session titles.

use super::{SELECT_SESSIONS, Session, last_open, session};
use crate::field;
use anyhow::Result;
use rusqlite::Connection;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Default)]
pub(super) struct Filter {
    pub(super) role: &'static str,
    tool: String,
    repo: String,
    live: Option<bool>,
    since: i64,
    pub(super) fts: String,
    names: HashSet<String>,
}

fn words(s: &str) -> impl Iterator<Item = &str> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
}

enum Syntax {
    Search,
    Words,
}

// Prompt filters use the same tokenizer, with their scope supplied separately.
pub(crate) fn fts(q: &str) -> Result<String> {
    Ok(Filter::parse(q, Syntax::Words)?.fts)
}

impl Filter {
    pub(super) fn search(query: &str) -> Result<Self> {
        Self::parse(query, Syntax::Search)
    }

    // A list without tool, folder or live filters can fetch details after ranking.
    pub(super) fn summaries_only(&self, req: &Value) -> bool {
        !self.searches_messages()
            && self.tool.is_empty()
            && self.repo.is_empty()
            && req["live"].as_array().is_none_or(Vec::is_empty)
    }

    fn parse(q: &str, syntax: Syntax) -> Result<Self> {
        let mut f = Self::default();
        let mut remaining = q.trim();
        while !remaining.is_empty() {
            let mut quoted = false;
            let stop = remaining
                .find(|c: char| {
                    if c == '"' {
                        quoted = !quoted;
                    }
                    c.is_whitespace() && !quoted
                })
                .unwrap_or(remaining.len());
            let token = remaining[..stop].to_lowercase();
            remaining = remaining[stop..].trim_start();
            let mut term = token.as_str();
            if matches!(syntax, Syntax::Search)
                && let Some((prefix, value)) = token.split_once(':')
            {
                let value = value.trim_matches('"');
                match prefix {
                    "you" | "ai" => {
                        f.role = if prefix == "you" { "user" } else { "assistant" };
                        term = &token[prefix.len() + 1..];
                    }
                    "tool" => {
                        f.tool = value.to_owned();
                        continue;
                    }
                    "repo" => {
                        f.repo = value.to_owned();
                        continue;
                    }
                    "is" if matches!(value, "running" | "saved") => {
                        f.live = Some(value == "running");
                        continue;
                    }
                    "after"
                        if let Some(days) =
                            value.strip_suffix('d').and_then(|d| d.parse::<u32>().ok()) =>
                    {
                        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
                        f.since = i64::try_from(now)? - i64::from(days) * 86_400_000;
                        continue;
                    }
                    _ => {}
                }
            }
            let phrase = term.starts_with('"');
            let parts: Vec<_> = words(term).collect();
            if parts.is_empty() {
                continue;
            }
            if !f.fts.is_empty() {
                f.fts.push_str(" AND ");
            }
            f.fts.push('"');
            f.fts.push_str(&parts.join(" "));
            f.fts.push('"');
            if !phrase {
                f.fts.push('*');
            }
        }
        Ok(f)
    }

    pub(super) fn searches_messages(&self) -> bool {
        !self.fts.is_empty() || !self.role.is_empty()
    }

    pub(super) fn accepts(&self, s: &Session) -> bool {
        (self.tool.is_empty() || s.tool == self.tool)
            && last_open(s) >= self.since
            && self.live.is_none_or(|running| {
                if running {
                    s.state == "running"
                } else {
                    s.terminal.is_empty()
                }
            })
            // A "/" at the end of the filter keeps out a folder that only starts with its name.
            && (self.repo.is_empty()
                || format!("{}/", s.cwd.to_lowercase()).contains(&self.repo))
    }

    // Match names with the same tokenizer as messages, so accents and case fold alike.
    pub(super) fn match_names(
        &mut self,
        db: &Connection,
        req: &Value,
    ) -> Result<HashMap<String, Session>> {
        let mut saved = HashMap::new();
        if self.fts.is_empty() || !self.role.is_empty() {
            return Ok(saved);
        }
        if !db.table_exists(None, "titles")? {
            // Keep a legacy cache readable until its first refresh.
            db.execute_batch(
                "CREATE VIRTUAL TABLE temp.titles USING fts5(name,columnsize=0);
                 INSERT INTO titles(rowid,name) SELECT rowid,name FROM sessions;",
            )?;
        }
        let mut stmt = db.prepare(&format!(
            "{SELECT_SESSIONS} WHERE rowid IN (SELECT rowid FROM titles WHERE titles MATCH ?)"
        ))?;
        for row in stmt.query_map([&self.fts], session)? {
            let s = row?;
            self.names.insert(s.name.clone());
            saved.insert(s.key.clone(), s);
        }
        if let Some(live) = req["live"].as_array().filter(|rows| !rows.is_empty()) {
            db.execute_batch("CREATE VIRTUAL TABLE temp.names USING fts5(name,columnsize=0)")?;
            let mut insert = db.prepare("INSERT INTO names VALUES(?)")?;
            for pane in live {
                insert.execute([field(pane, "name")])?;
            }
            for name in db
                .prepare("SELECT name FROM names WHERE names MATCH ?")?
                .query_map([&self.fts], |r| r.get::<_, String>(0))?
            {
                self.names.insert(name?);
            }
        }
        Ok(saved)
    }

    pub(super) fn matches_name(&self, name: &str) -> bool {
        self.role.is_empty() && (self.fts.is_empty() || self.names.contains(name))
    }
}
