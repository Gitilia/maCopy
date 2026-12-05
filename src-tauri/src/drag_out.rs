//! Turn a history entry into a real file path so macOS can drag it to other apps.

use crate::db::ClipboardEntry;
use crate::image_util::{data_uri_to_rgba, encode_rgba_to_png};
use std::path::{Path, PathBuf};

const TEXT_DRAG_MAX: usize = 2 * 1024 * 1024;

/// Directories from which `"file"` history entries are allowed to be dragged out.
/// Prevents dragging arbitrary sensitive files (e.g. `~/.ssh`, `/etc`, `~/Library`).
pub fn allowed_drag_dirs() -> Vec<PathBuf> {
    let mut dirs_list = Vec::new();
    let candidates = [
        crate::downloads::downloads_dir(),
        dirs::desktop_dir(),
        dirs::document_dir(),
        dirs::picture_dir(),
        dirs::video_dir(),
        dirs::audio_dir(),
        dirs::public_dir(),
    ];
    for dir in candidates.into_iter().flatten() {
        if !dirs_list.contains(&dir) {
            dirs_list.push(dir);
        }
    }
    dirs_list
}

/// Resolve a file we can hand to the OS drag session.
pub fn materialize_drag_path(entry: &ClipboardEntry) -> Result<PathBuf, String> {
    materialize_drag_path_in(entry, &allowed_drag_dirs())
}

pub(crate) fn materialize_drag_path_in(
    entry: &ClipboardEntry,
    allowed_dirs: &[PathBuf],
) -> Result<PathBuf, String> {
    match entry.content_type.as_str() {
        "file" => existing_file_path_in(&entry.content, allowed_dirs),
        "image" => write_image_temp(entry.id, &entry.content),
        _ => write_text_temp(entry.id, &entry.content),
    }
}

fn existing_file_path_in(content: &str, allowed_dirs: &[PathBuf]) -> Result<PathBuf, String> {
    let canon_allowed: Vec<PathBuf> = allowed_dirs
        .iter()
        .filter_map(|d| std::fs::canonicalize(d).ok())
        .collect();

    let mut saw_disallowed = false;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let p = PathBuf::from(trimmed);
        let Ok(meta) = std::fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            saw_disallowed = true;
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        let Ok(canon) = std::fs::canonicalize(&p) else {
            continue;
        };
        if canon_allowed.iter().any(|dir| canon.starts_with(dir)) {
            return Ok(canon);
        }
        saw_disallowed = true;
    }

    if saw_disallowed {
        Err("file is outside allowed drag directories".into())
    } else {
        Err("file no longer exists".into())
    }
}

fn write_image_temp(id: i64, content: &str) -> Result<PathBuf, String> {
    let uri = crate::clipboard::pasteable_image_data_uri(content, None)?;
    let (w, h, rgba) = data_uri_to_rgba(&uri)?;
    let png = encode_rgba_to_png(w, h, &rgba).map_err(|e| e.to_string())?;
    let path = temp_dir().join(format!("macopy-{id}.png"));
    std::fs::write(&path, png).map_err(|e| e.to_string())?;
    Ok(path)
}

