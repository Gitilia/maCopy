//! Watch ~/Downloads and insert finished files into clipboard history.
//!
//! Only files that appear *after* the watcher starts are ingested — existing
//! clutter in Downloads is left alone.

use crate::clipboard::{hash_content, prepare_clipboard_image, MAX_IMAGE_BYTES, MAX_STORED_PNG_BYTES};
use crate::db::Database;
use crate::effects::{Clock, SystemClock};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const STABLE_FOR_MS: u64 = 900;
const POLL_EVERY: Duration = Duration::from_millis(1000);
const MAX_READ_BYTES: u64 = 40 * 1024 * 1024;

const INCOMPLETE_SUFFIXES: &[&str] = &[
    ".download",
    ".crdownload",
    ".part",
    ".partial",
    ".tmp",
    ".temp",
];

/// True for in-progress browser downloads, junk, and hidden files.
pub fn skip_download_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('.') {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    if lower == "desktop.ini" || lower == "thumbs.db" {
        return true;
    }
    INCOMPLETE_SUFFIXES.iter().any(|s| lower.ends_with(s))
}

pub fn is_png_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("png"))
        .unwrap_or(false)
}

pub fn downloads_dir() -> Option<PathBuf> {
    dirs::download_dir().or_else(|| dirs::home_dir().map(|h| h.join("Downloads")))
}

/// Content hash for a finished download (path + size + mtime).
pub fn download_hash(path: &Path, size: u64, mtime_secs: u64) -> String {
    hash_content(format!("{}:{size}:{mtime_secs}", path.display()).as_bytes())
}

/// Pure stability/debounce state machine driven by an explicit `Clock`.
pub struct DownloadTracker {
    known: HashSet<PathBuf>,
    pending: HashMap<PathBuf, (u64, u64)>,
}

impl DownloadTracker {
    pub fn new(initial_known: HashSet<PathBuf>) -> Self {
        Self {
            known: initial_known,
            pending: HashMap::new(),
        }
    }

    /// Process one directory listing snapshot and return newly stabilized `(path, size, mtime_secs)`.
    pub fn poll_step<C: Clock>(
        &mut self,
        entries: &[(PathBuf, u64, u64)],
        clock: &C,
    ) -> Vec<(PathBuf, u64, u64)> {
        let now_ms = clock.monotonic_ms();
        let mut alive: HashSet<PathBuf> = HashSet::with_capacity(entries.len());
        let mut ready: Vec<(PathBuf, u64, u64)> = Vec::new();

        for (path, size, mtime) in entries {
            alive.insert(path.clone());
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy())
                .unwrap_or_default();
            if skip_download_name(&name) || *size == 0 || self.known.contains(path) {
                continue;
            }
            match self.pending.get(path) {
                Some((old_size, since_ms))
                    if *old_size == *size && now_ms.saturating_sub(*since_ms) >= STABLE_FOR_MS =>
                {
                    self.pending.remove(path);
                    self.known.insert(path.clone());
                    ready.push((path.clone(), *size, *mtime));
                }
                Some((old_size, _)) if *old_size == *size => {}
                _ => {
                    self.pending.insert(path.clone(), (*size, now_ms));
                }
            }
        }

        self.known.retain(|p| alive.contains(p));
        self.pending
            .retain(|p, _| alive.contains(p) && !self.known.contains(p));
        ready
    }
}

pub fn start_polling(
    app: AppHandle,
    db: Arc<Database>,
    paused: Arc<AtomicBool>,
    enabled: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let Some(dir) = downloads_dir() else {
            log::warn!("Downloads folder not found; watcher idle");
            return;
        };

        let clock = SystemClock;
        let mut tracker = DownloadTracker::new(snapshot_paths(&dir));

        loop {
            std::thread::sleep(POLL_EVERY);
            if paused.load(Ordering::Relaxed) || !enabled.load(Ordering::Relaxed) {
                continue;
            }
            if !dir.is_dir() {
                continue;
            }

            let Ok(read_dir) = std::fs::read_dir(&dir) else {
                continue;
            };

            let mut snapshot: Vec<(PathBuf, u64, u64)> = Vec::new();
            for ent in read_dir.flatten() {
                let path = ent.path();
                let Ok(meta) = ent.metadata() else {
                    continue;
                };
                if !meta.is_file() {
                    continue;
                }
                snapshot.push((path, meta.len(), mtime_secs(&meta)));
            }

            for (path, size, mtime) in tracker.poll_step(&snapshot, &clock) {
                match ingest_download(&db, &path, size, mtime) {
                    Ok(true) => {
                        let _ = app.emit("clipboard-changed", ());
                    }
                    Ok(false) => {}
                    Err(e) => log::warn!("Downloads ingest {}: {}", path.display(), e),
                }
            }
        }
    });
}

fn snapshot_paths(dir: &Path) -> HashSet<PathBuf> {
    let mut out = HashSet::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for ent in entries.flatten() {
            out.insert(ent.path());
        }
    }
    out
}

