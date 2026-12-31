//! workbench-render: the rows of the picker, for repositories and sessions.

mod support;

use support::{SAVED, TREE, plain, run, view};
use unicode_width::UnicodeWidthStr;

#[test]
fn folded_counts_and_positions_follow_visible_pinned_rows() {
    let pins = " b/api \r\n\n a/api\nb/api\n";
    let folded = view(TREE, 90, "", pins);
    assert_eq!(folded.rows.len(), 2);
    assert!(plain(&folded.rows[0][2]).starts_with("▸ b/api ★"));
    assert!(plain(&folded.rows[0][2]).contains("×1 ✓1 ◐1 ○1"));
    assert!(folded.title.contains("State"));
    assert!(plain(&folded.rows[1][2]).starts_with("  a/api ★ · dev"));
    assert!(folded.title.starts_with("Spaces   × 1  ✓ 1   ^O next"));
    let branch = view(TREE, 90, "b/api\n", pins);
    assert_eq!(branch.rows.len(), 3);
    assert!(plain(&branch.rows[1][2]).starts_with("  ▸ main"));
    let opened = view(TREE, 90, "b/api\nb/api/main\n", pins);
    assert_eq!(opened.positions, "b/api\0\x31\0b/api/main\0\x32\0");
    assert_eq!(opened.rows.len(), 7);
    assert!(plain(&opened.rows[1][2]).contains("±1"));
    assert!(!plain(&opened.rows[0][2]).contains('×'));
    let live = &opened.rows[2];
    assert_eq!(&live[3..], ["/m", "", "", "b/api|b/api/main", "", "b/api"]);
    assert!(!opened.title.contains("State"));
    assert!(plain(&live[2]).starts_with("    × ✻ Test"));
    assert!(!live[2].contains("48;"));
    let query = view(TREE, 90, "*", pins);
    assert_eq!(query.rows, opened.rows);
    assert!(query.positions.is_empty());
    let blocked: Vec<_> = query
        .rows
        .iter()
        .filter(|r| r[2].contains("blocked"))
        .map(|r| r[1].as_str())
        .collect();
    assert_eq!(blocked, ["p1"]);
}

#[test]
fn session_titles_align_with_and_without_a_logo() {
    let rows = format!("{TREE}s\tp5\t\t/m\t\t\t\t\t2\ts\tShell\t\tpaused\t\t\t\t\t\0");
    for (logos, marks) in [
        ("", ["✻", "⬡", "✦"]),
        ("font", ["\u{fc001}", "\u{fc002}", "\u{fc003}"]),
    ] {
        let opened = run(&rows, 90, "*", "", None, logos);
        assert_eq!(opened.rows.len(), 8);
        for (row, (glyph, mark, title, tool, state)) in opened.rows[3..].iter().zip([
            ("×", marks[0], "Test", "Claude", "blocked"),
            ("✓", marks[1], "Ship", "Codex", "done"),
            ("◐", marks[2], "Run", "Agy", "working"),
            ("○", " ", "Wait", "", "idle"),
            ("·", " ", "Shell", "", "unknown"),
        ]) {
            let display = plain(&row[2]);
            let visible: String = display.chars().take(90).collect();
            assert!(visible.starts_with(&format!("    {glyph} {mark} {title}")));
            assert!(!visible.contains(state));
            assert!(display.contains(tool) && display.contains(state));
        }
        assert!(opened.rows[7][2].contains("paused"));
    }
}

#[test]
fn kitty_logos_keep_their_image_ids_and_title_alignment() {
    let image = "\u{10eeee}\u{305}\u{305}\u{10eeee}\u{305}\u{30d}";
    let opened = run(TREE, 90, "*", "", None, "kitty");
    for (row, (id, title, search)) in opened.rows[3..].iter().zip([
        (1, "Test", "Claude blocked"),
        (2, "Ship", "Codex done"),
        (3, "Run", "Agy working"),
        (0, "Wait", "idle"),
    ]) {
        if id != 0 {
            assert!(row[2].contains(&format!("\x1b[38;2;18;52;{id}m{image}\x1b[0m")));
        }
        let display = plain(&row[2]);
        assert_eq!(display.split_once(title).unwrap().0.width(), 9);
        assert!(display.ends_with(search));
    }
    let narrow = run(TREE, 3, "*", "", None, "kitty");
    assert!(plain(&narrow.rows[3][2]).starts_with("× ✻"));
    let saved = run(SAVED, 17, "", "", None, "kitty");
    let display = plain(&saved.rows[0][2]);
    assert!(display.starts_with(&format!("↺ {image} 漢")));
    assert!(display.contains("Codex-regular saved resume"));
}

