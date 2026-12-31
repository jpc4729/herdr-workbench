//! `workbench-render`: turns a saved snapshot of repositories and sessions into rows for the picker.

mod snapshot;
mod view;

use anyhow::Result;
use clap::Parser;
use snapshot::{Groups, Row};
use std::collections::HashSet;
use std::fs;
use std::io::{self, BufWriter, Write};
use std::path::PathBuf;

/// Render the workbench snapshot for fzf.
#[derive(Debug, Parser)]
struct Args {
    dir: PathBuf,
    #[arg(value_parser = clap::value_parser!(u16).range(1..))]
    width: u16,
    #[arg(long)]
    pins: Option<PathBuf>,
    /// Reveal the next waiting pane after TARGET. Pass an empty target to start.
    #[arg(long, value_name = "TARGET", allow_hyphen_values = true)]
    next: Option<String>,
}

fn main() -> Result<()> {
    let Args {
        dir,
        width,
        pins: file,
        next,
    } = Args::parse();
    let pins = snapshot::pins(file.as_deref())?;
    let expanded = fs::read_to_string(dir.join("open"))?;
    let mut open: HashSet<_> = expanded.lines().collect();
    let all = dir.join("all").try_exists()?;
    let snapshot = fs::read_to_string(dir.join("rows"))?;
    let mut groups = Groups::default();
    let mut parsed = Vec::new();
    for record in snapshot.split('\0').filter(|r| !r.is_empty()) {
        let mut row = Row::parse(record)?;
        groups.observe(&row);
        if all {
            row.expanded = !row.children.is_empty();
        } else if next.is_none() && !row.apply_folds(&open) {
            continue;
        }
        // A flat session stays after all checkouts, even when its repo is pinned.
        if row.depth > 0 || row.style == "r" {
            row.rank = pins.get(row.repo).copied().unwrap_or(usize::MAX);
        }
        parsed.push(row);
    }
    // Stable sorting and folding move only pointers, even for large snapshots.
    let mut rows: Vec<_> = parsed.iter_mut().collect();
    if !pins.is_empty() {
        rows.sort_by_key(|r| r.rank);
    }
    if let Some(current) = next {
        let mut position = String::new();
        if !all {
            let target = snapshot::reveal(&dir, &rows, &current, &expanded, &mut open)?;
            rows.retain_mut(|row| row.apply_folds(&open));
            if let Some(i) = rows
                .iter()
                .position(|r| r.kind == "s" && Some(r.target) == target)
            {
                position = (i + 1).to_string();
            }
        }
        fs::write(dir.join("next"), position)?;
    }

    let layout = view::Layout::new(&rows, &groups, usize::from(width));
    fs::write(dir.join("title"), layout.title(&groups))?;
    let mut positions = Vec::new();
    let mut out = BufWriter::new(io::stdout().lock());
    let mut buffers = view::Buffers::default();
    for (i, row) in rows.into_iter().enumerate() {
        if row.expanded && !all {
            write!(positions, "{}\0{}\0", row.id, i + 1)?;
        }
        row.write(&mut out, layout.display(row, &groups, &mut buffers))?;
    }
    if !positions.is_empty() {
        fs::write(dir.join("positions"), positions)?;
    }
    out.flush()?;
    Ok(())
}
