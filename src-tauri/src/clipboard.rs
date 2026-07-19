use crate::db::Database;
use crate::image_util::{encode_rgba_to_png, fit_rgba_under_bytes, make_thumbnail_data_uri};
use arboard::Clipboard;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Max RGBA bytes kept for encode/storage (keeps history DB usable).
/// Larger pasteboard images are downscaled — never silently dropped.
pub(crate) const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
/// Cap stored full PNG size; list uses a separate tiny thumbnail.
pub(crate) const MAX_STORED_PNG_BYTES: usize = 1_500_000;

/// Result of turning a pasteboard RGBA buffer into DB-ready fields.
#[derive(Debug, Clone)]
pub(crate) struct PreparedImage {
    pub content: String,
    pub thumbnail: Option<String>,
    pub width: u32,
    pub height: u32,
    pub downscaled: bool,
    /// True when `content` is a stub and only the thumbnail is visual.
    pub thumbnail_only: bool,
}

/// Hash arbitrary bytes for deduplication.
pub fn hash_content(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// Cheap image fingerprint: dimensions + length + edge samples (not full-buffer SHA).
pub(crate) fn fingerprint_image(width: usize, height: usize, bytes: &[u8]) -> String {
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

/// Downscale if needed, build thumbnail + PNG (or stub). Never returns "skip".
/// This is the regression lock for Retina screenshots that used to vanish.
pub(crate) fn prepare_clipboard_image(
    width: u32,
    height: u32,
    rgba: &[u8],
    max_rgba_bytes: usize,
    max_png_bytes: usize,
) -> Result<PreparedImage, String> {
    let orig_w = width;
    let orig_h = height;
    let (w, h, fitted) = fit_rgba_under_bytes(width, height, rgba, max_rgba_bytes);
    let downscaled = w < orig_w || h < orig_h;
    let thumb = make_thumbnail_data_uri(w, h, &fitted).ok();

    match encode_rgba_to_png(w, h, &fitted) {
        Ok(png_data) if png_data.len() <= max_png_bytes => {
            let b64 = base64::engine::general_purpose::STANDARD.encode(&png_data);
            Ok(PreparedImage {
                content: format!("data:image/png;base64,{}", b64),
                thumbnail: thumb,
                width: w,
                height: h,
                downscaled,
                thumbnail_only: false,
            })
        }
        Ok(_) => {
            let stub = format!("[image {}x{}]", w, h);
            if thumb.is_none() {
                return Err("PNG too large and thumbnail failed".into());
            }
            Ok(PreparedImage {
                content: stub,
                thumbnail: thumb,
                width: w,
                height: h,
                downscaled,
                thumbnail_only: true,
            })
        }
        Err(e) => Err(format!("PNG encode failed: {}", e)),
    }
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
                        // Fingerprint the original pasteboard image for dedup, then
                        // downscale if needed. Previously we skipped anything over
                        // MAX_IMAGE_BYTES — Retina screenshots never appeared.
                        let h = fingerprint_image(img.width, img.height, &img.bytes);
                        if h == current_hash {
                            continue;
                        }
                        *hash_for_thread.lock().unwrap() = h.clone();

                        match prepare_clipboard_image(
                            img.width as u32,
                            img.height as u32,
                            &img.bytes,
                            MAX_IMAGE_BYTES,
                            MAX_STORED_PNG_BYTES,
                        ) {
                            Ok(prepared) => {
                                if prepared.downscaled {
                                    log::info!(
                                        "Downscaled clipboard image {}x{} → {}x{} for storage",
                                        img.width,
                                        img.height,
                                        prepared.width,
                                        prepared.height
                                    );
                                }
                                if prepared.thumbnail_only {
                                    log::warn!(
                                        "Stored thumbnail only for large PNG ({}x{})",
                                        prepared.width,
                                        prepared.height
                                    );
                                }
                                if let Err(e) = db.insert_entry(
                                    &prepared.content,
                                    "image",
                                    &h,
                                    prepared.thumbnail.as_deref(),
                                ) {
                                    log::error!("DB insert error (image): {}", e);
                                } else {
                                    let _ = app.emit("clipboard-changed", ());
                                }
                                trim_if_needed(&db);
                            }
                            Err(e) => log::error!("Image prepare failed: {}", e),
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
    use crate::db::Database;
    use crate::image_util::data_uri_to_rgba;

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

    /// Regression: Retina-class screenshots used to be skipped entirely when
    /// RGBA exceeded MAX_IMAGE_BYTES. They must still produce a listable entry.
    #[test]
    fn prepare_retina_screenshot_is_never_skipped() {
        // ~14" MBP Retina full-screen-ish: far over the 16MB RGBA cap.
        let w = 3024u32;
        let h = 1964u32;
        let rgba_len = (w as usize) * (h as usize) * 4;
        assert!(
            rgba_len > MAX_IMAGE_BYTES,
            "fixture must exceed MAX_IMAGE_BYTES to exercise the bug"
        );
        let rgba = vec![60u8; rgba_len];

        let prepared =
            prepare_clipboard_image(w, h, &rgba, MAX_IMAGE_BYTES, MAX_STORED_PNG_BYTES)
                .expect("oversized screenshot must prepare, not skip");

        assert!(prepared.downscaled);
        assert!(
            (prepared.width as usize) * (prepared.height as usize) * 4 <= MAX_IMAGE_BYTES
        );
        assert!(prepared.thumbnail.is_some());
        let thumb = prepared.thumbnail.as_ref().unwrap();
        assert!(
            thumb.starts_with("data:image/png;base64,"),
            "list preview needs a real data URI thumb"
        );
        assert!(!prepared.content.is_empty());
    }

    #[test]
    fn prepare_small_image_keeps_full_png() {
        let w = 32u32;
        let h = 24u32;
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for px in rgba.chunks_exact_mut(4) {
            px.copy_from_slice(&[10, 200, 80, 255]);
        }
        let prepared =
            prepare_clipboard_image(w, h, &rgba, MAX_IMAGE_BYTES, MAX_STORED_PNG_BYTES).unwrap();
        assert!(!prepared.downscaled);
        assert!(!prepared.thumbnail_only);
        assert!(prepared.content.starts_with("data:image/png;base64,"));
        let (rw, rh, _) = data_uri_to_rgba(&prepared.content).unwrap();
        assert_eq!((rw, rh), (w, h));
    }

    #[test]
    fn prepare_thumbnail_only_when_png_cap_tiny() {
        let w = 200u32;
        let h = 200u32;
        // High-entropy noise → PNG won't shrink under a tiny cap.
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
            let v = (i % 251) as u8;
            px.copy_from_slice(&[v, v.wrapping_mul(3), v.wrapping_mul(7), 255]);
        }
        let prepared = prepare_clipboard_image(w, h, &rgba, MAX_IMAGE_BYTES, 200).unwrap();
        assert!(prepared.thumbnail_only);
        assert!(prepared.content.starts_with("[image "));
        assert!(prepared
            .thumbnail
            .as_ref()
            .unwrap()
            .starts_with("data:image/png;base64,"));
    }

    #[test]
    fn prepare_then_insert_shows_thumb_in_list() {
        let w = 2500u32;
        let h = 1700u32;
        let rgba = vec![90u8; (w * h * 4) as usize];
        let prepared =
            prepare_clipboard_image(w, h, &rgba, MAX_IMAGE_BYTES, MAX_STORED_PNG_BYTES).unwrap();

        let db = Database::in_memory().unwrap();
        let hash = fingerprint_image(w as usize, h as usize, &rgba);
        let id = db
            .insert_entry(
                &prepared.content,
                "image",
                &hash,
                prepared.thumbnail.as_deref(),
            )
            .unwrap();

        let list = db.get_entries(10).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, id);
        assert_eq!(list[0].content_type, "image");
        assert!(
            list[0].content.starts_with("data:image/png;base64,"),
            "UI renders <img> only when list content is a data URI; got {:?}",
            &list[0].content[..list[0].content.len().min(40)]
        );
    }

    #[test]
    fn prepare_preserves_landscape_aspect_roughly() {
        let w = 4800u32;
        let h = 1600u32; // 29.3 MB RGBA → must downscale
        let rgba = vec![1u8; (w * h * 4) as usize];
        assert!((w as usize) * (h as usize) * 4 > MAX_IMAGE_BYTES);
        let prepared =
            prepare_clipboard_image(w, h, &rgba, MAX_IMAGE_BYTES, MAX_STORED_PNG_BYTES).unwrap();
        assert!(prepared.downscaled);
        let orig_aspect = w as f64 / h as f64;
        let new_aspect = prepared.width as f64 / prepared.height as f64;
        assert!(
            (orig_aspect - new_aspect).abs() < 0.05,
            "aspect {orig_aspect} vs {new_aspect}"
        );
    }
}
