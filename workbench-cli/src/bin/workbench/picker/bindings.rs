//! The two fzf layouts and their keyboard and mouse bindings.

use super::read;
use anyhow::Result;
use std::path::Path;
use std::process::{Command, Stdio};
use std::{env, fs};

fn bind(fzf: &mut Command, ctl: &str, bindings: &[(&str, &str)]) {
    for (key, action) in bindings {
        fzf.arg(format!("--bind={key}:transform:{ctl} {action}"));
    }
}

pub(super) fn here(fzf: &mut Command, tmp: &Path, ctl: &str) -> Result<()> {
    let records: usize = read(tmp, "records")?.parse()?;
    fzf.stdin(fs::File::open(tmp.join("items"))?).args([
        // All rows are ready. Position the cursor before showing the first frame.
        "--sync",
        "--no-sort",
        "--header-lines=1",
        "--info=inline-right",
        "--pointer=▸",
    ]);
    bind(
        fzf,
        ctl,
        &[
            ("load", "loaded"),
            ("enter", "enter {1}"),
            ("double-click", "enter {1}"),
            ("tab", "profile 1 {1} {5} {4} {*f1..2}"),
            ("shift-tab", "profile -1 {1} {5} {4} {*f1..2}"),
            ("resize", &format!("resize {records}")),
        ],
    );
    if records > 0 {
        bind(
            fzf,
            ctl,
            &[("focus", "focus {1} {5}"), ("change", "focus {1} {5}")],
        );
    }
    Ok(())
}

fn terminal_size() -> Option<(u16, u16)> {
    if let (Ok(cols), Ok(lines)) = (env::var("COLUMNS"), env::var("LINES"))
        && let (Ok(cols), Ok(lines)) = (cols.parse::<u16>(), lines.parse::<u16>())
        && cols > 0
        && lines > 0
    {
        return Some((cols, lines));
    }
    let size = Command::new("stty")
        .arg("size")
        .stdin(Stdio::inherit())
        .output()
        .ok()?;
    let mut fields = str::from_utf8(&size.stdout).ok()?.split_whitespace();
    let lines = fields.next()?.parse().ok()?;
    let columns = fields.next()?.parse().ok()?;
    (lines > 0 && columns > 0).then_some((columns, lines))
}

pub(super) fn sessions(
    fzf: &mut Command,
    tmp: &Path,
    ctl: &str,
    layout: &str,
    query: &str,
    info: &str,
) -> Result<()> {
    if tmp.join("loading").try_exists()? {
        // fzf must own discovery so Escape can cancel it.
        let (cols, lines) = terminal_size().unwrap_or((80, 24));
        fzf.stdin(Stdio::inherit())
            .env(
                "FZF_DEFAULT_COMMAND",
                format!("{ctl} discover {cols} {lines}"),
            )
            .arg("--bind=start:unbind(ctrl-t,enter,double-click)");
    } else {
        fzf.stdin(fs::File::open(tmp.join("first"))?)
            .env("FZF_DEFAULT_COMMAND", "");
    }
    let pr = u8::from(info.split_whitespace().any(|name| name == "pr"));
    fzf.args([
        "--header-border=line",
        "--info=inline",
        "--pointer=▌",
        "--id-nth=2,5",
    ])
    .arg(format!("--header={}", read(tmp, "title")?))
    .arg(format!("--prompt={}", read(tmp, "prompt")?))
    .arg(format!("--preview-window={}", read(tmp, "pane")?))
    .arg(format!(
        "--preview={ctl} details {{1}} {{2}} {{4}} {{5}} {pr}"
    ))
    .arg(format!("--query={query}"));
    if !query.is_empty() {
        fzf.args(["--select-1", "--exit-0"]);
    }
    bind(
        fzf,
        ctl,
        &[
            ("load", "loaded {1} {5} {4}"),
            ("enter", "enter"),
            ("double-click", "enter"),
            ("resize", "resize {1} {5} {4}"),
            ("ctrl-/", "preview {1} {5} {4}"),
            ("ctrl-g", "codex {1}"),
            ("ctrl-t", "shell"),
            ("ctrl-o", "next {1} {2}"),
            ("ctrl-s", "pin {9}"),
            ("focus", "focus {1} {5} {4}"),
            ("tab", "profile 1 {1} {5} {4}"),
            ("shift-tab", "profile -1 {1} {5} {4}"),
        ],
    );
    if layout == "tree" {
        fzf.args(["--exact", "--no-sort"]).arg(format!(
            "--bind=change:untrack-current+transform:{ctl} change"
        ));
        bind(
            fzf,
            ctl,
            &[("right", "right {6} {7} {8}"), ("left", "left {6} {7} {8}")],
        );
    } else {
        fzf.arg("--bind=change:untrack-current");
        // Only flat searches can change the header without reloading the list.
        bind(fzf, ctl, &[("result", "result {1} {5} {4}")]);
    }
    Ok(())
}
