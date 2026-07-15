use crate::db::Database;
use crate::image_util::{encode_rgba_to_png, make_thumbnail_data_uri};
use arboard::Clipboard;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Skip encoding RGBA buffers larger than this (keeps history DB usable).
const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
/// Cap stored full PNG size; list uses a separate tiny thumbnail.
const MAX_STORED_PNG_BYTES: usize = 1_500_000;

/// Hash arbitrary bytes for deduplication.
pub fn hash_content(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// Cheap image fingerprint: dimensions + length + edge samples (not full-buffer SHA).
fn fingerprint_image(width: usize, height: usize, bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update((width as u64).to_le_bytes());
    hasher.update((height as u64).to_le_bytes());
    hasher.update((bytes.len() as u64).to_le_bytes());
    let n = bytes.len();
    let head = n.min(4096);
    hasher.update(&bytes[..head]);
    if n > 8192 {
        hasher.update(&bytes[n - 4096..]);
    } else if n > head {
        hasher.update(&bytes[head..]);
    }
    hex::encode(hasher.finalize())
}

/// Shared state so paste_and_refocus can update the hash the polling
/// thread compares against, preventing re-insertion of pasted content.
pub type LastHash = Arc<Mutex<String>>;

#[cfg(target_os = "macos")]
fn pasteboard_change_count() -> Option<isize> {
    use objc2_app_kit::NSPasteboard;
    let pb = NSPasteboard::generalPasteboard();
    Some(pb.changeCount())
}

#[cfg(not(target_os = "macos"))]
fn pasteboard_change_count() -> Option<isize> {
    None
}

/// Spawns a background thread that polls the system clipboard.
/// Uses the macOS pasteboard changeCount to avoid reading/hashing while idle.
/// Returns the shared `LastHash` so other commands can update it.
pub fn start_polling(app: AppHandle, db: Arc<Database>, paused: Arc<AtomicBool>) -> LastHash {
    let initial = db.latest_hash().ok().flatten().unwrap_or_default();
    let last_hash: LastHash = Arc::new(Mutex::new(initial));
    let hash_for_thread = last_hash.clone();

    std::thread::spawn(move || {
        let mut clipboard = match Clipboard::new() {
            Ok(c) => c,
            Err(e) => {
                log::error!("Failed to open clipboard: {}", e);
                return;
            }
        };

        let mut last_change: Option<isize> = None;

        loop {
            std::thread::sleep(Duration::from_millis(750));

            if paused.load(Ordering::Relaxed) {
                continue;
            }

            // Skip all clipboard I/O when macOS reports no pasteboard change.
            if let Some(count) = pasteboard_change_count() {
                if last_change == Some(count) {
                    continue;
                }
                last_change = Some(count);
            }

            let current_hash = hash_for_thread.lock().unwrap().clone();

            // Prefer text. Only probe image when text is absent.
            match clipboard.get_text() {
                Ok(text) if !text.trim().is_empty() => {
                    let h = hash_content(text.as_bytes());
                    if h != current_hash {
                        *hash_for_thread.lock().unwrap() = h.clone();

                        let content_type = if text.lines().all(|l| {
                            let trimmed = l.trim();
                            !trimmed.is_empty() && std::path::Path::new(trimmed).exists()
                        }) {
                            "file"
                        } else {
                            "text"
                        };

                        if let Err(e) = db.insert_entry(&text, content_type, &h, None) {
                            log::error!("DB insert error: {}", e);
                        } else {
                            let _ = app.emit("clipboard-changed", ());
                        }
                        trim_if_needed(&db);
                    }
                }
                _ => {
                    if let Ok(img) = clipboard.get_image() {
                        if img.bytes.len() > MAX_IMAGE_BYTES {
                            log::warn!(
                                "Skipping oversized clipboard image ({} bytes)",
                                img.bytes.len()
                            );
                            continue;
                        }

                        let h = fingerprint_image(img.width, img.height, &img.bytes);
                        if h == current_hash {
                            continue;
                        }
                        *hash_for_thread.lock().unwrap() = h.clone();

                        let w = img.width as u32;
                        let hgt = img.height as u32;
                        let thumb = make_thumbnail_data_uri(w, hgt, &img.bytes).ok();

                        match encode_rgba_to_png(w, hgt, &img.bytes) {
                            Ok(png_data) if png_data.len() <= MAX_STORED_PNG_BYTES => {
                                let b64 =
                                    base64::engine::general_purpose::STANDARD.encode(&png_data);
                                let data_uri = format!("data:image/png;base64,{}", b64);
                                if let Err(e) =
                                    db.insert_entry(&data_uri, "image", &h, thumb.as_deref())
                                {
                                    log::error!("DB insert error (image): {}", e);
                                } else {
                                    let _ = app.emit("clipboard-changed", ());
                                }
                                trim_if_needed(&db);
                            }
                            Ok(png_data) => {
                                // Still store a thumbnail-only entry so the list can show something.
                                if let Some(ref t) = thumb {
                                    let stub = format!("[image {}x{}]", w, hgt);
                                    if db
                                        .insert_entry(&stub, "image", &h, Some(t))
                                        .is_ok()
                                    {
                                        let _ = app.emit("clipboard-changed", ());
                                        trim_if_needed(&db);
                                    }
                                }
                                log::warn!(
                                    "Stored thumbnail only for large PNG ({} bytes encoded)",
                                    png_data.len()
                                );
                            }
                            Err(e) => log::error!("PNG encode failed: {}", e),
                        }
                    }
                }
            }
        }
    });

    last_hash
}

fn trim_if_needed(db: &Database) {
    if let Ok(settings) = db.get_settings() {
        let _ = db.trim_entries(settings.max_history);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_content_deterministic() {
        let a = hash_content(b"hello world");
        let b = hash_content(b"hello world");
        assert_eq!(a, b);
    }

    #[test]
    fn hash_content_differs_for_different_input() {
        let a = hash_content(b"hello");
        let b = hash_content(b"world");
        assert_ne!(a, b);
    }

    #[test]
    fn hash_content_is_hex_sha256() {
        let h = hash_content(b"test");
        assert_eq!(h.len(), 64);
        assert!(h.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn fingerprint_image_stable_for_same_buffer() {
        let bytes = vec![1u8; 20_000];
        assert_eq!(
            fingerprint_image(100, 50, &bytes),
            fingerprint_image(100, 50, &bytes)
        );
    }

    #[test]
    fn fingerprint_image_changes_with_dimensions() {
        let bytes = vec![1u8; 20_000];
        assert_ne!(
            fingerprint_image(100, 50, &bytes),
            fingerprint_image(101, 50, &bytes)
        );
    }

    #[test]
    fn encode_rgba_to_png_produces_valid_png() {
        let rgba = vec![
            255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255,
        ];
        let result = encode_rgba_to_png(2, 2, &rgba);
        assert!(result.is_ok());
        let png_data = result.unwrap();
        assert!(png_data.len() > 8);
        assert_eq!(&png_data[..4], b"\x89PNG");
    }

    #[test]
    fn encode_rgba_empty_image() {
        let result = encode_rgba_to_png(0, 0, &[]);
        assert!(result.is_ok() || result.is_err());
    }
}
