use rusqlite::{params, Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

/// Max chars sent to the UI for text previews. Full content stays in SQLite.
pub const PREVIEW_MAX_CHARS: usize = 200;

/// Soft cap for how many rows a list/search IPC response returns.
pub const DISPLAY_LIMIT: i64 = 150;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardEntry {
    pub id: i64,
    pub content: String,
    pub content_type: String,
    pub created_at: String,
    pub pinned: bool,
    pub content_hash: String,
    /// True when `content` is a preview stub (text truncated or image blob omitted).
    #[serde(default)]
    pub truncated: bool,
    /// True when list preview is redacted (password / card / banking); paste still uses full value.
    #[serde(default)]
    pub sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub launch_at_login: bool,
    pub show_images: bool,
    pub max_history: i64,
    pub window_position: String,
    pub window_width: i64,
    pub window_height: i64,
    pub hotkey: String,
    pub watch_downloads: bool,
}

pub const DEFAULT_HOTKEY: &str = "ctrl+`";
/// Previous default — conflicts with macOS “cycle windows of front app”.
pub const LEGACY_DEFAULT_HOTKEY: &str = "cmd+`";

impl Default for Settings {
    fn default() -> Self {
        Self {
            launch_at_login: false,
            show_images: true,
            max_history: 10000,
            window_position: "cursor".to_string(),
            window_width: 420,
            window_height: 560,
            hotkey: DEFAULT_HOTKEY.to_string(),
            watch_downloads: true,
        }
    }
}

pub struct Database {
    pub conn: Mutex<Connection>,
}

/// Turn free-form user input into a safe FTS5 MATCH expression.
///
/// FTS5 treats `/`, `.`, `"`, and boolean keywords (`AND`/`OR`/`NOT`) as
/// syntax — raw `query + "*"` blows up on paths like `/idobkin` and leaves
/// the UI stuck on the previous unfiltered list. We keep alphanumeric
/// (plus `_`) tokens, quote them, and apply a prefix `*` to each so typing
/// mid-phrase still works.
fn build_fts_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}\"*", t.replace('"', "\"\"")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

