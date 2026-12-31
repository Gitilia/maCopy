mod clipboard;
mod commands;
mod db;
mod downloads;
mod drag_out;
mod effects;
mod image_util;
mod redact;

use commands::{DbState, DraggingState, LastHashState, PausedState, WatchDownloadsState};
use db::Database;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Parse a hotkey string like "cmd+`" or "ctrl+shift+v" into a Shortcut.
/// Requires at least one modifier and exactly one key.
pub fn parse_hotkey(s: &str) -> Option<Shortcut> {
    let mut mods = Modifiers::empty();
    let mut code: Option<Code> = None;

    for part in s.split('+').map(|p| p.trim().to_lowercase()) {
        match part.as_str() {
            "cmd" | "command" | "super" | "meta" => mods |= Modifiers::SUPER,
            "shift" => mods |= Modifiers::SHIFT,
            "ctrl" | "control" => mods |= Modifiers::CONTROL,
            "alt" | "option" | "opt" => mods |= Modifiers::ALT,
            key => {
                if code.is_some() {
                    return None;
                }
                code = Some(parse_key(key)?);
            }
        }
    }

    if mods.is_empty() {
        return None;
    }
    Some(Shortcut::new(Some(mods), code?))
}

fn parse_key(k: &str) -> Option<Code> {
    let code = match k {
        "`" | "~" | "backquote" | "grave" => Code::Backquote,
        "space" => Code::Space,
        "enter" | "return" => Code::Enter,
        "tab" => Code::Tab,
        "escape" | "esc" => Code::Escape,
        "up" => Code::ArrowUp,
        "down" => Code::ArrowDown,
        "left" => Code::ArrowLeft,
        "right" => Code::ArrowRight,
        "-" | "minus" => Code::Minus,
        "=" | "equal" => Code::Equal,
        "," | "comma" => Code::Comma,
        "." | "period" => Code::Period,
        "/" | "slash" => Code::Slash,
        ";" | "semicolon" => Code::Semicolon,
        "'" | "quote" => Code::Quote,
        "[" => Code::BracketLeft,
        "]" => Code::BracketRight,
        "\\" | "backslash" => Code::Backslash,
        "f1" => Code::F1,
        "f2" => Code::F2,
        "f3" => Code::F3,
        "f4" => Code::F4,
        "f5" => Code::F5,
        "f6" => Code::F6,
        "f7" => Code::F7,
        "f8" => Code::F8,
        "f9" => Code::F9,
        "f10" => Code::F10,
        "f11" => Code::F11,
        "f12" => Code::F12,
        "a" => Code::KeyA,
        "b" => Code::KeyB,
        "c" => Code::KeyC,
        "d" => Code::KeyD,
        "e" => Code::KeyE,
        "f" => Code::KeyF,
        "g" => Code::KeyG,
        "h" => Code::KeyH,
        "i" => Code::KeyI,
        "j" => Code::KeyJ,
        "k" => Code::KeyK,
        "l" => Code::KeyL,
        "m" => Code::KeyM,
        "n" => Code::KeyN,
        "o" => Code::KeyO,
        "p" => Code::KeyP,
        "q" => Code::KeyQ,
        "r" => Code::KeyR,
        "s" => Code::KeyS,
        "t" => Code::KeyT,
        "u" => Code::KeyU,
        "v" => Code::KeyV,
        "w" => Code::KeyW,
        "x" => Code::KeyX,
        "y" => Code::KeyY,
        "z" => Code::KeyZ,
        "0" => Code::Digit0,
        "1" => Code::Digit1,
        "2" => Code::Digit2,
        "3" => Code::Digit3,
        "4" => Code::Digit4,
        "5" => Code::Digit5,
        "6" => Code::Digit6,
        "7" => Code::Digit7,
        "8" => Code::Digit8,
        "9" => Code::Digit9,
        _ => return None,
    };
    Some(code)
}

/// Get the global mouse position using CoreGraphics.
/// Returns logical (x, y) in screen coordinates with origin at top-left.
#[cfg(target_os = "macos")]
fn get_mouse_position() -> Option<(f64, f64)> {
    use core_graphics::event::CGEvent;
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};

    let source = CGEventSource::new(CGEventSourceStateID::CombinedSessionState).ok()?;
    let event = CGEvent::new(source).ok()?;
    let loc = event.location();
    Some((loc.x, loc.y))
}

#[cfg(not(target_os = "macos"))]
fn get_mouse_position() -> Option<(f64, f64)> {
    None
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Some(db) = app.try_state::<DbState>() {
            if let Ok(settings) = db.0.get_settings() {
                let _ = window.set_size(tauri::LogicalSize::new(
                    settings.window_width as f64,
                    settings.window_height as f64,
                ));
                position_window(&window, &settings.window_position);
            }
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_window(app);
        }
    }
}

