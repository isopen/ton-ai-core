use rusqlite::{params, Connection, Result};
use crate::events::Event;
use crate::permissions::{Decision, PermissionRequest};
use crate::questions::{decode_line as decode_question, encode_line as encode_question, QuestionItem, QuestionRequest};
use crate::sessions::Session;
use crate::todos::TodoItem;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    directory TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events (
    key TEXT PRIMARY KEY,
    session TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    time INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session);
CREATE TABLE IF NOT EXISTS permissions (
    id TEXT PRIMARY KEY,
    session TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT '',
    resource TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS resolved_perms (
    id TEXT PRIMARY KEY,
    decision TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT '',
    resource TEXT NOT NULL DEFAULT '',
    session TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_permissions_session ON permissions(session);
CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    session TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_questions_session ON questions(session);
CREATE TABLE IF NOT EXISTS todos (
    session TEXT NOT NULL,
    position INTEGER NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    priority TEXT NOT NULL DEFAULT 'medium',
    PRIMARY KEY (session, position)
);
CREATE TABLE IF NOT EXISTS auth (
    user TEXT NOT NULL,
    provider TEXT NOT NULL,
    key TEXT NOT NULL,
    created INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user, provider)
);
CREATE TABLE IF NOT EXISTS always_rules (
    tool TEXT NOT NULL,
    pattern TEXT NOT NULL,
    root TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tool, pattern, root)
);
CREATE TABLE IF NOT EXISTS counters (
    name TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
";

fn migrate(conn: &Connection) -> Result<()> {
    let mut columns: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(resolved_perms)")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            columns.push(row.get::<_, String>(1)?);
        }
    }
    if !columns.iter().any(|name| name == "action") {
        conn.execute_batch("ALTER TABLE resolved_perms ADD COLUMN action TEXT NOT NULL DEFAULT '';")?;
    }
    if !columns.iter().any(|name| name == "resource") {
        conn.execute_batch("ALTER TABLE resolved_perms ADD COLUMN resource TEXT NOT NULL DEFAULT '';")?;
    }
    if !columns.iter().any(|name| name == "session") {
        conn.execute_batch("ALTER TABLE resolved_perms ADD COLUMN session TEXT NOT NULL DEFAULT '';")?;
    }
    let mut always_columns: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(always_rules)")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            always_columns.push(row.get::<_, String>(1)?);
        }
    }
    if !always_columns.iter().any(|name| name == "root") {
        conn.execute_batch(
            "ALTER TABLE always_rules RENAME TO always_rules_legacy;
             CREATE TABLE always_rules (
                 tool TEXT NOT NULL,
                 pattern TEXT NOT NULL,
                 root TEXT NOT NULL DEFAULT '',
                 PRIMARY KEY (tool, pattern, root)
             );
             INSERT OR IGNORE INTO always_rules (tool, pattern, root) SELECT tool, pattern, '' FROM always_rules_legacy;
             DROP TABLE always_rules_legacy;",
        )?;
    }
    Ok(())
}


fn next_id(conn: &Connection, table: &str, col: &str, prefix: &str) -> Result<String> {
    let counter = format!("{}:{}", table, col);
    // BEGIN IMMEDIATE serializes writers. A deferred transaction reads first
    // and then fails with SQLITE_BUSY when several processes upgrade together.
    conn.execute_batch("BEGIN IMMEDIATE")?;
    let result = (|| -> Result<String> {
        let known: Option<i64> = conn
            .query_row("SELECT value FROM counters WHERE name = ?1", params![counter], |row| row.get(0))
            .ok();
        if known.is_none() {
            // Existing databases were created without a counter. Seed it once
            // from the current visible maximum; INSERT OR IGNORE makes the
            // seeding safe when two processes race.
            let sql = format!("SELECT {} FROM {} WHERE {} LIKE ?1", col, table, col);
            let mut stmt = conn.prepare(&sql)?;
            let like = format!("{}%", prefix);
            let rows = stmt.query_map(params![like], |row| row.get::<_, String>(0))?;
            let mut max: u32 = 0;
            for id in rows.flatten() {
                if let Some(n) = id.strip_prefix(prefix).and_then(|v| v.parse::<u32>().ok()) {
                    if n > max {
                        max = n;
                    }
                }
            }
            drop(stmt);
            conn.execute(
                "INSERT OR IGNORE INTO counters (name, value) VALUES (?1, ?2)",
                params![counter, max as i64],
            )?;
        }
        let value: i64 = conn.query_row(
            "UPDATE counters SET value = value + 1 WHERE name = ?1 RETURNING value",
            params![counter],
            |row| row.get(0),
        )?;
        Ok(format!("{}{:04}", prefix, value))
    })();
    match result {
        Ok(id) => {
            if let Err(error) = conn.execute_batch("COMMIT") {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(error);
            }
            Ok(id)
        }
        Err(error) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(error)
        }
    }
}

