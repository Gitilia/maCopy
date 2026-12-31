import { useState, useCallback, useEffect, useRef } from "react";
import type { Settings } from "../types";
import { defaultTauriBridge, type TauriBridge } from "../tauriBridge";

/** Map a KeyboardEvent.code to the token used in hotkey strings (e.g. "v", "`", "f5"). */
function codeToToken(code: string): string | null {
  if (code.startsWith("Key")) return code.slice(3).toLowerCase();
  if (code.startsWith("Digit")) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code.toLowerCase();
  const map: Record<string, string> = {
    Backquote: "`",
    Space: "space",
    Enter: "enter",
    Tab: "tab",
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    Minus: "-",
    Equal: "=",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
  };
  return map[code] ?? null;
}

const TOKEN_SYMBOLS: Record<string, string> = {
  cmd: "⌘",
  shift: "⇧",
  ctrl: "⌃",
  alt: "⌥",
  space: "Space",
  enter: "↩",
  tab: "⇥",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
};

function formatHotkey(hotkey: string): string {
  return hotkey
    .split("+")
    .map((t) => TOKEN_SYMBOLS[t] ?? t.toUpperCase())
    .join("");
}

interface Props {
  settings: Settings;
  onClose: () => void;
  onUpdate: (settings: Settings) => void;
  bridge?: TauriBridge;
}

const HISTORY_OPTIONS = [1000, 5000, 10000, 50000];

const POSITION_OPTIONS: { value: string; label: string }[] = [
  { value: "cursor", label: "Near cursor" },
  { value: "center", label: "Center" },
  { value: "top-right", label: "Top right" },
  { value: "top-left", label: "Top left" },
  { value: "bottom-right", label: "Bottom right" },
  { value: "bottom-left", label: "Bottom left" },
];