impl Database {
    pub fn new() -> SqlResult<Self> {
        let db_path = Self::db_path();
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).ok();
        }

        let conn = Connection::open(&db_path)?;
        Self::apply_speed_pragmas(&conn);
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_tables()?;
        Ok(db)
    }

    /// WAL lets the UI read while the polling thread writes; NORMAL sync is
    /// safe for local app data and much faster than the FULL default.
    fn apply_speed_pragmas(conn: &Connection) {
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA temp_store = MEMORY;
             PRAGMA mmap_size = 67108864;",
        );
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
            "            CREATE TABLE IF NOT EXISTS clipboard_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL,
                content_type TEXT NOT NULL DEFAULT 'text',
                created_at TEXT NOT NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL,
                thumbnail TEXT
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

        // Migrate existing DBs that predate the thumbnail column.
        let _ = conn.execute(
            "ALTER TABLE clipboard_entries ADD COLUMN thumbnail TEXT",
            [],
        );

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
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["hotkey", &defaults.hotkey],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            params!["watch_downloads", defaults.watch_downloads.to_string()],
        )?;

        // Migrate installs that still use Cmd+` (steals macOS window-cycle).
        let current_hotkey: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'hotkey'",
                [],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| defaults.hotkey.clone());
        if current_hotkey == LEGACY_DEFAULT_HOTKEY {
            conn.execute(
                "UPDATE settings SET value = ?1 WHERE key = 'hotkey'",
                params![DEFAULT_HOTKEY],
            )?;
        }

        Ok(())
    }

    pub fn insert_entry(
        &self,
        content: &str,
        content_type: &str,
        content_hash: &str,
        thumbnail: Option<&str>,
    ) -> SqlResult<i64> {
        self.insert_entry_with_clock(
            content,
            content_type,
            content_hash,
            thumbnail,
            &crate::effects::SystemClock,
        )
    }

    pub fn insert_entry_with_clock<C: crate::effects::Clock>(
        &self,
        content: &str,
        content_type: &str,
        content_hash: &str,
        thumbnail: Option<&str>,
        clock: &C,
    ) -> SqlResult<i64> {
        let conn = self.conn.lock().unwrap();
        let now = clock.now_rfc3339();
        conn.execute(
            "INSERT INTO clipboard_entries (content, content_type, created_at, pinned, content_hash, thumbnail)
             VALUES (?1, ?2, ?3, 0, ?4, ?5)",
            params![content, content_type, now, content_hash, thumbnail],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn has_hash(&self, content_hash: &str) -> SqlResult<bool> {
        let conn = self.conn.lock().unwrap();
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM clipboard_entries WHERE content_hash = ?1",
            params![content_hash],
            |row| row.get(0),
        )?;
        Ok(n > 0)
    }

    /// Build missing image thumbnails from stored full PNGs (best-effort, capped).
    pub fn backfill_thumbnails(&self, max: usize) -> usize {
        let rows: Vec<(i64, String)> = {
            let conn = self.conn.lock().unwrap();
            let mut stmt = match conn.prepare(
                "SELECT id, content FROM clipboard_entries
                 WHERE content_type = 'image'
                   AND (thumbnail IS NULL OR thumbnail = '')
                 ORDER BY id DESC
                 LIMIT ?1",
            ) {
                Ok(s) => s,
                Err(_) => return 0,
            };
            stmt.query_map(params![max as i64], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .ok()
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
        };

        let mut done = 0;
        for (id, content) in rows {
            if let Ok((w, h, rgba)) = crate::image_util::data_uri_to_rgba(&content) {
                if let Ok(thumb) = crate::image_util::make_thumbnail_data_uri(w, h, &rgba) {
                    let conn = self.conn.lock().unwrap();
                    if conn
                        .execute(
                            "UPDATE clipboard_entries SET thumbnail = ?1 WHERE id = ?2",
                            params![thumb, id],
                        )
                        .is_ok()
                    {
                        done += 1;
                    }
                }
            }
        }
        done
    }

    /// Lightweight change detector for the UI (avoids shipping full rows).
    pub fn latest_entry_id(&self) -> SqlResult<Option<i64>> {
        let conn = self.conn.lock().unwrap();
        let id = conn
            .query_row(
                "SELECT id FROM clipboard_entries ORDER BY id DESC LIMIT 1",
                [],
                |row| row.get::<_, i64>(0),
            )
            .ok();
        Ok(id)
    }

    pub fn get_entry(&self, id: i64) -> SqlResult<Option<ClipboardEntry>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, content, content_type, created_at, pinned, content_hash, thumbnail
             FROM clipboard_entries WHERE id = ?1",
        )?;
        let mut rows = stmt.query_map(params![id], map_full_entry)?;
        match rows.next() {
            Some(Ok(e)) => Ok(Some(e)),
            Some(Err(e)) => Err(e),
            None => Ok(None),
        }
    }

    fn map_preview_entry(row: &rusqlite::Row<'_>) -> SqlResult<ClipboardEntry> {
        let content_type: String = row.get(2)?;
        let raw: String = row.get(1)?;
        let thumbnail: Option<String> = row.get(6)?;
        let (content, truncated, sensitive) =
            preview_content(&content_type, &raw, thumbnail.as_deref());
        Ok(ClipboardEntry {
            id: row.get(0)?,
            content,
            content_type,
            created_at: row.get(3)?,
            pinned: row.get::<_, i32>(4)? != 0,
            content_hash: row.get(5)?,
            truncated,
            sensitive,
        })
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
        let limit = limit.clamp(1, DISPLAY_LIMIT);
        // Pinned first, then by recency
        let mut stmt = conn.prepare(
            "SELECT id, content, content_type, created_at, pinned, content_hash, thumbnail
             FROM clipboard_entries
             ORDER BY pinned DESC, id DESC
             LIMIT ?1",
        )?;
        let entries = stmt
            .query_map(params![limit], Self::map_preview_entry)?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(entries)
    }

    pub fn search_entries(&self, query: &str, limit: i64) -> SqlResult<Vec<ClipboardEntry>> {
        let Some(fts_query) = build_fts_query(query) else {
            return Ok(Vec::new());
        };
        let conn = self.conn.lock().unwrap();
        let limit = limit.clamp(1, DISPLAY_LIMIT);
        let mut stmt = conn.prepare(
            "SELECT e.id, e.content, e.content_type, e.created_at, e.pinned, e.content_hash, e.thumbnail
             FROM clipboard_entries e
             JOIN clipboard_fts f ON e.id = f.rowid
             WHERE clipboard_fts MATCH ?1
               AND e.content_type = 'text'
             ORDER BY e.pinned DESC, e.id DESC
             LIMIT ?2",
        )?;
        let entries = stmt
            .query_map(params![fts_query, limit], Self::map_preview_entry)?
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
            hotkey: get("hotkey", DEFAULT_HOTKEY),
            watch_downloads: get("watch_downloads", "true") == "true",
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

fn map_full_entry(row: &rusqlite::Row<'_>) -> SqlResult<ClipboardEntry> {
    let mut content: String = row.get(1)?;
    let content_type: String = row.get(2)?;
    let thumbnail: Option<String> = row.get(6)?;
    if content_type == "image" {
        if let Ok(uri) =
            crate::clipboard::pasteable_image_data_uri(&content, thumbnail.as_deref())
        {
            content = uri;
        }
    }
    Ok(ClipboardEntry {
        id: row.get(0)?,
        content,
        content_type,
        created_at: row.get(3)?,
        pinned: row.get::<_, i32>(4)? != 0,
        content_hash: row.get(5)?,
        truncated: false,
        sensitive: false,
    })
}

fn preview_content(
    content_type: &str,
    raw: &str,
    thumbnail: Option<&str>,
) -> (String, bool, bool) {
    if content_type == "image" {
        if let Some(thumb) = thumbnail.filter(|t| !t.is_empty()) {
            return (thumb.to_string(), true, false);
        }
        return (String::new(), true, false);
    }

    if let Some(kind) = crate::redact::classify_sensitive(raw) {
        return (crate::redact::redact_preview(raw, kind), true, true);
    }

    if raw.chars().count() > PREVIEW_MAX_CHARS {
        let preview: String = raw.chars().take(PREVIEW_MAX_CHARS).collect();
        return (preview, true, false);
    }
    (raw.to_string(), false, false)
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
        assert_eq!(s.hotkey, DEFAULT_HOTKEY);
        assert!(s.watch_downloads);
    }

    #[test]
    fn hotkey_setting_persists() {
        let db = test_db();
        db.set_setting("hotkey", "cmd+shift+v").unwrap();
        assert_eq!(db.get_settings().unwrap().hotkey, "cmd+shift+v");
    }

    #[test]
    fn migrates_legacy_cmd_backtick_default() {
        let db = test_db();
        db.set_setting("hotkey", LEGACY_DEFAULT_HOTKEY).unwrap();
        db.init_tables().unwrap();
        assert_eq!(db.get_settings().unwrap().hotkey, DEFAULT_HOTKEY);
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
        let id = db.insert_entry("hello world", "text", "hash1", None).unwrap();
        assert!(id > 0);

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].content, "hello world");
        assert_eq!(entries[0].content_type, "text");
        assert!(!entries[0].pinned);
    }

    #[test]
    fn has_hash_detects_inserted_row() {
        let db = test_db();
        assert!(!db.has_hash("hash1").unwrap());
        db.insert_entry("hello world", "text", "hash1", None).unwrap();
        assert!(db.has_hash("hash1").unwrap());
        assert!(!db.has_hash("hash2").unwrap());
    }

    #[test]
    fn entries_ordered_newest_first() {
        let db = test_db();
        db.insert_entry("first", "text", "h1", None).unwrap();
        db.insert_entry("second", "text", "h2", None).unwrap();
        db.insert_entry("third", "text", "h3", None).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries[0].content, "third");
        assert_eq!(entries[1].content, "second");
        assert_eq!(entries[2].content, "first");
    }

    #[test]
    fn get_entries_respects_limit() {
        let db = test_db();
        for i in 0..10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i), None).unwrap();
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
        db.insert_entry("a", "text", "hash_a", None).unwrap();
        db.insert_entry("b", "text", "hash_b", None).unwrap();
        assert_eq!(db.latest_hash().unwrap(), Some("hash_b".to_string()));
    }

    // ── Delete ──────────────────────────────────────────────────────

    #[test]
    fn delete_entry_removes_it() {
        let db = test_db();
        let id = db.insert_entry("to delete", "text", "hd", None).unwrap();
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
        let id = db.insert_entry("pin me", "text", "hp", None).unwrap();

        let pinned = db.toggle_pin(id).unwrap();
        assert!(pinned);

        let pinned = db.toggle_pin(id).unwrap();
        assert!(!pinned);
    }

    #[test]
    fn pinned_entries_appear_first() {
        let db = test_db();
        let id1 = db.insert_entry("old", "text", "h1", None).unwrap();
        db.insert_entry("new", "text", "h2", None).unwrap();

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
        db.insert_entry("the quick brown fox", "text", "h1", None).unwrap();
        db.insert_entry("lazy dog sleeps", "text", "h2", None).unwrap();
        db.insert_entry("quick silver", "text", "h3", None).unwrap();

        let results = db.search_entries("quick", 100).unwrap();
        assert_eq!(results.len(), 2);
        assert!(results.iter().all(|e| e.content.contains("quick")));
    }

    #[test]
    fn search_prefix_matching() {
        let db = test_db();
        db.insert_entry("programming in rust", "text", "h1", None).unwrap();
        db.insert_entry("rustic cabin", "text", "h2", None).unwrap();

        let results = db.search_entries("rust", 100).unwrap();
        assert_eq!(results.len(), 2); // "rust" prefix matches "rust" and "rustic"
    }

    #[test]
    fn search_no_match_returns_empty() {
        let db = test_db();
        db.insert_entry("hello world", "text", "h1", None).unwrap();

        let results = db.search_entries("zzzzz", 100).unwrap();
        assert_eq!(results.len(), 0);
    }

    #[test]
    fn search_fts_stays_consistent_after_delete() {
        let db = test_db();
        let id = db.insert_entry("unique searchable term", "text", "h1", None).unwrap();
        assert_eq!(db.search_entries("searchable", 100).unwrap().len(), 1);

        db.delete_entry(id).unwrap();
        assert_eq!(db.search_entries("searchable", 100).unwrap().len(), 0);
    }

    #[test]
    fn build_fts_query_strips_path_punctuation() {
        assert_eq!(build_fts_query("/idobkin").as_deref(), Some("\"idobkin\"*"));
        assert_eq!(
            build_fts_query("github.com/idobkin").as_deref(),
            Some("\"github\"* \"com\"* \"idobkin\"*")
        );
        assert_eq!(build_fts_query("   ///   ").as_deref(), None);
        assert_eq!(build_fts_query("AND OR").as_deref(), Some("\"AND\"* \"OR\"*"));
    }

    #[test]
    fn search_accepts_leading_slash_and_dots() {
        let db = test_db();
        db.insert_entry("user /idobkin on github", "text", "h1", None)
            .unwrap();
        db.insert_entry("unrelated Synonyms", "text", "h2", None)
            .unwrap();
        db.insert_entry("visit https://github.com/idobkin/repo", "text", "h3", None)
            .unwrap();

        let slash = db.search_entries("/idobkin", 100).unwrap();
        assert_eq!(slash.len(), 2);
        assert!(slash.iter().all(|e| e.content.contains("idobkin")));

        let dotted = db.search_entries("github.com", 100).unwrap();
        assert_eq!(dotted.len(), 1);
        assert!(dotted[0].content.contains("github.com"));

        // Must not error (FTS syntax) — punctuation-only → empty.
        assert!(db.search_entries("///", 100).unwrap().is_empty());
        assert!(db.search_entries("AND", 100).unwrap().is_empty());
    }

    // ── Trim ────────────────────────────────────────────────────────

    #[test]
    fn trim_keeps_max_entries() {
        let db = test_db();
        for i in 0..10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i), None).unwrap();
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
        let pinned_id = db.insert_entry("keep me", "text", "h0", None).unwrap();
        db.toggle_pin(pinned_id).unwrap();

        for i in 1..=10 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i), None).unwrap();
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
        db.insert_entry("a", "text", "h1", None).unwrap();
        db.insert_entry("b", "text", "h2", None).unwrap();

        db.trim_entries(500).unwrap();
        assert_eq!(db.get_entries(100).unwrap().len(), 2);
    }

    // ── Clear All ───────────────────────────────────────────────────

    #[test]
    fn clear_all_removes_everything() {
        let db = test_db();
        for i in 0..5 {
            db.insert_entry(&format!("item {}", i), "text", &format!("h{}", i), None).unwrap();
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

        assert!(s.watch_downloads);
        db.set_setting("watch_downloads", "false").unwrap();
        let s = db.get_settings().unwrap();
        assert!(!s.watch_downloads);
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
    fn list_entries_omit_image_blobs() {
        let db = test_db();
        let blob = format!("data:image/png;base64,{}", "A".repeat(5000));
        db.insert_entry(&blob, "image", "himg", None).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].truncated);
        assert!(entries[0].content.is_empty());
        assert!(entries[0].content.len() < blob.len());
    }

    #[test]
    fn list_entries_return_thumbnail_preview() {
        let db = test_db();
        let blob = format!("data:image/png;base64,{}", "A".repeat(5000));
        let thumb = "data:image/png;base64,thumbdata";
        db.insert_entry(&blob, "image", "himg2", Some(thumb)).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries[0].content, thumb);
        assert!(entries[0].truncated);
        let full = db.get_entry(entries[0].id).unwrap().unwrap();
        assert_eq!(full.content, blob);
    }

    #[test]
    fn list_shows_thumb_for_stub_image_entry() {
        // Oversized-PNG path stores "[image WxH]" + thumbnail — list must still
        // expose a data URI so the UI can render a preview.
        let db = test_db();
        let thumb = "data:image/png;base64,stubthumb";
        db.insert_entry("[image 2800x1600]", "image", "hstub", Some(thumb))
            .unwrap();

        let entries = db.get_entries(10).unwrap();
        assert_eq!(entries[0].content, thumb);
        assert!(entries[0].truncated);
        assert_eq!(entries[0].content_type, "image");
        let full = db.get_entry(entries[0].id).unwrap().unwrap();
        assert!(
            full.content.starts_with("data:image/png;base64,"),
            "paste/drag must get a PNG URI, not the stub; got {:?}",
            &full.content[..full.content.len().min(48)]
        );
    }

    #[test]
    fn search_entries_excludes_images() {
        let db = test_db();
        db.insert_entry("findme text", "text", "ht1", None).unwrap();
        db.insert_entry(
            "data:image/png;base64,findme",
            "image",
            "hi1",
            Some("data:image/png;base64,thumb"),
        )
        .unwrap();

        let hits = db.search_entries("findme", 50).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].content_type, "text");
    }

    #[test]
    fn list_entries_truncate_long_text() {
        let db = test_db();
        let long = "x".repeat(PREVIEW_MAX_CHARS + 50);
        db.insert_entry(&long, "text", "hlong", None).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert!(entries[0].truncated);
        assert_eq!(entries[0].content.chars().count(), PREVIEW_MAX_CHARS);
    }

    #[test]
    fn get_entry_returns_full_content() {
        let db = test_db();
        let blob = format!("data:image/png;base64,{}", "B".repeat(2000));
        let id = db.insert_entry(&blob, "image", "hfull", None).unwrap();

        let full = db.get_entry(id).unwrap().unwrap();
        assert!(!full.truncated);
        assert_eq!(full.content, blob);
    }

    #[test]
    fn list_redacts_sensitive_card_but_keeps_full() {
        let db = test_db();
        let card = "4111111111111111";
        let id = db.insert_entry(card, "text", "hcard", None).unwrap();
        let list = db.get_entries(10).unwrap();
        assert!(list[0].sensitive);
        assert!(list[0].content.contains("••••"));
        assert!(!list[0].content.contains(card));
        let full = db.get_entry(id).unwrap().unwrap();
        assert_eq!(full.content, card);
        assert!(!full.sensitive);
    }

    #[test]
    fn insert_different_content_types() {
        let db = test_db();
        db.insert_entry("plain text", "text", "h1", None).unwrap();
        db.insert_entry("data:image/png;base64,abc", "image", "h2", None).unwrap();
        db.insert_entry("/usr/local/bin", "file", "h3", None).unwrap();

        let entries = db.get_entries(100).unwrap();
        assert_eq!(entries.len(), 3);

        let types: Vec<&str> = entries.iter().map(|e| e.content_type.as_str()).collect();
        assert!(types.contains(&"text"));
        assert!(types.contains(&"image"));
        assert!(types.contains(&"file"));
    }

    #[test]
    fn insert_entry_with_clock_uses_injected_timestamp() {
        use crate::effects::test_fakes::FakeClock;

        let db = test_db();
        let clock = FakeClock::new("2026-12-30T15:30:00+00:00", 0);
        let id = db
            .insert_entry_with_clock("deterministic", "text", "h-clk", None, &clock)
            .unwrap();
        let entry = db.get_entry(id).unwrap().unwrap();
        assert_eq!(entry.created_at, "2026-12-30T15:30:00+00:00");
    }
}
