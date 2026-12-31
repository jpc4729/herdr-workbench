//! Decode the picker’s row format and keep pin order, fold state and session counts together.

use super::view;
use anyhow::{Context, Result, ensure};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::Path;

// _workbench_trow and _workbench_srow share this snapshot. Only the third field is displayed.
pub(super) struct Row<'a> {
    pub(super) kind: &'a str,
    pub(super) target: &'a str,
    folder: &'a str,
    profile: &'a str,
    pub(super) id: &'a str,
    parents: &'a str,
    pub(super) children: &'a str,
    pub(super) depth: usize,
    pub(super) style: &'a str,
    pub(super) name: &'a str,
    pub(super) branch: &'a str,
    pub(super) status: &'a str,
    pub(super) git: &'a str,
    pub(super) age: &'a str,
    pub(super) account: &'a str,
    pub(super) path: &'a str,
    pub(super) repo: &'a str,
    pub(super) owner: &'a str,
    pub(super) expanded: bool,
    pub(super) rank: usize,
}

impl<'a> Row<'a> {
    pub(super) fn parse(record: &'a str) -> Result<Self> {
        let mut fields = record.split('\t');
        let mut columns = [""; 18];
        for col in &mut columns {
            *col = fields.next().context("short workbench snapshot row")?;
        }
        ensure!(
            fields.next().is_none(),
            "extra field in workbench snapshot row"
        );
        let [
            kind,
            target,
            _,
            folder,
            profile,
            id,
            parents,
            children,
            depth,
            style,
            name,
            branch,
            status,
            _,
            git,
            age,
            account,
            path,
        ] = columns;
        let repo = path
            .match_indices('/')
            .nth(1)
            .map_or(path, |(i, _)| &path[..i]);
        let owner = path.split_once('/').map_or(path, |(owner, _)| owner);
        Ok(Self {
            kind,
            target,
            folder,
            profile,
            id,
            parents,
            children,
            depth: usize::from(depth.parse::<u8>()?),
            style,
            name,
            branch,
            status,
            git,
            age,
            account,
            path,
            repo,
            owner,
            expanded: false,
            rank: usize::MAX,
        })
    }

    fn live_state(&self) -> Option<usize> {
        if self.kind == "s" {
            view::live_state(self.status)
        } else {
            None
        }
    }

    fn ancestors(&self) -> impl Iterator<Item = &'a str> {
        self.parents.split('|').filter(|id| !id.is_empty())
    }

    pub(super) fn apply_folds(&mut self, open: &HashSet<&str>) -> bool {
        self.expanded = !self.children.is_empty() && open.contains(self.id);
        self.ancestors().all(|id| open.contains(id))
    }

    pub(super) fn write(&self, out: &mut impl Write, display: &str) -> io::Result<()> {
        write!(
            out,
            "{}\t{}\t{display}\t{}\t{}\t{}\t{}\t{}\t{}\0",
            self.kind,
            self.target,
            self.folder,
            self.profile,
            self.id,
            self.parents,
            self.children,
            self.repo,
        )
    }
}

type Counts = [usize; 4];

#[derive(Default)]
pub(super) struct Groups<'a> {
    pub(super) waiting: Counts,
    pub(super) folded: HashMap<&'a str, Counts>,
    owners: HashMap<&'a str, &'a str>,
    pub(super) duplicates: HashSet<&'a str>,
}

impl<'a> Groups<'a> {
    pub(super) fn observe(&mut self, row: &Row<'a>) {
        if row.style == "r" && *self.owners.entry(row.name).or_insert(row.owner) != row.owner {
            self.duplicates.insert(row.name);
        }
        // Count leaves even under closed folders, never the status of a parent.
        if let Some(i) = row.live_state() {
            self.waiting[i] += 1;
            for parent in row.ancestors() {
                self.folded.entry(parent).or_default()[i] += 1;
            }
        }
    }
}

pub(super) fn pins(file: Option<&Path>) -> io::Result<HashMap<String, usize>> {
    let mut ranks = HashMap::new();
    let Some(file) = file else { return Ok(ranks) };
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ) =>
        {
            return Ok(ranks);
        }
        Err(e) => return Err(e),
    };
    for (rank, line) in text.lines().enumerate() {
        let name = line.replace(char::is_whitespace, "");
        if !name.is_empty() {
            ranks.entry(name).or_insert(rank);
        }
    }
    Ok(ranks)
}

// Walk all leaves in pinned order, blocked first, then done. Opening the
// ancestors before counting visible rows keeps fzf's one-based position valid.
pub(super) fn reveal<'a>(
    dir: &Path,
    rows: &[&mut Row<'a>],
    current: &str,
    expanded: &str,
    open: &mut HashSet<&'a str>,
) -> io::Result<Option<&'a str>> {
    let mut waiting =
        (0..2).flat_map(|state| rows.iter().filter(move |r| r.live_state() == Some(state)));
    let Some(first) = waiting.next() else {
        return Ok(None);
    };
    let row = if !current.is_empty()
        && (first.target == current || waiting.any(|r| r.target == current))
    {
        waiting.next().unwrap_or(first)
    } else {
        first
    };
    let mut missing = row.ancestors().filter(|id| open.insert(id)).peekable();
    if missing.peek().is_some() {
        let mut file = fs::OpenOptions::new().append(true).open(dir.join("open"))?;
        if !expanded.is_empty() && !expanded.ends_with('\n') {
            writeln!(file)?;
        }
        for id in missing {
            writeln!(file, "{id}")?;
        }
    }
    Ok(Some(row.target))
}