pub struct DbStore {
    conn: Connection,
}

impl DbStore {
    pub fn open(path: &str) -> Result<Self> {
        let conn = Connection::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(path) {
                let mut perms = meta.permissions();
                perms.set_mode(0o600);
                let _ = std::fs::set_permissions(path, perms);
            }
        }
        conn.busy_timeout(std::time::Duration::from_millis(5000))?;
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        Ok(DbStore { conn })
    }

    pub fn open_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        Ok(DbStore { conn })
    }

    pub fn session_exists(&self, id: &str) -> bool {
        self.conn
            .query_row("SELECT 1 FROM sessions WHERE id = ?1", params![id], |_| Ok(()))
            .is_ok()
    }

    pub fn create_session(&self, directory: &str, model: &str, now: u64) -> Result<Session> {
        let id = next_id(&self.conn, "sessions", "id", "ses_")?;
        self.conn.execute(
            "INSERT INTO sessions (id, title, directory, model, created, updated) VALUES (?1, '', ?2, ?3, ?4, ?4)",
            params![id, directory, model, now as i64],
        )?;
        Ok(Session {
            id,
            title: String::new(),
            directory: directory.to_string(),
            model: model.to_string(),
            created: now,
            updated: now,
        })
    }

    pub fn list_sessions(&self) -> Result<Vec<Session>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, title, directory, model, created, updated FROM sessions ORDER BY CAST(substr(id, instr(id, '_') + 1) AS INTEGER)",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Session {
                id: row.get(0)?,
                title: row.get(1)?,
                directory: row.get(2)?,
                model: row.get(3)?,
                created: row.get::<_, i64>(4)? as u64,
                updated: row.get::<_, i64>(5)? as u64,
            })
        })?;
        rows.collect()
    }

    pub fn rename_session(&self, id: &str, title: &str, now: u64) -> Result<bool> {
        let n = self.conn.execute(
            "UPDATE sessions SET title = ?1, updated = ?2 WHERE id = ?3",
            params![title, now as i64, id],
        )?;
        Ok(n > 0)
    }

    pub fn append_event(&self, session: &str, kind: &str, text: &str, time: u64) -> Result<Event> {
        let key = next_id(&self.conn, "events", "key", "ev_")?;
        self.conn.execute(
            "INSERT INTO events (key, session, kind, text, time) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![key, session, kind, text, time as i64],
        )?;
        self.conn.execute(
            "DELETE FROM events WHERE session = ?1 AND key NOT IN (SELECT key FROM events WHERE session = ?1 ORDER BY CAST(substr(key, instr(key, '_') + 1) AS INTEGER) DESC LIMIT 1200)",
            params![session],
        )?;
        Ok(Event { key, kind: kind.to_string(), text: text.to_string(), time })
    }

    pub fn read_events(&self, session: &str, limit: usize) -> Result<Vec<Event>> {
        let order = "CAST(substr(key, instr(key, '_') + 1) AS INTEGER)";
        let sql = if limit == 0 {
            format!("SELECT key, kind, text, time FROM events WHERE session = ?1 ORDER BY {}", order)
        } else {
            format!(
                "SELECT key, kind, text, time FROM events WHERE session = ?1 ORDER BY {} DESC LIMIT {}",
                order, limit
            )
        };
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(params![session], |row| {
            Ok(Event {
                key: row.get(0)?,
                kind: row.get(1)?,
                text: row.get(2)?,
                time: row.get::<_, i64>(3)? as u64,
            })
        })?;
        let mut out: Vec<Event> = rows.collect::<Result<Vec<_>>>()?;
        if limit > 0 {
            out.reverse();
        }
        Ok(out)
    }

    pub fn perm_request(&self, session: &str, action: &str, resource: &str) -> Result<PermissionRequest> {
        let id = next_id(&self.conn, "permissions", "id", "per_")?;
        self.conn.execute(
            "INSERT INTO permissions (id, session, action, resource) VALUES (?1, ?2, ?3, ?4)",
            params![id, session, action, resource],
        )?;
        Ok(PermissionRequest {
            id,
            session: session.to_string(),
            action: action.to_string(),
            resource: resource.to_string(),
        })
    }

    pub fn perm_list(&self, session: &str) -> Result<Vec<PermissionRequest>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session, action, resource FROM permissions WHERE session = ?1 ORDER BY CAST(substr(id, instr(id, '_') + 1) AS INTEGER)",
        )?;
        let rows = stmt.query_map(params![session], |row| {
            Ok(PermissionRequest {
                id: row.get(0)?,
                session: row.get(1)?,
                action: row.get(2)?,
                resource: row.get(3)?,
            })
        })?;
        rows.collect()
    }

    pub fn perm_reply(&self, session: &str, id: &str, decision: Decision) -> Result<bool> {
        let tx = self.conn.unchecked_transaction()?;
        let meta: Option<(String, String)> = tx
            .query_row(
                "SELECT action, resource FROM permissions WHERE session = ?1 AND id = ?2",
                params![session, id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok();
        let (action, resource) = match meta {
            Some(value) => value,
            None => return Ok(false),
        };
        tx.execute(
            "DELETE FROM permissions WHERE session = ?1 AND id = ?2",
            params![session, id],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO resolved_perms (id, decision, action, resource, session) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, decision.as_str(), action, resource, session],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn perm_delete(&self, session: &str, id: &str) -> Result<bool> {
        let n = self.conn.execute(
            "DELETE FROM permissions WHERE session = ?1 AND id = ?2",
            params![session, id],
        )?;
        Ok(n > 0)
    }

    pub fn perm_consume(&self, id: &str) -> Result<Option<Decision>> {
        let decision: Option<String> = self
            .conn
            .query_row(
                "DELETE FROM resolved_perms WHERE id = ?1 RETURNING decision",
                params![id],
                |row| row.get(0),
            )
            .ok();
        match decision.as_deref() {
            Some("once") | Some("allow") => Ok(Some(Decision::AllowOnce)),
            Some("deny") | Some("reject") => Ok(Some(Decision::Deny)),
            _ => Ok(None),
        }
    }

    pub fn perm_consume_checked(&self, session: &str, id: &str, action: &str, resource: &str) -> Result<Option<Decision>> {
        let record: Option<(String, String, String)> = self
            .conn
            .query_row(
                "SELECT decision, action, resource FROM resolved_perms WHERE id = ?1 AND session = ?2",
                params![id, session],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .ok();
        let (_decision, stored_action, stored_resource) = match record {
            Some(row) => row,
            None => return Ok(None),
        };
        if stored_action != action {
            return Ok(None);
        }
        if stored_resource != resource && stored_resource != "*" {
            return Ok(None);
        }
        self.perm_consume(id)
    }

    pub fn question_ask(&self, session: &str, items: Vec<QuestionItem>) -> Result<QuestionRequest> {
        let id = next_id(&self.conn, "questions", "id", "que_")?;
        let tmp = QuestionRequest { id: id.clone(), session: session.to_string(), items };
        let line = encode_question(&tmp);
        let body = line.splitn(3, '\t').nth(2).unwrap_or("").to_string();
        self.conn.execute(
            "INSERT INTO questions (id, session, body) VALUES (?1, ?2, ?3)",
            params![id, session, body],
        )?;
        Ok(tmp)
    }

    pub fn question_list(&self, session: &str) -> Result<Vec<QuestionRequest>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, session, body FROM questions WHERE session = ?1 ORDER BY CAST(substr(id, instr(id, '_') + 1) AS INTEGER)",
        )?;
        let rows = stmt.query_map(params![session], |row| {
            let id: String = row.get(0)?;
            let session: String = row.get(1)?;
            let body: String = row.get(2)?;
            Ok((id, session, body))
        })?;
        let mut out = Vec::new();
        for r in rows {
            let (id, session, body) = r?;
            let line = format!("{}\t{}\t{}", id, session, body);
            if let Some(req) = decode_question(&line) {
                out.push(req);
            }
        }
        Ok(out)
    }

    pub fn question_delete(&self, session: &str, id: &str) -> Result<bool> {
        let n = self.conn.execute(
            "DELETE FROM questions WHERE session = ?1 AND id = ?2",
            params![session, id],
        )?;
        Ok(n > 0)
    }

    pub fn question_reply(&self, session: &str, id: &str, answers: &[Vec<String>]) -> Result<bool> {
        let current = self.question_list(session)?;
        let req = match current.iter().find(|r| r.id == id) {
            Some(v) => v,
            None => return Ok(false),
        };
        if answers.len() != req.items.len() {
            return Ok(false);
        }
        for (a, item) in answers.iter().zip(req.items.iter()) {
            if !item.multiple && a.len() != 1 {
                return Ok(false);
            }
            for label in a {
                if !item.options.iter().any(|o| &o.label == label) {
                    return Ok(false);
                }
            }
        }
        let n = self.conn.execute(
            "DELETE FROM questions WHERE session = ?1 AND id = ?2",
            params![session, id],
        )?;
        Ok(n > 0)
    }

    pub fn todo_put(&self, session: &str, contents: Vec<(String, String, String)>) -> Result<usize> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM todos WHERE session = ?1", params![session])?;
        let n = contents.len();
        for (i, (content, status, priority)) in contents.into_iter().enumerate() {
            tx.execute(
                "INSERT INTO todos (session, position, content, status, priority) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![session, i as i64, content, status, priority],
            )?;
        }
        tx.commit()?;
        Ok(n)
    }

    pub fn todo_list(&self, session: &str) -> Result<Vec<TodoItem>> {
        let mut stmt = self.conn.prepare(
            "SELECT position, content, status, priority FROM todos WHERE session = ?1 ORDER BY position",
        )?;
        let rows = stmt.query_map(params![session], |row| {
            Ok(TodoItem {
                position: row.get::<_, i64>(0)? as u32,
                content: row.get(1)?,
                status: row.get(2)?,
                priority: row.get(3)?,
            })
        })?;
        rows.collect()
    }

    pub fn todo_done(&self, session: &str, position: u32) -> Result<bool> {
        let n = self.conn.execute(
            "UPDATE todos SET status = 'done' WHERE session = ?1 AND position = ?2",
            params![session, position as i64],
        )?;
        Ok(n > 0)
    }

    pub fn auth_set(&self, user: &str, provider: &str, key: &str, now: u64) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO auth (user, provider, key, created) VALUES (?1, ?2, ?3, ?4)",
            params![user, provider, key, now as i64],
        )?;
        Ok(())
    }

    pub fn auth_has(&self, user: &str, provider: &str) -> Result<bool> {
        let n: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM auth WHERE user = ?1 AND provider = ?2",
            params![user, provider],
            |row| row.get(0),
        )?;
        Ok(n > 0)
    }

    pub fn auth_del(&self, user: &str, provider: &str) -> Result<bool> {
        let n = self.conn.execute(
            "DELETE FROM auth WHERE user = ?1 AND provider = ?2",
            params![user, provider],
        )?;
        Ok(n > 0)
    }

    pub fn always_add(&self, tool: &str, pattern: &str, root: &str) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO always_rules (tool, pattern, root) VALUES (?1, ?2, ?3)",
            params![tool, pattern, root.trim_end_matches('/')],
        )?;
        Ok(())
    }

    pub fn always_list(&self) -> Result<Vec<(String, String, String)>> {
        let mut stmt = self.conn.prepare("SELECT tool, pattern, root FROM always_rules ORDER BY tool, pattern, root")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)))?;
        rows.collect()
    }

    pub fn always_del(&self, tool: &str, pattern: &str, root: Option<&str>) -> Result<bool> {
        let n = match root {
            Some(root) => self.conn.execute(
                "DELETE FROM always_rules WHERE tool = ?1 AND pattern = ?2 AND root = ?3",
                params![tool, pattern, root.trim_end_matches('/')],
            )?,
            None => self.conn.execute(
                "DELETE FROM always_rules WHERE tool = ?1 AND pattern = ?2",
                params![tool, pattern],
            )?,
        };
        Ok(n > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_crud() {
        let db = DbStore::open_memory().unwrap();
        let s = db.create_session("/repo", "test-model", 100).unwrap();
        assert_eq!(s.id, "ses_0001");
        assert!(db.session_exists("ses_0001"));
        assert!(!db.session_exists("ses_9999"));
        assert_eq!(db.list_sessions().unwrap().len(), 1);
        assert!(db.rename_session("ses_0001", "demo", 120).unwrap());
        assert!(!db.rename_session("ses_9999", "x", 130).unwrap());
    }

    #[test]
    fn counters_survive_reopen_and_keep_ids_unique() {
        let mut path = std::env::temp_dir();
        path.push(format!("durev-counter-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        {
            let db = DbStore::open(path.to_str().unwrap()).unwrap();
            assert_eq!(db.create_session("/r", "m", 1).unwrap().id, "ses_0001");
        }
        {
            let db = DbStore::open(path.to_str().unwrap()).unwrap();
            assert_eq!(db.create_session("/r", "m", 1).unwrap().id, "ses_0002");
            assert_eq!(db.append_event("ses_0001", "text", "x", 1).unwrap().key, "ev_0001");
        }
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn events_limit_order() {
        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        db.append_event("ses_0001", "text", "a", 1).unwrap();
        db.append_event("ses_0001", "text", "b", 2).unwrap();
        assert_eq!(db.read_events("ses_0001", 0).unwrap().len(), 2);
        let last = db.read_events("ses_0001", 1).unwrap();
        assert_eq!(last.len(), 1);
        assert_eq!(last[0].text, "b");
    }

    #[test]
    fn permissions_once() {
        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        let r = db.perm_request("ses_0001", "bash", "x").unwrap();
        assert_eq!(r.id, "per_0001");
        assert_eq!(db.perm_list("ses_0001").unwrap().len(), 1);
        assert!(db.perm_reply("ses_0001", "per_0001", Decision::AllowOnce).unwrap());
        assert!(!db.perm_reply("ses_0001", "per_0001", Decision::Deny).unwrap());
        assert_eq!(db.perm_consume("per_0001").unwrap(), Some(Decision::AllowOnce));
        assert_eq!(db.perm_consume("per_0001").unwrap(), None);
    }

    #[test]
    fn permission_consume_checks_action_and_resource() {
        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        let r = db.perm_request("ses_0001", "write", "/repo/a.txt").unwrap();
        assert!(db.perm_reply("ses_0001", &r.id, Decision::AllowOnce).unwrap());
        assert_eq!(db.perm_consume_checked("ses_0001", &r.id, "bash", "/repo/a.txt").unwrap(), None);
        assert_eq!(db.perm_consume_checked("ses_0001", &r.id, "write", "/repo/b.txt").unwrap(), None);
        assert_eq!(db.perm_consume_checked("ses_0002", &r.id, "write", "/repo/a.txt").unwrap(), None);
        assert_eq!(db.perm_consume_checked("ses_0001", &r.id, "write", "/repo/a.txt").unwrap(), Some(Decision::AllowOnce));
        assert_eq!(db.perm_consume(&r.id).unwrap(), None);
    }

    #[test]
    fn questions_validate() {
        use crate::questions::{QuestionItem, QuestionOption};
        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        let items = vec![QuestionItem {
            question: "Which one?".to_string(),
            options: vec![
                QuestionOption { label: "Alpha".to_string() },
                QuestionOption { label: "Beta".to_string() },
            ],
            multiple: false,
        }];
        let r = db.question_ask("ses_0001", items).unwrap();
        assert_eq!(r.id, "que_0001");
        assert!(!db.question_reply("ses_0001", "que_0001", &[vec!["Gamma".to_string()]]).unwrap());
        assert!(db.question_reply("ses_0001", "que_0001", &[vec!["Alpha".to_string()]]).unwrap());
        assert!(!db.question_reply("ses_0001", "que_0001", &[vec!["Alpha".to_string()]]).unwrap());
    }

    #[test]
    fn questions_support_multiple_and_commas_in_labels() {
        use crate::questions::{QuestionItem, QuestionOption};
        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        let items = vec![QuestionItem {
            question: "Which, really?".to_string(),
            options: vec![
                QuestionOption { label: "A".to_string() },
                QuestionOption { label: "B,C".to_string() },
            ],
            multiple: true,
        }];
        let asked = db.question_ask("ses_0001", items).unwrap();
        let listed = db.question_list("ses_0001").unwrap();
        assert_eq!(listed[0].items[0].options[1].label, "B,C");
        assert!(listed[0].items[0].multiple);
        assert!(db.question_reply("ses_0001", &asked.id, &[vec!["B,C".to_string()]]).unwrap());
    }

    #[test]
    fn todos_flow() {        let db = DbStore::open_memory().unwrap();
        db.create_session("/r", "m", 1).unwrap();
        let n = db.todo_put("ses_0001", vec![
            ("a".to_string(), "pending".to_string(), "medium".to_string()),
            ("b".to_string(), "pending".to_string(), "medium".to_string()),
        ]).unwrap();
        assert_eq!(n, 2);
        assert!(db.todo_done("ses_0001", 0).unwrap());
        assert_eq!(db.todo_list("ses_0001").unwrap()[0].status, "done");
        assert!(!db.todo_done("ses_0001", 9).unwrap());
    }

    #[test]
    fn auth_set_has_del() {
        let db = DbStore::open_memory().unwrap();
        assert!(!db.auth_has("u1", "zen").unwrap());
        db.auth_set("u1", "zen", "secret", 10).unwrap();
        assert!(db.auth_has("u1", "zen").unwrap());
        assert!(!db.auth_has("u1", "openrouter").unwrap());
        assert!(!db.auth_has("u2", "zen").unwrap());
        assert!(db.auth_del("u1", "zen").unwrap());
        assert!(!db.auth_has("u1", "zen").unwrap());
        assert!(!db.auth_del("u1", "zen").unwrap());
    }

    #[test]
    fn always_rules_crud() {
        let db = DbStore::open_memory().unwrap();
        db.always_add("bash", "git *", "").unwrap();
        db.always_add("bash", "git *", "/repo").unwrap();
        db.always_add("bash", "git *", "").unwrap();
        let list = db.always_list().unwrap();
        assert_eq!(list, vec![
            ("bash".to_string(), "git *".to_string(), "".to_string()),
            ("bash".to_string(), "git *".to_string(), "/repo".to_string()),
        ]);
        assert!(db.always_del("bash", "git *", Some("/repo")).unwrap());
        assert!(db.always_del("bash", "git *", None).unwrap());
        assert!(!db.always_del("bash", "git *", None).unwrap());
    }
}