fn mtime_secs(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn ingest_download(db: &Database, path: &Path, size: u64, mtime: u64) -> Result<bool, String> {
    let hash = download_hash(path, size, mtime);
    if db.has_hash(&hash).unwrap_or(false) {
        return Ok(false);
    }

    if is_png_path(path) && size <= MAX_READ_BYTES {
        if let Ok(bytes) = std::fs::read(path) {
            if let Ok((w, h, rgba)) = crate::image_util::decode_png_rgba(&bytes) {
                let prepared = prepare_clipboard_image(
                    w,
                    h,
                    &rgba,
                    MAX_IMAGE_BYTES,
                    MAX_STORED_PNG_BYTES,
                )?;
                db.insert_entry(
                    &prepared.content,
                    "image",
                    &hash,
                    prepared.thumbnail.as_deref(),
                )
                .map_err(|e| e.to_string())?;
                return Ok(true);
            }
        }
    }

    let abs = path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned();
    db.insert_entry(&abs, "file", &hash, None)
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;

    #[test]
    fn skips_hidden_and_incomplete() {
        assert!(skip_download_name(".DS_Store"));
        assert!(skip_download_name("foo.crdownload"));
        assert!(skip_download_name("Safari.dmg.download"));
        assert!(skip_download_name("x.part"));
        assert!(skip_download_name("x.tmp"));
        assert!(skip_download_name("desktop.ini"));
        assert!(!skip_download_name("photo.png"));
        assert!(!skip_download_name("Report.pdf"));
        assert!(!skip_download_name("Screenshot 2026-10-03.png"));
    }

    #[test]
    fn png_extension_is_case_insensitive() {
        assert!(is_png_path(Path::new("/tmp/a.PNG")));
        assert!(is_png_path(Path::new("/tmp/a.png")));
        assert!(!is_png_path(Path::new("/tmp/a.jpg")));
        assert!(!is_png_path(Path::new("/tmp/a")));
    }

    #[test]
    fn download_hash_changes_with_mtime() {
        let p = Path::new("/tmp/a.png");
        assert_ne!(download_hash(p, 10, 1), download_hash(p, 10, 2));
        assert_eq!(download_hash(p, 10, 1), download_hash(p, 10, 1));
    }

    #[test]
    fn ingest_png_as_image_and_other_as_file() {
        let db = Database::in_memory().unwrap();
        let dir = std::env::temp_dir().join(format!("macopy-dl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let png_path = dir.join("shot.png");
        let rgba = vec![255u8, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255];
        let png = crate::image_util::encode_rgba_to_png(2, 2, &rgba).unwrap();
        std::fs::write(&png_path, &png).unwrap();

        let pdf_path = dir.join("notes.pdf");
        std::fs::write(&pdf_path, b"%PDF-fake").unwrap();

        assert!(ingest_download(&db, &png_path, png.len() as u64, 1).unwrap());
        assert!(ingest_download(&db, &pdf_path, 9, 1).unwrap());
        // Same file+mtime is a no-op.
        assert!(!ingest_download(&db, &pdf_path, 9, 1).unwrap());

        let rows = db.get_entries(10).unwrap();
        assert_eq!(rows.len(), 2);
        let img = rows.iter().find(|e| e.content_type == "image").unwrap();
        assert!(img.content.starts_with("data:image/png;base64,") || img.content.is_empty());
        let file = rows.iter().find(|e| e.content_type == "file").unwrap();
        assert!(file.content.contains("notes.pdf"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tracker_debounces_downloads_using_fake_clock() {
        use crate::effects::test_fakes::FakeClock;

        let baseline = PathBuf::from("/Downloads/old.pdf");
        let fresh = PathBuf::from("/Downloads/report.pdf");
        let mut tracker = DownloadTracker::new([baseline.clone()].into_iter().collect());
        let clock = FakeClock::new("2026-12-30T12:00:00Z", 1_000);

        // Baseline file is ignored; new file enters pending.
        let snap1 = vec![(baseline.clone(), 100, 1), (fresh.clone(), 50, 2)];
        assert!(tracker.poll_step(&snap1, &clock).is_empty());

        // Still growing resets the 900ms stability timer.
        clock.advance_ms(600);
        let snap2 = vec![(baseline.clone(), 100, 1), (fresh.clone(), 120, 2)];
        assert!(tracker.poll_step(&snap2, &clock).is_empty());

        // Only 500ms at new size -> still pending.
        clock.advance_ms(500);
        assert!(tracker.poll_step(&snap2, &clock).is_empty());

        // Reaching 900ms at stable size emits once and marks known.
        clock.advance_ms(400);
        let ready = tracker.poll_step(&snap2, &clock);
        assert_eq!(ready, vec![(fresh.clone(), 120, 2)]);

        // Subsequent poll does not re-emit known file.
        clock.advance_ms(2_000);
        assert!(tracker.poll_step(&snap2, &clock).is_empty());
    }
}