export default function SettingsPanel({
  settings: initialSettings,
  onClose,
  onUpdate,
  bridge = defaultTauriBridge,
}: Props) {
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const invoke = useCallback<TauriBridge["invoke"]>(
    (cmd, args) =>
      args === undefined
        ? bridgeRef.current.invoke(cmd)
        : bridgeRef.current.invoke(cmd, args),
    []
  );
  const enable = useCallback(() => bridgeRef.current.autostart.enable(), []);
  const disable = useCallback(() => bridgeRef.current.autostart.disable(), []);
  const isEnabled = useCallback(() => bridgeRef.current.autostart.isEnabled(), []);
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Keep the toggle in sync with the real macOS Login Item (release builds).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const on = await isEnabled();
        if (cancelled || on === initialSettings.launch_at_login) return;
        await invoke("set_setting", { key: "launch_at_login", value: String(on) });
        const updated: Settings = await invoke("get_settings");
        if (!cancelled) {
          setSettings(updated);
          onUpdate(updated);
        }
      } catch {
        // Dev / tests may lack the native plugin — ignore.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSettings.launch_at_login, onUpdate]);

  const updateSetting = useCallback(
    async (key: string, value: string) => {
      setSettings((prev) => ({ ...prev, [key]: parseSettingValue(key, value) }));
      setLoginError(null);

      if (key === "launch_at_login") {
        try {
          if (value === "true") await enable();
          else await disable();
        } catch (e) {
          setLoginError(
            "Could not update Login Items. Use a built .app (npm run tauri build), then try again."
          );
          // Revert optimistic UI
          setSettings((prev) => ({ ...prev, launch_at_login: value !== "true" }));
          return;
        }
      }

      await invoke("set_setting", { key, value });
      const updated: Settings = await invoke("get_settings");
      setSettings(updated);
      onUpdate(updated);
    },
    [onUpdate]
  );

  const handleClearAll = useCallback(async () => {
    if (confirm("Clear all clipboard history? This cannot be undone.")) {
      await invoke("clear_all");
    }
  }, []);

  return (
    <div className="flex flex-col h-full">
      <div
        className="flex items-center justify-between px-4 py-3 border-b border-border"
        data-tauri-drag-region
      >
        <h2 className="text-sm font-semibold text-text-primary tracking-wide uppercase">
          Settings
        </h2>
        <button
          onClick={onClose}
          className="text-text-secondary hover:text-text-primary transition-colors p-0.5"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        <ToggleRow
          label="Launch at login"
          checked={settings.launch_at_login}
          onChange={(v) => updateSetting("launch_at_login", String(v))}
        />
        {loginError && <p className="text-[12px] text-danger -mt-3">{loginError}</p>}
        <p className="text-[11px] text-text-secondary -mt-3">
          Opens maCopy when you log in to your Mac (Login Items). Needs the installed .app, not just
          `tauri dev`.
        </p>

        <ToggleRow
          label="Show image previews"
          checked={settings.show_images}
          onChange={(v) => updateSetting("show_images", String(v))}
        />

        <ToggleRow
          label="Capture Downloads folder"
          checked={settings.watch_downloads}
          onChange={(v) => updateSetting("watch_downloads", String(v))}
        />
        <p className="text-[11px] text-text-secondary -mt-3">
          New files that finish downloading appear in history. Existing files are not imported.
          Drag any row out of the picker onto another app.
        </p>

        <HotkeyRow
          hotkey={settings.hotkey}
          invoke={invoke}
          onSaved={(updated) => {
            setSettings(updated);
            onUpdate(updated);
          }}
        />

        <div>
          <label className="block text-[13px] font-medium text-text-primary mb-2">
            Max history
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {HISTORY_OPTIONS.map((n) => (
              <button
                key={n}
                onClick={() => updateSetting("max_history", String(n))}
                className={`py-1.5 rounded text-[12px] font-medium transition-colors
                  ${settings.max_history === n
                    ? "bg-accent text-white"
                    : "bg-surface-hover text-text-primary hover:bg-surface-active"
                  }`}
              >
                {n >= 1000 ? `${n / 1000}K` : n}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-text-primary mb-2">
            Window position
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {POSITION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => updateSetting("window_position", opt.value)}
                className={`py-1.5 rounded text-[12px] font-medium transition-colors
                  ${settings.window_position === opt.value
                    ? "bg-accent text-white"
                    : "bg-surface-hover text-text-primary hover:bg-surface-active"
                  }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-3 border-t border-border">
          <button
            onClick={handleClearAll}
            className="w-full py-2 rounded text-[13px] font-medium text-danger border border-danger/30 hover:bg-danger/10 transition-colors"
          >
            Clear All History
          </button>
        </div>
      </div>
    </div>
  );
}

function parseSettingValue(key: string, value: string): unknown {
  if (key === "launch_at_login" || key === "show_images" || key === "watch_downloads")
    return value === "true";
  if (key === "max_history" || key === "window_width" || key === "window_height")
    return parseInt(value, 10);
  return value;
}

function HotkeyRow({
  hotkey,
  invoke,
  onSaved,
}: {
  hotkey: string;
  invoke: TauriBridge["invoke"];
  onSaved: (settings: Settings) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape") {
        setRecording(false);
        return;
      }

      const token = codeToToken(e.code);
      if (!token) return; // modifier-only or unsupported key — keep waiting

      const mods: string[] = [];
      if (e.metaKey) mods.push("cmd");
      if (e.ctrlKey) mods.push("ctrl");
      if (e.altKey) mods.push("alt");
      if (e.shiftKey) mods.push("shift");
      if (mods.length === 0) {
        setError("Include at least one modifier (⌘ ⌃ ⌥ ⇧)");
        return;
      }

      const newHotkey = [...mods, token].join("+");
      setRecording(false);
      setError(null);
      try {
        await invoke("set_hotkey", { hotkey: newHotkey });
        const updated: Settings = await invoke("get_settings");
        onSaved(updated);
      } catch (err) {
        setError(String(err));
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [recording, onSaved, invoke]);

  return (
    <div>
      <label className="block text-[13px] font-medium text-text-primary mb-2">
        Global hotkey
      </label>
      <button
        onClick={() => {
          setError(null);
          setRecording((r) => !r);
        }}
        className={`w-full py-1.5 rounded text-[13px] font-medium transition-colors border
          ${recording
            ? "border-accent text-accent bg-accent/10 animate-pulse"
            : "border-border bg-surface-hover text-text-primary hover:bg-surface-active"
          }`}
      >
        {recording ? "Press shortcut… (Esc to cancel)" : formatHotkey(hotkey)}
      </button>
      {error && <p className="mt-1.5 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between cursor-pointer">
      <span className="text-[13px] text-text-primary">{label}</span>
      <button
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-9 h-5 rounded-full transition-colors ${
          checked ? "bg-accent" : "bg-surface-active"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </button>
    </label>
  );
}
