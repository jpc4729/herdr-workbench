use super::*;
use crate::{index, query};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

const ID: &str = "01942906-c44c-7501-90cb-a471bc665c89";
const SIX: [&str; 6] = [
    "Plan",
    "Add a test?",
    "Keep going.",
    "I can implement it.",
    "Yes!",
    "Done",
];

fn workbench(home: &Path) -> Workbench {
    let home = home.canonicalize().unwrap();
    let config = home.join("accounts/codex-default/.codex");
    Workbench::from_ids(&home, &format!("codex-default\t{}", config.display())).unwrap()
}

struct Fixture {
    home: TempDir,
    reservations: Connection,
    log: PathBuf,
    request: Value,
}

impl Fixture {
    fn new(messages: &[&str], at: usize, kind: &str) -> Self {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("accounts/codex-default/.codex/sessions");
        fs::create_dir_all(&dir).unwrap();
        let log = dir.join("part.jsonl");
        let header = json!({"type":"session_meta","payload":{"id":ID,"cwd":"/synthetic"}});
        let mut body = format!("{header}\n");
        for (i, text) in messages.iter().enumerate() {
            let ty = if i % 2 == 0 {
                "user_message"
            } else {
                "agent_message"
            };
            let row = json!({"type":"event_msg","payload":{"type":ty,"message":text}});
            body.push_str(&format!("{row}\n"));
        }
        fs::write(&log, body).unwrap();
        let mut db = Connection::open(home.path().join("index")).unwrap();
        index::refresh(&workbench(home.path()), &mut db, "main").unwrap();
        let request = db
            .query_row(
                "SELECT role,text,key,revision,turn FROM messages JOIN insight_turns USING(key,at)
             JOIN insight_sessions USING(key) WHERE at=?",
                [at],
                |r| {
                    Ok(
                        json!({"op":"assess-prepare","machine":"","kind":kind,"at":at,
                "key":r.get::<_,String>(2)?,"sessionRevision":r.get::<_,String>(3)?,
                "role":r.get::<_,String>(0)?,"turn":r.get::<_,String>(4)?,
                "anchor":query::fingerprint(r)?}),
                    )
                },
            )
            .unwrap();
        Self {
            home,
            log,
            request,
            reservations: Connection::open_in_memory().unwrap(),
        }
    }

    fn db(&self) -> Connection {
        Connection::open(self.home.path().join("index")).unwrap()
    }

    fn call(&self, req: &Value) -> Value {
        let workbench = workbench(self.home.path());
        handle(&workbench, &self.reservations, req, || Ok(self.db())).unwrap_or_else(failure)
    }

    fn prepare(&self) -> Value {
        let preview = self.call(&self.request);
        assert!(preview["reference"].is_string(), "{preview}");
        preview
    }

    fn op(&self, preview: &Value, op: &str) -> Value {
        self.call(&json!({"op":op,"reference":preview["reference"]}))
    }

    fn page(&self, preview: &Value, cursor: &Value) -> Value {
        self.call(&json!({"op":"assess-prepare","machine":"",
            "reference":preview["reference"],"cursor":cursor}))
    }

    fn first_page_again(&self, preview: &Value) -> Value {
        self.page(
            preview,
            &json!(format!("{}.0", field(preview, "reference"))),
        )
    }
}

#[test]
fn whole_turn_budgets_and_exact_pages() {
    for (kind, limit) in [("prompt", 32768), ("session", 65536)] {
        let text = "🐦".repeat(limit / 4);
        let f = Fixture::new(&[&text, "The reply"], 0, kind);
        let first = f.prepare();
        assert_eq!(first["allowed"], false);
        assert_eq!(first["included"], 1);
        assert_eq!(first["omittedAt"], 1);
        assert_eq!(first["bodyBytes"], limit);
        assert_eq!(first["omitted"], 1);
        let mut page = first.clone();
        let mut input = String::new();
        loop {
            input.push_str(field(&page, "input"));
            if page["next"].is_null() {
                break;
            }
            page = f.page(&first, &page["next"]);
            assert_eq!(page["reference"], first["reference"]);
        }
        assert_eq!(
            serde_json::from_str::<Value>(&input).unwrap()["messages"][0]["text"],
            text
        );
        assert_eq!(first["inputBytes"], input.len());
        let oversized = Fixture::new(&[&format!("{text}x")], 0, kind);
        let blocked = oversized.prepare();
        assert_eq!(blocked["included"], 0);
        assert!(field(&blocked, "gaps").contains("too large"));
    }
}

#[test]
fn context_stops_each_side_independently_and_discloses_gaps() {
    let prompt = Fixture::new(&SIX, 2, "prompt").prepare();
    assert_eq!(prompt["included"], 5);
    assert_eq!(prompt["omittedAt"], 5);
    assert!(field(&prompt, "gaps").contains("context"));
    for at in [2, 3] {
        let f = Fixture::new(&SIX, at, "session");
        let page = f.prepare();
        assert_eq!(page["included"], 6);
        assert_eq!(page["target"], if at == 2 { 2 } else { 0 });
        let input: Value = serde_json::from_str(field(&page, "input")).unwrap();
        for (i, expected) in SIX.iter().enumerate() {
            assert_eq!(input["messages"][i]["text"], *expected);
        }
        assert_eq!(page["gaps"], "");
    }
    let f = Fixture::new(
        &["First", &"x".repeat(32768), "Keep going.", "After"],
        2,
        "prompt",
    );
    let page = f.prepare();
    assert_eq!(page["included"], 2);
    assert_eq!(page["omitted"], 2);
    assert_eq!(page["omittedAt"], 1);
    assert!(field(&page, "gaps").contains("size"));
    assert!(field(&page, "reason").contains("preceding reply"));
    let f = Fixture::new(
        &[
            "First",
            &"x".repeat(20_000),
            "Implement",
            &"y".repeat(20_000),
        ],
        2,
        "prompt",
    );
    let page = f.prepare();
    assert_eq!(page["included"], 3);
    assert_eq!(page["omittedAt"], 3);
    let f = Fixture::new(&["Only"], 0, "session");
    assert!(field(&f.prepare(), "gaps").contains("missing"));
    f.db()
        .execute("UPDATE insight_sessions SET ordered=0", [])
        .unwrap();
    let page = f.prepare();
    assert!(field(&page, "gaps").contains("uncertain"));
}

