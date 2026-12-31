//! Version and tables of the saved session index.

use crate::accounts::profile_tool;
use anyhow::Result;
use rusqlite::Connection;

// Raise this when the tables or the parsed text change. The next refresh then
// builds a new index.
const VERSION: i64 = 1;

pub(crate) fn current(db: &Connection) -> Result<bool> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version != VERSION {
        return Ok(false);
    }
    // An index can have account IDs from before they all had the form TOOL-NAME.
    // To build it again is faster than to move each session to its new ID.
    let mut ids =
        db.prepare("SELECT DISTINCT substr(key,1,instr(key||':',':')-1) FROM parts WHERE key<>''")?;
    for id in ids.query_map([], |r| r.get::<_, String>(0))? {
        if profile_tool(&id?).is_none() {
            return Ok(false);
        }
    }
    Ok(true)
}

pub(crate) fn create(db: &Connection) -> Result<()> {
    db.pragma_update(None, "user_version", VERSION)?;
    db.execute_batch("
        CREATE TABLE IF NOT EXISTS parts (
          source TEXT PRIMARY KEY, key TEXT, mark TEXT, time INTEGER, pos INTEGER, edge TEXT, data BLOB);
        CREATE INDEX IF NOT EXISTS split ON parts(key);
        CREATE TABLE IF NOT EXISTS sessions (
          key TEXT PRIMARY KEY, tool TEXT, profile TEXT, id TEXT, cwd TEXT, name TEXT, time INTEGER, path TEXT);
        CREATE TABLE IF NOT EXISTS messages (
          key TEXT, at INTEGER, role TEXT, text TEXT, UNIQUE(key,at));
        CREATE VIRTUAL TABLE IF NOT EXISTS docs USING fts5(text,content=messages,prefix='2 3');
        INSERT INTO docs(docs,rank) VALUES('secure-delete',1);
        CREATE TRIGGER IF NOT EXISTS add_message AFTER INSERT ON messages BEGIN
          INSERT INTO docs(rowid,text) VALUES(new.rowid,new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS drop_message AFTER DELETE ON messages BEGIN
          INSERT INTO docs(docs,rowid,text) VALUES('delete',old.rowid,old.text);
        END;")?;
    Ok(())
}

// Upgrade existing search caches in place. Replacing the schema would discard
// unrelated Prompt Insights feedback. Old helpers write INSERT OR REPLACE,
// which normally skips the delete trigger on the displaced session.
pub(super) fn prepare_titles(db: &Connection) -> Result<()> {
    if db.table_exists(None, "titles")? {
        return Ok(());
    }
    db.execute_batch(
        "CREATE VIRTUAL TABLE titles USING fts5(name,content=sessions,prefix='2 3',columnsize=0);
         INSERT INTO titles(titles,rank) VALUES('secure-delete',1);
         INSERT INTO titles(titles) VALUES('rebuild');
         CREATE TRIGGER title_replace BEFORE INSERT ON sessions BEGIN
           INSERT INTO titles(titles,rowid,name)
             SELECT 'delete',rowid,name FROM sessions WHERE key=new.key;
         END;
         CREATE TRIGGER title_insert AFTER INSERT ON sessions BEGIN
           INSERT INTO titles(rowid,name) VALUES(new.rowid,new.name);
         END;
         CREATE TRIGGER title_update AFTER UPDATE OF name ON sessions WHEN old.name IS NOT new.name BEGIN
           INSERT INTO titles(titles,rowid,name) VALUES('delete',old.rowid,old.name);
           INSERT INTO titles(rowid,name) VALUES(new.rowid,new.name);
         END;
         CREATE TRIGGER title_delete AFTER DELETE ON sessions BEGIN
           INSERT INTO titles(titles,rowid,name) VALUES('delete',old.rowid,old.name);
         END;",
    )?;
    Ok(())
}
