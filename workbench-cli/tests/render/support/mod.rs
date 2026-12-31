use std::{fs, process::Command};

pub(super) const TREE: &str = concat!(
    "c\t/a\t\t/a\t\ta/api/dev\t\t\t0\tr\tapi\tdev\t\t\t\t\t\ta/api/dev\0",
    "p\t/b\t\t/b\t\tb/api\t\t1\t0\tr\tapi\t\tblocked\t\t\t\t\tb/api\0",
    "c\t/m\t\t/m\t\tb/api/main\tb/api\t1\t1\tb\tmain\t\tblocked\t\t\x1b[38;5;180m±1\x1b[0m\t\t\tb/api/main\0",
    "s\tp1\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t✻ Test\t\tblocked\t\t\t\t\tb/api/main\0",
    "s\tp2\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t⬡ Ship\t\tdone\t\t\t\t\tb/api/main\0",
    "s\tp3\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\t✦ Run\t\tworking\t\t\t\t\tb/api/main\0",
    "s\tp4\t\t/m\t\t\tb/api|b/api/main\t\t2\ts\tWait\t\tidle\t\t\t\t\tb/api/main\0",
);

pub(super) const SAVED: &str = "x\tthread\t\t/src\tcodex-regular\t\t\t\t0\ts\t⬡ 漢👩‍💻évery long title\x1b[2J\r\t\tresume\t\t\t2h\tregular\t\0";

pub(super) struct View {
    pub(super) title: String,
    pub(super) rows: Vec<Vec<String>>,
    pub(super) positions: String,
    pub(super) open: String,
    pub(super) next: String,
}

pub(super) fn plain(s: &str) -> String {
    let mut parts = s.split("\x1b[");
    let mut text = parts.next().unwrap().to_owned();
    for part in parts {
        text.push_str(part.split_once('m').unwrap().1);
    }
    text
}

pub(super) fn view(rows: &str, width: u16, open: &str, pins: &str) -> View {
    run(rows, width, open, pins, None, "")
}

pub(super) fn run(
    rows: &str,
    width: u16,
    open: &str,
    pins: &str,
    next: Option<&str>,
    logos: &str,
) -> View {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    fs::write(dir.join("rows"), rows).unwrap();
    fs::write(dir.join("open"), open).unwrap();
    fs::write(dir.join("pins"), pins).unwrap();
    if open == "*" {
        fs::write(dir.join("all"), "").unwrap();
    }
    let mut command = Command::new(env!("CARGO_BIN_EXE_workbench-render"));
    if let Some(current) = next {
        fs::write(dir.join("next"), "stale").unwrap();
        command.arg(format!("--next={current}"));
    }
    let output = command
        .env_clear()
        .env("WORKBENCH_LOGOS", logos)
        .env("WORKBENCH_LOGO_RGB", "18;52")
        .arg(dir)
        .arg(width.to_string())
        .arg("--pins")
        .arg(dir.join("pins"))
        .output()
        .unwrap();
    let title = fs::read_to_string(dir.join("title"));
    let positions = fs::read_to_string(dir.join("positions")).unwrap_or_default();
    let open = fs::read_to_string(dir.join("open")).unwrap();
    let next = fs::read_to_string(dir.join("next")).unwrap_or_default();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert!(stdout.is_empty() || stdout.ends_with('\0'));
    let rows = stdout
        .split_terminator('\0')
        .map(|r| r.split('\t').map(str::to_owned).collect())
        .collect();
    View {
        title: plain(title.unwrap().trim_end_matches('\n')),
        rows,
        positions,
        open,
        next,
    }
}