#[test]
fn forged_sources_are_refused() {
    let f = Fixture::new(&SIX, 2, "prompt");
    for (name, bad) in [
        ("anchor", json!("forged")),
        ("role", json!("assistant")),
        ("provider", json!("injected")),
    ] {
        let mut req = f.request.clone();
        req[name] = bad;
        assert!(f.call(&req)["error"].is_string());
    }
}

#[test]
fn a_reference_ends_when_it_expires_or_is_cancelled() {
    let f = Fixture::new(&SIX, 0, "prompt");
    let (first, second) = (f.prepare(), f.prepare());
    f.reservations
        .execute(
            "UPDATE reservations SET expires=0 WHERE reference=?",
            [field(&first, "reference")],
        )
        .unwrap();
    assert_eq!(f.first_page_again(&first)["code"], "expired");
    assert_eq!(f.first_page_again(&first)["code"], "cancelled");
    assert_eq!(f.first_page_again(&second), second);
    for _ in 0..2 {
        assert_eq!(f.op(&second, "assess-cancel"), json!({"cancelled":true}));
        assert_eq!(f.first_page_again(&second)["code"], "cancelled");
    }
}

#[test]
fn a_raw_source_change_without_a_refresh_ends_the_preview() {
    for change in ["edit", "new part", "moved split", "unreadable", "replace"] {
        let f = Fixture::new(&SIX, 0, "prompt");
        let file = &f.log;
        let split = file.with_file_name("other.jsonl");
        if change == "moved split" {
            let other = "01942906-c44c-7501-90cb-a471bc665c90";
            let text = fs::read_to_string(file).unwrap().replace(ID, other);
            fs::write(&split, text).unwrap();
            index::refresh(&workbench(f.home.path()), &mut f.db(), "main").unwrap();
        }
        let page = f.prepare();
        match change {
            "edit" => {
                let original = file.metadata().unwrap().modified().unwrap();
                let text = fs::read_to_string(file).unwrap().replace("Plan", "Edit");
                fs::write(file, text).unwrap();
                fs::File::open(file)
                    .unwrap()
                    .set_modified(original)
                    .unwrap();
            }
            "new part" => {
                fs::copy(file, file.with_file_name("added.jsonl")).unwrap();
            }
            "moved split" => {
                let original = split.metadata().unwrap().modified().unwrap();
                fs::write(&split, fs::read(file).unwrap()).unwrap();
                fs::File::open(&split)
                    .unwrap()
                    .set_modified(original)
                    .unwrap();
            }
            "unreadable" => fs::set_permissions(file, fs::Permissions::from_mode(0o000)).unwrap(),
            _ => {
                let replacement = file.with_file_name("replacement");
                fs::copy(file, &replacement).unwrap();
                fs::rename(replacement, file).unwrap();
            }
        }
        assert_eq!(f.first_page_again(&page)["code"], "changed", "{change}");
        let count = |sql: &str| -> usize { f.db().query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(
            count("SELECT count(*) FROM insight_sessions WHERE stale=1"),
            1
        );
        if change == "moved split" {
            index::refresh(&workbench(f.home.path()), &mut f.db(), "main").unwrap();
            assert_eq!(
                count("SELECT count(*) FROM sessions"),
                1,
                "refresh must remove the previous split owner"
            );
        }
    }
}

#[test]
fn legacy_parts_with_unknown_ancestry_still_have_a_local_preview() {
    let mut f = Fixture::new(&SIX, 0, "session");
    let db = f.db();
    let encoded: Vec<u8> = db
        .query_row("SELECT data FROM parts", [], |r| r.get(0))
        .unwrap();
    let mut legacy: Value = serde_json::from_slice(&encoded).unwrap();
    for field in ["lineage", "ordered"] {
        legacy.as_object_mut().unwrap().remove(field);
    }
    for turn in legacy["turns"].as_array_mut().unwrap() {
        turn.as_object_mut().unwrap().remove("queued");
    }
    db.execute(
        "UPDATE parts SET data=?",
        [serde_json::to_vec(&legacy).unwrap()],
    )
    .unwrap();
    crate::provenance::reconcile(&db, &Default::default(), &Default::default(), "main").unwrap();
    let (revision, turn) = db
        .query_row(
            "SELECT revision,turn FROM insight_sessions JOIN insight_turns USING(key) WHERE at=0",
            [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .unwrap();
    f.request["sessionRevision"] = json!(revision);
    f.request["turn"] = json!(turn);
    assert_eq!(f.prepare()["included"], 6);
}
