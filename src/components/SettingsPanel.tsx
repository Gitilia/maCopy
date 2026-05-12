import { useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Settings } from "../types";

interface Props {
  settings: Settings;
  onClose: () => void;
  onUpdate: (settings: Settings) => void;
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

export default function SettingsPanel({ settings: initialSettings, onClose, onUpdate }: Props) {
  const [settings, setSettings] = useState<Settings>(initialSettings);

  const updateSetting = useCallback(
    async (key: string, value: string) => {
      // Optimistically update local state for instant visual feedback
      setSettings((prev) => ({ ...prev, [key]: parseSettingValue(key, value) }));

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

        <ToggleRow
          label="Show image previews"
          checked={settings.show_images}
          onChange={(v) => updateSetting("show_images", String(v))}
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
  if (key === "launch_at_login" || key === "show_images") return value === "true";
  if (key === "max_history" || key === "window_width" || key === "window_height")
    return parseInt(value, 10);
  return value;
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
