use rusqlite::{params, Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardEntry {
    pub id: i64,
    pub content: String,
    pub content_type: String,
    pub created_at: String,
    pub pinned: bool,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub launch_at_login: bool,
    pub show_images: bool,
    pub max_history: i64,
    pub window_position: String,
    pub window_width: i64,
    pub window_height: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            launch_at_login: false,
            show_images: true,
            max_history: 10000,
            window_position: "cursor".to_string(),
            window_width: 420,
            window_height: 560,
        }
    }
}

pub struct Database {
    pub conn: Mutex<Connection>,
}

impl Database {
    pub fn new() -> SqlResult<Self> {
        let db_path = Self::db_path();
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).ok();
        }

        let conn = Connection::open(&db_path)?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_tables()?;
        Ok(db)
    }

    /// In-memory database for unit tests.
    #[cfg(test)]
    pub fn in_memory() -> SqlResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_tables()?;
        Ok(db)
    }

    fn db_path() -> PathBuf {
        let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
        base.join("maCopy").join("clipboard.db")
    }

    fn init_tables(&self) -> SqlResult<()> {
        let conn = self.conn.lock().unwrap();

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS clipboard_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'text',
                created_at TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_created_at ON clipboard_entries(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_content_hash ON clipboard_entries(content_hash);
            CREATE INDEX IF NOT EXISTS idx_pinned ON clipboard_entries(pinned);

            -- FTS5 virtual table for full-text search on text entries.
            -- Uses content-sync so FTS stays in lock-step with the main table.
            CREATE VIRTUAL TABLE IF NOT EXISTS clipboard_fts USING fts5(
                content,
                content=clipboard_entries,
                content_rowid=id
            );

            -- Triggers keep the FTS index consistent with the main table.
            CREATE TRIGGER IF NOT EXISTS clipboard_ai AFTER INSERT ON clipboard_entries BEGIN
                INSERT INTO clipboard_fts(rowid, content) VALUES (new.id, new.content);
            END;
            CREATE TRIGGER IF NOT EXISTS clipboard_ad AFTER DELETE ON clipboard_entries BEGIN
                INSERT INTO clipboard_fts(clipboard_fts, rowid, content) VALUES('delete', old.id, old.content);
            END;
            CREATE TRIGGER IF NOT EXISTS clipboard_au AFTER UPDATE ON clipboard_entries BEGIN
                INSERT INTO clipboard_fts(clipboard_fts, rowid, content) VALUES('delete', old.id, old.content);
                INSERT INTO clipboard_fts(rowid, content) VALUES (new.id, new.content);
            END;

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
        )?;

        // Seed default settings if absent
        let defaults = Settings::default();
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["launch_at_login", defaults.launch_at_login.to_string()],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["show_images", defaults.show_images.to_string()],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["max_history", defaults.max_history.to_string()],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["window_position", &defaults.window_position],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["window_width", defaults.window_width.to_string()],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["window_height", defaults.window_height.to_string()],
        )?;

        Ok(())
    }

    pub fn insert_entry(
        &self,
        content: &str,
        content_type: &str,
        content_hash: &str,
    ) -> SqlResult<i64> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO clipboard_entries (content, content_type, created_at, pinned, content_hash)
             VALUES (?1, ?2, ?3, 0, ?4)",
            params![content, content_type, now, content_hash],
        )?;
        Ok(conn.last_insert_rowid())
    }

    /// Check if the most recent entry already has this hash (dedup).
    pub fn latest_hash(&self) -> SqlResult<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT content_hash FROM clipboard_entries ORDER BY id DESC LIMIT 1")?;
        let hash = stmt
            .query_row([], |row| row.get::<_, String>(0))
            .ok();
        Ok(hash)
    }

    pub fn get_entries(&self, limit: i64) -> SqlResult<Vec<ClipboardEntry>> {
        let conn = self.conn.lock().unwrap();
        // Pinned first, then by recency
        let mut stmt = conn.prepare(
            "SELECT id, content, content_type, created_at, pinned, content_hash
             FROM clipboard_entries
             ORDER BY pinned DESC, id DESC
             LIMIT ?1",
        )?;
        let entries = stmt
            .query_map(params![limit], |row| {
                Ok(ClipboardEntry {
                    id: row.get(0)?,
                    content: row.get(1)?,
                    content_type: row.get(2)?,
                    created_at: row.get(3)?,
                    pinned: row.get::<_, i32>(4)? != 0,
                    content_hash: row.get(5)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(entries)
    }

    pub fn search_entries(&self, query: &str, limit: i64) -> SqlResult<Vec<ClipboardEntry>> {
        let conn = self.conn.lock().unwrap();
        // FTS5 match query — prefix search with *
        let fts_query = format!("{}*", query.replace('"', "\"\""));
        let mut stmt = conn.prepare(
            "SELECT e.id, e.content, e.content_type, e.created_at, e.pinned, e.content_hash
             FROM clipboard_entries e
             JOIN clipboard_fts f ON e.id = f.rowid
             WHERE clipboard_fts MATCH ?1
             ORDER BY e.pinned DESC, e.id DESC
             LIMIT ?2",
        )?;
        let entries = stmt
            .query_map(params![fts_query, limit], |row| {
                Ok(ClipboardEntry {
                    id: row.get(0)?,
                    content: row.get(1)?,
                    content_type: row.get(2)?,
                    created_at: row.get(3)?,
                    pinned: row.get::<_, i32>(4)? != 0,
                    content_hash: row.get(5)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(entries)
    }

    pub fn delete_entry(&self, id: i64) -> SqlResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM clipboard_entries WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn toggle_pin(&self, id: i64) -> SqlResult<bool> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE clipboard_entries SET pinned = CASE WHEN pinned = 0 THEN 1 ELSE 0 END WHERE id = ?1",
            params![id],
        )?;
        let pinned: bool = conn.query_row(
            "SELECT pinned FROM clipboard_entries WHERE id = ?1",
            params![id],
            |row| Ok(row.get::<_, i32>(0)? != 0),
        )?;
        Ok(pinned)
    }

    /// Remove oldest non-pinned entries exceeding the max limit.
    pub fn trim_entries(&self, max: i64) -> SqlResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM clipboard_entries WHERE pinned = 0 AND id NOT IN (
                SELECT id FROM clipboard_entries WHERE pinned = 0 ORDER BY id DESC LIMIT ?1
            )",
            params![max],
        )?;
        Ok(())
    }

    pub fn clear_all(&self) -> SqlResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM clipboard_entries", [])?;
        Ok(())
    }

    pub fn get_settings(&self) -> SqlResult<Settings> {
        let conn = self.conn.lock().unwrap();
        let get = |key: &str, default: &str| -> String {
            conn.query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| default.to_string())
        };
        Ok(Settings {
            launch_at_login: get("launch_at_login", "false") == "true",
            show_images: get("show_images", "true") == "true",
            max_history: get("max_history", "10000").parse().unwrap_or(10000),
            window_position: get("window_position", "cursor"),
            window_width: get("window_width", "420").parse().unwrap_or(420),
            window_height: get("window_height", "560").parse().unwrap_or(560),
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> SqlResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> Database {
        Database::in_memory().expect("in-memory DB should initialize")
    }

    // ── Schema & Init ───────────────────────────────────────────────

    #[test]
    fn init_creates_tables_and_default_settings() {
        let db = test_db();
        let s = db.get_settings().unwrap();
        assert!(!s.launch_at_login);
        assert!(s.show_images);
        assert_eq!(s.max_history, 10000);
        assert_eq!(s.window_position, "cursor");
        assert_eq!(s.window_width, 420);
        assert_eq!(s.window_height, 560);
    }

    #[test]
    fn double_init_is_idempotent() {
        let db = test_db();
        db.init_tables().unwrap();
        assert_eq!(db.get_settings().unwrap().max_history, 10000);
    }

    // ── Insert & Get ────────────────────────────────────────────────

    #[test]
    fn insert_and_get_entry() {
        let db = test_db();
        let id = db.insert_entry("hello world", "text", "hash1").unwrap();
        assert!(id > 0);

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].content, "hello world");
        assert_eq!(entries[0].content_type, "text");
        assert!(!entries[0].pinned);
    }

    #[test]
    fn entries_ordered_newest_first() {
        let db = test_db();
        db.insert_entry("first", "text", "h1").unwrap();
        db.insert_entry("second", "text", "h2").unwrap();
        db.insert_entry("third", "text", "h3").unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries[0].content, "third");
        assert_eq!(entries[1].content, "second");
        assert_eq!(entries[2].content, "first");
    }

    #[test]
    fn get_entries_respects_limit() {
        let db = test_db();
        for i in 0..10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i)).unwrap();
        }
        assert_eq!(db.get_entries(3).unwrap().len(), 3);
    }

    // ── Latest Hash (dedup) ─────────────────────────────────────────

    #[test]
    fn latest_hash_empty_db() {
        let db = test_db();
        assert_eq!(db.latest_hash().unwrap(), None);
    }

    #[test]
    fn latest_hash_returns_most_recent() {
        let db = test_db();
        db.insert_entry("a", "text", "hash_a").unwrap();
        db.insert_entry("b", "text", "hash_b").unwrap();
        assert_eq!(db.latest_hash().unwrap(), Some("hash_b".to_string()));
    }

    // ── Delete ──────────────────────────────────────────────────────

    #[test]
    fn delete_entry_removes_it() {
        let db = test_db();
        let id = db.insert_entry("to delete", "text", "hd").unwrap();
        assert_eq!(db.get_entries(100).unwrap().len(), 1);

        db.delete_entry(id).unwrap();
        assert_eq!(db.get_entries(100).unwrap().len(), 0);
    }

    #[test]
    fn delete_nonexistent_is_noop() {
        let db = test_db();
        db.delete_entry(9999).unwrap();
    }

    // ── Pin / Unpin ─────────────────────────────────────────────────

    #[test]
    fn toggle_pin_flips_state() {
        let db = test_db();
        let id = db.insert_entry("pin me", "text", "hp").unwrap();

        let pinned = db.toggle_pin(id).unwrap();
        assert!(pinned);

        let pinned = db.toggle_pin(id).unwrap();
        assert!(!pinned);
    }

    #[test]
    fn pinned_entries_appear_first() {
        let db = test_db();
        let id1 = db.insert_entry("old", "text", "h1").unwrap();
        db.insert_entry("new", "text", "h2").unwrap();

        db.toggle_pin(id1).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries[0].content, "old"); // pinned, even though older
        assert!(entries[0].pinned);
        assert_eq!(entries[1].content, "new");
    }

    // ── FTS5 Search ─────────────────────────────────────────────────

    #[test]
    fn search_finds_matching_text() {
        let db = test_db();
        db.insert_entry("the quick brown fox", "text", "h1").unwrap();
        db.insert_entry("lazy dog sleeps", "text", "h2").unwrap();
        db.insert_entry("quick silver", "text", "h3").unwrap();

        let results = db.search_entries("quick", 100).unwrap();
        assert_eq!(results.len(), 2);
        assert!(results.iter().all(|e| e.content.contains("quick")));
    }

    #[test]
    fn search_prefix_matching() {
        let db = test_db();
        db.insert_entry("programming in rust", "text", "h1").unwrap();
        db.insert_entry("rustic cabin", "text", "h2").unwrap();

        let results = db.search_entries("rust", 100).unwrap();
        assert_eq!(results.len(), 2); // "rust" prefix matches "rust" and "rustic"
    }

    #[test]
    fn search_no_match_returns_empty() {
        let db = test_db();
        db.insert_entry("hello world", "text", "h1").unwrap();

        let results = db.search_entries("zzzzz", 100).unwrap();
        assert_eq!(results.len(), 0);
    }

    #[test]
    fn search_fts_stays_consistent_after_delete() {
        let db = test_db();
        let id = db.insert_entry("unique searchable term", "text", "h1").unwrap();
        assert_eq!(db.search_entries("searchable", 100).unwrap().len(), 1);

        db.delete_entry(id).unwrap();
        assert_eq!(db.search_entries("searchable", 100).unwrap().len(), 0);
    }

    // ── Trim ────────────────────────────────────────────────────────

    #[test]
    fn trim_keeps_max_entries() {
        let db = test_db();
        for i in 0..10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i)).unwrap();
        }

        db.trim_entries(5).unwrap();
        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 5);
        // Should keep the newest 5
        assert_eq!(entries[0].content, "item 9");
    }

    #[test]
    fn trim_preserves_pinned_entries() {
        let db = test_db();
        let pinned_id = db.insert_entry("keep me", "text", "h0").unwrap();
        db.toggle_pin(pinned_id).unwrap();

        for i in 1..=10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i)).unwrap();
        }

        db.trim_entries(3).unwrap();
        let entries = db.get_entries(100).unwrap();
        // 3 non-pinned + 1 pinned = 4
        assert_eq!(entries.len(), 4);
        assert!(entries.iter().any(|e| e.content == "keep me" && e.pinned));
    }

    #[test]
    fn trim_noop_when_under_limit() {
        let db = test_db();
        db.insert_entry("a", "text", "h1").unwrap();
        db.insert_entry("b", "text", "h2").unwrap();

        db.trim_entries(500).unwrap();
        assert_eq!(db.get_entries(100).unwrap().len(), 2);
    }

    // ── Clear All ───────────────────────────────────────────────────

    #[test]
    fn clear_all_removes_everything() {
        let db = test_db();
        for i in 0..5 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i)).unwrap();
        }
        db.clear_all().unwrap();
        assert_eq!(db.get_entries(100).unwrap().len(), 0);
    }

    // ── Settings ────────────────────────────────────────────────────

    #[test]
    fn set_and_get_settings() {
        let db = test_db();

        db.set_setting("max_history", "1000").unwrap();
        let s = db.get_settings().unwrap();
        assert_eq!(s.max_history, 1000);

        db.set_setting("show_images", "false").unwrap();
        let s = db.get_settings().unwrap();
        assert!(!s.show_images);

        db.set_setting("launch_at_login", "true").unwrap();
        let s = db.get_settings().unwrap();
        assert!(s.launch_at_login);
    }

    #[test]
    fn set_setting_overwrites() {
        let db = test_db();
        db.set_setting("max_history", "100").unwrap();
        db.set_setting("max_history", "200").unwrap();
        assert_eq!(db.get_settings().unwrap().max_history, 200);
    }

    // ── Content types ───────────────────────────────────────────────

    #[test]
    fn insert_different_content_types() {
        let db = test_db();
        db.insert_entry("plain text", "text", "h1").unwrap();
        db.insert_entry("data:image/png;base64,abc", "image", "h2").unwrap();
        db.insert_entry("/usr/local/bin", "file", "h3").unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 3);

        let types: Vec<&str> = entries.iter().map(|e| e.content_type.as_str()).collect();
        assert!(types.contains(&"text"));
        assert!(types.contains(&"image"));
        assert!(types.contains(&"file"));
    }
}