/// Tray `Click` fires on both mouse-down and mouse-up. Only the down edge
/// should toggle — otherwise press opens and release immediately closes.
fn is_tray_primary_down(event: &TrayIconEvent) -> bool {
    matches!(
        event,
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Down,
            ..
        }
    )
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn position_window(window: &tauri::WebviewWindow, position: &str) {
    let get_monitor_info =
        |w: &tauri::WebviewWindow| -> Option<(f64, f64, f64)> {
            let monitor = w.current_monitor().ok()??;
            let size = monitor.size();
            let scale = monitor.scale_factor();
            Some((size.width as f64 / scale, size.height as f64 / scale, scale))
        };

    let win_w = 420.0_f64;
    let win_h = 560.0_f64;
    let (ww, wh) = window
        .outer_size()
        .ok()
        .map(|s| {
            let scale = window
                .scale_factor()
                .unwrap_or(1.0);
            (s.width as f64 / scale, s.height as f64 / scale)
        })
        .unwrap_or((win_w, win_h));

    match position {
        "center" => {
            let _ = window.center();
        }
        "top-right" => {
            if let Some((sw, _, _)) = get_monitor_info(window) {
                let _ = window.set_position(tauri::LogicalPosition::new(sw - ww - 12.0, 30.0));
            }
        }
        "top-left" => {
            let _ = window.set_position(tauri::LogicalPosition::new(12.0, 30.0));
        }
        "bottom-right" => {
            if let Some((sw, sh, _)) = get_monitor_info(window) {
                let _ = window.set_position(tauri::LogicalPosition::new(
                    sw - ww - 12.0,
                    sh - wh - 12.0,
                ));
            }
        }
        "bottom-left" => {
            if let Some((_, sh, _)) = get_monitor_info(window) {
                let _ = window.set_position(tauri::LogicalPosition::new(12.0, sh - wh - 12.0));
            }
        }
        // "cursor" — position near the mouse pointer
        _ => {
            if let Some((mx, my)) = get_mouse_position() {
                if let Some((sw, sh, _)) = get_monitor_info(window) {
                    // Keep window on-screen
                    let x = (mx - ww / 2.0).clamp(8.0, sw - ww - 8.0);
                    let y = (my + 12.0).clamp(8.0, sh - wh - 8.0);
                    let _ = window.set_position(tauri::LogicalPosition::new(x, y));
                } else {
                    let _ = window.set_position(tauri::LogicalPosition::new(mx - ww / 2.0, my + 12.0));
                }
            } else {
                let _ = window.center();
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let db = Arc::new(Database::new().expect("Failed to initialize database"));
    let paused = Arc::new(AtomicBool::new(false));
    let dragging = Arc::new(AtomicBool::new(false));
    let watch_downloads = Arc::new(AtomicBool::new(
        db.get_settings()
            .map(|s| s.watch_downloads)
            .unwrap_or(true),
    ));

    let db_for_polling = db.clone();
    let paused_for_polling = paused.clone();
    let db_for_downloads = db.clone();
    let paused_for_downloads = paused.clone();
    let watch_for_downloads = watch_downloads.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // Only the toggle hotkey is ever registered, so any press toggles.
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_window(app);
                    }
                })
                .build(),
        )
        .manage(DbState(db.clone()))
        .manage(PausedState(paused.clone()))
        .manage(WatchDownloadsState(watch_downloads.clone()))
        .manage(DraggingState(dragging.clone()))
        // LastHashState is added in .setup() after start_polling returns it
        .invoke_handler(tauri::generate_handler![
            commands::get_entries,
            commands::search_entries,
            commands::get_entry,
            commands::latest_entry_id,
            commands::delete_entry,
            commands::toggle_pin,
            commands::clear_all,
            commands::get_settings,
            commands::set_setting,
            commands::get_paused,
            commands::set_paused,
            commands::save_window_size,
            commands::paste_and_refocus,
            commands::copy_to_clipboard,
            commands::set_hotkey,
            commands::start_item_drag,
        ])
        .setup(move |app| {
            let ignore_blur_until = Arc::new(AtomicU64::new(0));
            let hotkey_str = db
                .get_settings()
                .map(|s| s.hotkey)
                .unwrap_or_else(|_| db::DEFAULT_HOTKEY.to_string());
            let shortcut = parse_hotkey(&hotkey_str)
                .or_else(|| parse_hotkey(db::DEFAULT_HOTKEY))
                .expect("default hotkey must parse");
            if let Err(e) = app.global_shortcut().register(shortcut) {
                log::error!("Failed to register hotkey '{}': {}", hotkey_str, e);
            }

            let show_i = MenuItem::with_id(app, "show", "Show maCopy", true, None::<&str>)?;
            let pause_i =
                CheckMenuItem::with_id(app, "pause", "Pause Monitoring", true, false, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let settings_i = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &pause_i, &sep, &settings_i, &quit_i])?;

            let tray_icon = Image::from_bytes(include_bytes!("../icons/menubarTemplate@2x.png"))
                .expect("embedded menu-bar template");
            let _tray = TrayIconBuilder::with_id("macopy-tray")
                .icon(tray_icon)
                .icon_as_template(true)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("maCopy — Clipboard Manager")
                .on_menu_event({
                    let paused_clone = paused_for_polling.clone();
                    move |app, event| match event.id.as_ref() {
                        "show" => toggle_window(app),
                        "pause" => {
                            let current =
                                paused_clone.load(std::sync::atomic::Ordering::Relaxed);
                            paused_clone
                                .store(!current, std::sync::atomic::Ordering::Relaxed);
                        }
                        "settings" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                                let _ = window.emit("open-settings", ());
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    }
                })
                .on_tray_icon_event({
                    let ignore_blur_until = ignore_blur_until.clone();
                    move |tray, event| {
                        if !is_tray_primary_down(&event) {
                            return;
                        }
                        // Mouse-up lands on the menu bar and steals focus; don't
                        // treat that as "clicked outside".
                        ignore_blur_until.store(now_millis() + 500, Ordering::Relaxed);
                        toggle_window(tray.app_handle());
                    }
                })
                .build(app)?;

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            if let Some(window) = app.get_webview_window("main") {
                let w = window.clone();
                let ignore_blur_until = ignore_blur_until.clone();
                let dragging = dragging.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::Focused(false) = event {
                        if dragging.load(Ordering::Relaxed) {
                            return;
                        }
                        if now_millis() < ignore_blur_until.load(Ordering::Relaxed) {
                            return;
                        }
                        // Delay hide so left-clicks inside the list finish before
                        // macOS/webview focus churn can cancel them.
                        let w2 = w.clone();
                        let dragging2 = dragging.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_millis(180));
                            if dragging2.load(Ordering::Relaxed) {
                                return;
                            }
                            if !w2.is_focused().unwrap_or(false) {
                                let _ = w2.hide();
                            }
                        });
                    }
                });
            }

            // Best-effort: restore thumbs for older image rows.
            let n = db.backfill_thumbnails(80);
            if n > 0 {
                log::info!("Backfilled {} image thumbnails", n);
            }

            let last_hash = clipboard::start_polling(
                app.handle().clone(),
                db_for_polling,
                paused_for_polling,
            );
            app.manage(LastHashState(last_hash));

            downloads::start_polling(
                app.handle().clone(),
                db_for_downloads,
                paused_for_downloads,
                watch_for_downloads,
            );

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_default_hotkey() {
        let sc = parse_hotkey("ctrl+`").unwrap();
        assert_eq!(sc, Shortcut::new(Some(Modifiers::CONTROL), Code::Backquote));
    }

    #[test]
    fn parse_legacy_cmd_backtick() {
        let sc = parse_hotkey("cmd+`").unwrap();
        assert_eq!(sc, Shortcut::new(Some(Modifiers::SUPER), Code::Backquote));
    }

    #[test]
    fn parse_tilde_alias() {
        assert_eq!(parse_hotkey("cmd+~"), parse_hotkey("command+`"));
    }

    #[test]
    fn parse_multi_modifier() {
        let sc = parse_hotkey("cmd+shift+v").unwrap();
        assert_eq!(
            sc,
            Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyV)
        );
    }

    #[test]
    fn parse_ctrl_alt_names() {
        let sc = parse_hotkey("ctrl+option+space").unwrap();
        assert_eq!(
            sc,
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space)
        );
    }

    #[test]
    fn parse_is_case_insensitive() {
        assert_eq!(parse_hotkey("CMD+Shift+V"), parse_hotkey("cmd+shift+v"));
    }

    #[test]
    fn parse_rejects_no_modifier() {
        assert!(parse_hotkey("v").is_none());
        assert!(parse_hotkey("`").is_none());
    }

    #[test]
    fn parse_rejects_no_key() {
        assert!(parse_hotkey("cmd+shift").is_none());
    }

    #[test]
    fn parse_rejects_garbage() {
        assert!(parse_hotkey("").is_none());
        assert!(parse_hotkey("cmd+banana").is_none());
        assert!(parse_hotkey("cmd+v+x").is_none());
    }

    #[test]
    fn tray_toggle_is_left_mouse_down_only() {
        let down = TrayIconEvent::Click {
            id: tauri::tray::TrayIconId::new("t"),
            position: tauri::PhysicalPosition::new(0.0, 0.0),
            rect: tauri::Rect::default(),
            button: MouseButton::Left,
            button_state: MouseButtonState::Down,
        };
        let up = TrayIconEvent::Click {
            id: tauri::tray::TrayIconId::new("t"),
            position: tauri::PhysicalPosition::new(0.0, 0.0),
            rect: tauri::Rect::default(),
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
        };
        let right = TrayIconEvent::Click {
            id: tauri::tray::TrayIconId::new("t"),
            position: tauri::PhysicalPosition::new(0.0, 0.0),
            rect: tauri::Rect::default(),
            button: MouseButton::Right,
            button_state: MouseButtonState::Down,
        };
        assert!(is_tray_primary_down(&down));
        assert!(!is_tray_primary_down(&up));
        assert!(!is_tray_primary_down(&right));
    }
}