fn write_text_temp(id: i64, content: &str) -> Result<PathBuf, String> {
    if content.len() > TEXT_DRAG_MAX {
        return Err("text too large to drag as a file".into());
    }
    let path = temp_dir().join(format!("macopy-{id}.txt"));
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(path)
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("macopy-drag");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// Small PNG for the drag cursor. Never reads huge downloads into memory.
pub fn drag_preview_bytes(path: &Path) -> Vec<u8> {
    const MAX: u64 = 1_500_000;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Vec::new();
    }
    match std::fs::metadata(path) {
        Ok(m) if m.len() > 0 && m.len() <= MAX => std::fs::read(path).unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// NSImage rejects empty buffers — 1×1 PNG when we have no thumbnail.
pub fn drag_preview_or_placeholder(path: &Path) -> Vec<u8> {
    let bytes = drag_preview_bytes(path);
    if !bytes.is_empty() {
        return bytes;
    }
    crate::image_util::encode_rgba_to_png(1, 1, &[160, 160, 160, 255]).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image_util::encode_rgba_to_png;
    use base64::Engine;

    fn entry(kind: &str, content: &str) -> ClipboardEntry {
        ClipboardEntry {
            id: 42,
            content: content.to_string(),
            content_type: kind.to_string(),
            created_at: "now".into(),
            pinned: false,
            content_hash: "h".into(),
            truncated: false,
            sensitive: false,
        }
    }

    #[test]
    fn file_entry_uses_existing_path_in_allowed_dir() {
        let dir = std::env::temp_dir().join(format!("macopy-drag-src-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("hello.pdf");
        std::fs::write(&src, b"pdf").unwrap();
        let path = materialize_drag_path_in(&entry("file", src.to_str().unwrap()), &[dir.clone()])
            .unwrap();
        assert_eq!(path, std::fs::canonicalize(&src).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_entry_outside_allowed_dirs_is_rejected() {
        let base = std::env::temp_dir().join(format!("macopy-drag-deny-{}", std::process::id()));
        let allowed = base.join("Downloads");
        let secret_dir = base.join(".ssh");
        std::fs::create_dir_all(&allowed).unwrap();
        std::fs::create_dir_all(&secret_dir).unwrap();
        let secret_key = secret_dir.join("id_ed25519");
        std::fs::write(&secret_key, b"PRIVATE KEY").unwrap();

        let err = materialize_drag_path_in(
            &entry("file", secret_key.to_str().unwrap()),
            &[allowed],
        )
        .unwrap_err();
        assert!(err.contains("outside allowed drag directories"), "got: {err}");

        // Default allowlist also rejects temp/non-allowlisted paths.
        let err_default =
            materialize_drag_path(&entry("file", secret_key.to_str().unwrap())).unwrap_err();
        assert!(
            err_default.contains("outside allowed drag directories"),
            "got: {err_default}"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn file_entry_symlink_inside_allowed_dir_is_rejected() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("macopy-drag-sym-{}", std::process::id()));
        let allowed = base.join("Downloads");
        let secret_dir = base.join(".ssh");
        std::fs::create_dir_all(&allowed).unwrap();
        std::fs::create_dir_all(&secret_dir).unwrap();
        let secret_key = secret_dir.join("id_ed25519");
        std::fs::write(&secret_key, b"PRIVATE KEY").unwrap();

        let link = allowed.join("innocent.txt");
        symlink(&secret_key, &link).unwrap();

        let err = materialize_drag_path_in(&entry("file", link.to_str().unwrap()), &[allowed])
            .unwrap_err();
        assert!(err.contains("outside allowed drag directories"), "got: {err}");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn text_entry_with_existing_path_drags_as_temp_txt_not_source_file() {
        let dir = std::env::temp_dir().join(format!("macopy-drag-txtpath-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let secret = dir.join("id_ed25519");
        std::fs::write(&secret, b"SECRET KEY MATERIAL").unwrap();
        let path_str = secret.to_str().unwrap();

        let mut e = entry("text", path_str);
        e.id = 43;
        let dragged = materialize_drag_path(&e).unwrap();
        assert_ne!(dragged, secret);
        assert!(dragged.ends_with("macopy-43.txt"));
        assert_eq!(std::fs::read_to_string(&dragged).unwrap(), path_str);

        let _ = std::fs::remove_file(&dragged);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_file_errors() {
        let err = materialize_drag_path(&entry("file", "/tmp/macopy-no-such-file-xyz")).unwrap_err();
        assert!(err.contains("no longer exists"));
    }

    #[test]
    fn image_entry_writes_png() {
        let rgba = vec![10u8, 20, 30, 255];
        let png = encode_rgba_to_png(1, 1, &rgba).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
        let uri = format!("data:image/png;base64,{b64}");
        let path = materialize_drag_path(&entry("image", &uri)).unwrap();
        assert!(path.ends_with("macopy-42.png"));
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[..4], b"\x89PNG");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn text_entry_writes_txt() {
        let path = materialize_drag_path(&entry("text", "hello drag")).unwrap();
        assert!(path.ends_with("macopy-42.txt"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "hello drag");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn preview_skips_non_images_and_placeholder_is_png() {
        let dir = std::env::temp_dir().join(format!("macopy-prev-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("a.pdf");
        std::fs::write(&pdf, b"%PDF").unwrap();
        assert!(drag_preview_bytes(&pdf).is_empty());
        let ph = drag_preview_or_placeholder(&pdf);
        assert!(ph.len() > 8);
        assert_eq!(&ph[..4], b"\x89PNG");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
