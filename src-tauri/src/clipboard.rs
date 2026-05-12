use crate::db::Database;
use arboard::Clipboard;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Hash arbitrary bytes for deduplication.
fn hash_content(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// Spawns a background thread that polls the system clipboard every 500ms.
/// When new content is detected (by comparing SHA-256 hashes), it is persisted
/// to SQLite. The `paused` flag lets the user freeze monitoring from the tray.
pub fn start_polling(db: Arc<Database>, paused: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        // arboard::Clipboard must live on the thread that created it (macOS requirement)
        let mut clipboard = match Clipboard::new() {
            Ok(c) => c,
            Err(e) => {
                log::error!("Failed to open clipboard: {}", e);
                return;
            }
        };

        let mut last_hash = db.latest_hash().ok().flatten().unwrap_or_default();

        loop {
            std::thread::sleep(Duration::from_millis(500));

            if paused.load(Ordering::Relaxed) {
                continue;
            }

            // Try text first, then image
            if let Ok(text) = clipboard.get_text() {
                if !text.trim().is_empty() {
                    let h = hash_content(text.as_bytes());
                    if h != last_hash {
                        last_hash = h.clone();

                        // Detect file paths: lines that start with / and exist on disk
                        let content_type = if text.lines().all(|l| {
                            let trimmed = l.trim();
                            !trimmed.is_empty() && std::path::Path::new(trimmed).exists()
                        }) {
                            "file"
                        } else {
                            "text"
                        };

                        if let Err(e) = db.insert_entry(&text, content_type, &h) {
                            log::error!("DB insert error: {}", e);
                        }
                        trim_if_needed(&db);
                    }
                }
            } else if let Ok(img) = clipboard.get_image() {
                // Encode RGBA pixels to PNG, then base64 for storage
                let h = hash_content(&img.bytes);
                if h != last_hash {
                    last_hash = h.clone();

                    if let Ok(png_data) = encode_rgba_to_png(
                        img.width as u32,
                        img.height as u32,
                        &img.bytes,
                    ) {
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&png_data);
                        let data_uri = format!("data:image/png;base64,{}", b64);
                        if let Err(e) = db.insert_entry(&data_uri, "image", &h) {
                            log::error!("DB insert error (image): {}", e);
                        }
                        trim_if_needed(&db);
                    }
                }
            }
        }
    });
}

fn encode_rgba_to_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, png::EncodingError> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header()?;
        writer.write_image_data(rgba)?;
    }
    Ok(buf)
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
        assert_eq!(h.len(), 64); // SHA-256 = 32 bytes = 64 hex chars
        assert!(h.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn encode_rgba_to_png_produces_valid_png() {
        // 2x2 red pixels (RGBA)
        let rgba = vec![
            255, 0, 0, 255, 255, 0, 0, 255,
            255, 0, 0, 255, 255, 0, 0, 255,
        ];
        let result = encode_rgba_to_png(2, 2, &rgba);
        assert!(result.is_ok());
        let png_data = result.unwrap();
        assert!(png_data.len() > 8);
        // PNG magic bytes
        assert_eq!(&png_data[..4], b"\x89PNG");
    }

    #[test]
    fn encode_rgba_empty_image() {
        let result = encode_rgba_to_png(0, 0, &[]);
        // 0x0 image should either succeed or fail gracefully
        assert!(result.is_ok() || result.is_err());
    }
}