#[test]
fn long_profiles_leave_room_for_owner_and_stay_searchable() {
    let row = "r\tfile\t\t/m\tprivate\t\t\t\t0\ts\t✻ Task\t\tresume\t\t\t2m\tmaximum-plan-with-a-very-long-name\torg/service/a-very-deeply-nested-folder/with-spaces\0";
    let result = view(row, 117, "", "");
    assert!(result.title.contains("Owner"));
    let text = plain(&result.rows[0][2]);
    assert!(text.contains("maximum-pla…  org"));
    assert!(text.contains("maximum-plan-with-a-very-long-name"));
    assert!(!text.contains("private"));
}

#[test]
fn next_opens_only_missing_ancestors_and_cycles_by_urgency_then_pin_order() {
    let second_repo = TREE
        .split_once('\0')
        .unwrap()
        .1
        .replace("b/api", "z/ui")
        .replace("p1", "-z1")
        .replace("p2", "z2");
    let rows = format!("{TREE}{second_repo}");
    let pick = |id, open| run(&rows, 90, open, "z/ui\n", Some(id), "");
    let first = pick("", "other\nz/ui");
    assert_eq!(first.open, "other\nz/ui\nz/ui/main\n");
    assert_eq!(first.next, "3");
    assert_eq!(first.rows[2][1], "-z1");
    let second = pick("-z1", &first.open);
    assert_eq!(second.open, "other\nz/ui\nz/ui/main\nb/api\nb/api/main\n");
    assert_eq!(second.next, "10");
    assert_eq!(second.rows[9][1], "p1");
    assert_eq!(pick("p1", &second.open).next, "4");
    assert_eq!(pick("z2", &second.open).next, "11");
    assert_eq!(pick("p2", &second.open).next, "3");
    assert_eq!(run(SAVED, 90, "", "", Some(""), "").next, "");
    let filtered = run(TREE, 90, "*", "", Some("p1"), "");
    assert_eq!(filtered.next, "");
    assert_eq!(filtered.open, "*");
}

#[test]
fn flat_pins_move_only_checkouts_and_never_reorder_sessions() {
    let rows = concat!(
        "c\t/b\t\t/b\t\t\t\t\t0\tr\tbee\tdev\t+ new\t\t\t\t\tb/bee/dev\0",
        "c\t/a\t\t/a\t\t\t\t\t0\tr\tace\tmain\t+ new\t\t\t\t\ta/ace/main\0",
        "s\t1\t\t/b\t\t\t\t\t0\ts\tOne\t\tdone\t\t\t\t\tb/bee/dev\0",
        "s\t2\t\t/a\t\t\t\t\t0\ts\tTwo\t\tidle\t\t\t\t\ta/ace/main\0",
        "s\t3\t\t/b\t\t\t\t\t0\ts\tThree\t\tworking\t\t\t\t\tb/bee/dev\0",
    );
    let flat = view(rows, 72, "", "a/ace\n");
    let order: Vec<_> = flat.rows.iter().map(|r| r[1].as_str()).collect();
    assert_eq!(order, ["/a", "/b", "1", "2", "3"]);
    assert!(plain(&flat.rows[0][2]).starts_with("  ace ★ · main"));
    assert!(flat.rows[1..].iter().all(|r| !r[2].contains('★')));
}

#[test]
fn here_clips_at_graphemes_keeps_search_terms_and_hides_private_fields() {
    for width in [1, 17, 80] {
        let here = view(SAVED, width, "", "");
        let row = &here.rows[0];
        assert_eq!(&row[..2], ["x", "thread"]);
        assert_eq!(&row[3..], ["/src", "codex-regular", "", "", "", ""]);
        let display = plain(&row[2]);
        assert_eq!(here.title.width(), usize::from(width));
        assert!(!here.title.contains("Owner") && !here.title.contains("Path"));
        assert!(!here.title.contains("State"));
        for hidden in ["●", "/src", "thread", "\r"] {
            assert!(!display.contains(hidden));
        }
        assert!(!row[2].contains("\x1b[2J"));
        let (visible, search) = display.split_once("Codex-regular").unwrap();
        assert_eq!(visible.width(), usize::from(width) + 8);
        assert!(visible.starts_with(if width < 3 { "↺" } else { "↺ ⬡" }));
        assert!(!visible.contains("saved"));
        assert!(search.contains("saved") && search.contains("resume"));
        assert!(display.contains("漢👩‍💻évery long title"));
        if width == 17 {
            assert!(display.starts_with("↺ ⬡ 漢👩‍💻évery lo…        "));
        }
        if width == 80 {
            assert!(display.contains("2h  regular"));
        }
    }
}
